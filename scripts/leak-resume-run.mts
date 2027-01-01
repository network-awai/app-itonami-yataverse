#!/usr/bin/env node
// Resumable per-member leak analysis runner (VKE /work or Mac samples dir).
//
//   node scripts/leak-resume-run.mts --dir DIR --progress FILE --out FILE
//     [--max-members N] [--max-attempts N] [--sample-chars N]
//     [--max-member-bytes N] [--email-index-out FILE] [--json]
//     [--recover-missing] [--concurrency N]
//
// Streams every .tar.gz/.tgz member in DIR (sorted), analyzes bounded text
// samples with Murakumo qwen4-35b-a3b ONLY (any other MURAKUMO_MODEL
// refuses to run), checkpoints a resumable progress file after each member,
// and writes analyses JSON. Re-running resumes from the progress file with
// exact coverage counts; failed members are retried 1-by-1.
//
// Crash safety: analyses and email texts are appended to JSONL sidecars
// (<out>.jsonl, <email-index>.members.jsonl) as they are produced and the
// JSON outputs are materialized after every archive, so a killed run loses
// at most the in-flight window. On startup prior analyses/sidecars are
// reloaded and merged. --recover-missing additionally revisits members
// marked done whose analysis never persisted (crash between the progress
// checkpoint and the analyses write) and re-analyzes exactly those.
//
// Privacy: prompts carry bounded samples only. This runner takes NO watchlist
// input by design -- watchlist probing happens on the owner Mac via
// scripts/leak-email-lookup.mts. stdout carries counts and locators only.
import fs from 'node:fs';
import path from 'node:path';
import {
  coverageCounts,
  createProgress,
  loadProgress,
  runResumableAnalysis,
  saveProgress,
  streamTarGzMembers,
  analyzeMemberWithRetry,
  LEAK_RESUME_MODEL,
  type MurakumoAnalysis,
} from '../src/leak-resume.mts';
import { buildEmailLookupIndex } from '../src/leak-email-lookup.mts';

const strFlag = (argv: string[], key: string): string | undefined => {
  const i = argv.indexOf(`--${key}`);
  if (i < 0) return undefined;
  const eq = argv[i]!.indexOf('=');
  if (eq >= 0) return argv[i]!.slice(eq + 1);
  return argv[i + 1]?.startsWith('--') ? undefined : argv[i + 1];
};
const hasFlag = (argv: string[], key: string): boolean => argv.includes(`--${key}`);

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dir = strFlag(argv, 'dir');
  const progressFile = strFlag(argv, 'progress');
  const outFile = strFlag(argv, 'out');
  if (!dir || !progressFile || !outFile) {
    throw new Error('usage: leak-resume-run.mts --dir DIR --progress FILE --out FILE [--max-members N] [--email-index-out FILE] [--json]');
  }
  const model = process.env.MURAKUMO_MODEL ?? LEAK_RESUME_MODEL;
  if (model !== LEAK_RESUME_MODEL) {
    throw new Error(`leak-resume-model-refused: MURAKUMO_MODEL=${model} (only ${LEAK_RESUME_MODEL})`);
  }
  const murakumoUrl = process.env.MURAKUMO_URL ?? 'http://murakumo:8094/v1/chat/completions';
  const sampleChars = Number(strFlag(argv, 'sample-chars') ?? process.env.LEAK_SAMPLE_CHARS ?? 6000);
  const maxAttempts = Number(strFlag(argv, 'max-attempts') ?? 3);
  const maxMemberBytes = Number(strFlag(argv, 'max-member-bytes') ?? 1024 * 1024);
  const maxMembersRaw = strFlag(argv, 'max-members');
  const maxMembers = maxMembersRaw === undefined ? null : Number(maxMembersRaw);
  const emailIndexOut = strFlag(argv, 'email-index-out');
  const asJson = hasFlag(argv, 'json');
  const recoverMissing = hasFlag(argv, 'recover-missing');
  const concurrency = Number(strFlag(argv, 'concurrency') ?? process.env.LEAK_RESUME_CONCURRENCY ?? 1);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) {
    throw new Error(`leak-resume-concurrency-invalid: ${concurrency} (integer 1..16)`);
  }

  const files = fs.readdirSync(path.resolve(dir)).filter((f) => /\.(tar\.gz|tgz)$/i.test(f)).sort();
  if (!files.length) throw new Error(`leak-resume-no-archives: ${dir}`);
  let progress = loadProgress(progressFile);
  if (!progress) {
    progress = createProgress(
      files.map((f) => {
        const full = path.join(path.resolve(dir), f);
        return { archivePath: full, archiveId: f, fileSizeBytes: fs.statSync(full).size };
      }),
      { sampleChars, maxAttempts },
    );
    saveProgress(progressFile, progress);
  }
  const chat = async (prompt: string, system: string): Promise<string> => {
    const res = await fetch(murakumoUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: LEAK_RESUME_MODEL,
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`murakumo-http-${res.status}`);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return json.choices?.[0]?.message?.content ?? '';
  };
  // --- Crash-safe persistence: reload prior outputs, append incrementally ---
  const outPath = path.resolve(outFile);
  fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });
  const analysesSidecar = `${outPath}.jsonl`;
  const parseJsonLines = (file: string, what: string): unknown[] => {
    if (!fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim().length > 0);
    const parsed: unknown[] = [];
    for (let i = 0; i < lines.length; i++) {
      try {
        parsed.push(JSON.parse(lines[i]!));
      } catch {
        // A crash mid-append can tear only the final line; its entry is
        // re-derived on the recovery pass. Torn middle lines are corruption.
        if (i === lines.length - 1) break;
        throw new Error(`leak-resume-${what}-sidecar-corrupt: line ${i + 1}`);
      }
    }
    return parsed;
  };
  const analyses: MurakumoAnalysis[] = [];
  const analysisKey = (a: MurakumoAnalysis): string => `${a.path}|${a.promptSha256}`;
  const seenAnalysisKeys = new Set<string>();
  const sidecarKeys = new Set<string>();
  const addAnalysis = (a: MurakumoAnalysis, fromSidecar: boolean): void => {
    const key = analysisKey(a);
    if (fromSidecar) sidecarKeys.add(key);
    if (seenAnalysisKeys.has(key)) return;
    seenAnalysisKeys.add(key);
    analyses.push(a);
  };
  if (fs.existsSync(outPath)) {
    let prior: unknown;
    try {
      prior = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    } catch {
      throw new Error('leak-resume-analyses-unreadable: existing out file is not valid JSON');
    }
    if (!Array.isArray(prior)) throw new Error('leak-resume-analyses-unreadable: existing out file is not an array');
    for (const a of prior as MurakumoAnalysis[]) addAnalysis(a, false);
  }
  for (const a of parseJsonLines(analysesSidecar, 'analyses') as MurakumoAnalysis[]) addAnalysis(a, true);
  let flushCursor = analyses.length;
  const appendAnalysesSidecar = (): void => {
    const fresh = analyses.slice(flushCursor);
    flushCursor = analyses.length;
    const lines = fresh.filter((a) => !sidecarKeys.has(analysisKey(a)));
    if (!lines.length) return;
    for (const a of lines) sidecarKeys.add(analysisKey(a));
    fs.appendFileSync(analysesSidecar, lines.map((a) => JSON.stringify(a)).join('\n') + '\n', { mode: 0o600 });
  };
  const writeJsonAtomic = (file: string, data: string): void => {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
    const tmp = `${path.resolve(file)}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    fs.renameSync(tmp, path.resolve(file));
  };
  const materializeAnalyses = (): void => {
    writeJsonAtomic(outPath, JSON.stringify(analyses, null, 2) + '\n');
  };
  type MemberText = { memberPath: string; archiveId: string; memberSha256: string; text: string; byteSize: number };
  const memberTexts = new Map<string, MemberText>();
  const memberTextsSidecar = emailIndexOut ? `${path.resolve(emailIndexOut)}.members.jsonl` : null;
  if (memberTextsSidecar) {
    for (const t of parseJsonLines(memberTextsSidecar, 'email-texts') as MemberText[]) {
      if (t && typeof t.memberPath === 'string') memberTexts.set(t.memberPath, t);
    }
  }
  let emailIndexCount: number | undefined;
  const writeEmailIndex = (): void => {
    if (!emailIndexOut) return;
    const index = buildEmailLookupIndex([...memberTexts.values()]);
    writeJsonAtomic(path.resolve(emailIndexOut), JSON.stringify(index) + '\n');
    emailIndexCount = index.length;
  };
  const coverage = await runResumableAnalysis({
    progress,
    progressFile,
    analysesOut: analyses,
    listMembers: async (archive, isDone, onMember) => {
      const res = await streamTarGzMembers(archive.archivePath, {
        maxMemberBytes,
        isDone,
        onMember: async (m) => {
          if (emailIndexOut && memberTextsSidecar) {
            const { createHash } = await import('node:crypto');
            const entry: MemberText = {
              memberPath: `${archive.archiveId}::${m.memberPath}`,
              archiveId: archive.archiveId,
              memberSha256: createHash('sha256').update(m.bytes).digest('hex'),
              text: new TextDecoder('utf-8', { fatal: false }).decode(m.bytes.subarray(0, sampleChars * 4)),
              byteSize: m.sizeBytes,
            };
            const isNew = !memberTexts.has(entry.memberPath);
            memberTexts.set(entry.memberPath, entry);
            if (isNew) fs.appendFileSync(memberTextsSidecar, JSON.stringify(entry) + '\n', { mode: 0o600 });
          }
          await onMember(m);
        },
      });
      // Per-archive materialization: a crash loses at most the sidecar tail.
      materializeAnalyses();
      writeEmailIndex();
      return res;
    },
    analyze: (input) =>
      analyzeMemberWithRetry({ ...input, chat, sampleChars, maxAttempts }),
    maxMembers,
    recoverMissingAnalyses: recoverMissing,
    existingPromptSha256s: new Set(analyses.map((a) => a.promptSha256)),
    materializeSatisfied: recoverMissing && Boolean(emailIndexOut),
    onAnalysesChanged: appendAnalysesSidecar,
    concurrency,
  });
  appendAnalysesSidecar();
  materializeAnalyses();
  writeEmailIndex();
  const counts = { ...coverageCounts(progress, analyses.length), ...(emailIndexCount !== undefined ? { emailIndexEntries: emailIndexCount } : {}) };
  const result = { ok: true, model: LEAK_RESUME_MODEL, outFile, progressFile, coverage: counts };
  process.stdout.write(asJson ? JSON.stringify(result, null, 2) + '\n' : `leak-resume archives=${counts.archivesComplete}/${counts.archivesTotal} members=${counts.membersDone} failed=${counts.membersFailed} analyses=${counts.analyses} bytes=${counts.bytesAnalyzed}/${counts.bytesTotal}\n`);
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
