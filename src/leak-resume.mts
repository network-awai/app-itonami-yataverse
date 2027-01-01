// Resumable chunked/streaming per-member leak analysis.
//
// Problem: epoch packs so far carry head-samples only (first few members per
// archive, capped by LEAK_ANALYZE_MAX). Full-member coverage over the 31-file
// / ~39 GB Collection-1 corpus cannot finish in one run, so this module makes
// analysis resumable with exact coverage accounting:
//
//   - streaming tar.gz member iteration (bounded memory, never holds the
//     whole decompressed stream; per-member bytes capped for sampling);
//   - a progress file recording per-member state (pending/done/failed),
//     per-member bytes analyzed vs total, attempts, and prompt hashes;
//   - failure retry 1-by-1: a failed member is retried alone up to
//     maxAttempts without blocking the rest of the corpus;
//   - Murakumo qwen4-35b-a3b only: the live runner pins the model and
//     records it in progress + analyses; anything else refuses to run.
//
// Privacy: prompts carry bounded text samples only (via leak-pipeline
// sampleText). Watchlist addresses are never an input here by design --
// there is no parameter for them -- so they cannot leak into prompts, logs,
// or packs. Logs and reports carry counts and locators only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeWithMurakumo,
  sampleText,
  type MurakumoAnalysis,
} from './leak-pipeline.mts';

export const LEAK_RESUME_VERSION = 1;
export const LEAK_RESUME_MODEL = 'qwen4-35b-a3b';

export type LeakMemberStatus = 'pending' | 'done' | 'failed';

export interface LeakResumeMemberState {
  readonly memberPath: string;
  readonly byteSize: number;
  readonly bytesAnalyzed: number;
  status: LeakMemberStatus;
  attempts: number;
  lastError: string | null;
  promptSha256: string | null;
}

export interface LeakResumeArchiveState {
  readonly archivePath: string;
  readonly archiveId: string;
  readonly fileSizeBytes: number;
  membersTotal: number | null;
  membersDone: number;
  membersFailed: number;
  bytesAnalyzed: number;
  bytesTotal: number;
  status: 'pending' | 'partial' | 'complete';
  members: LeakResumeMemberState[];
}

export interface LeakResumeProgress {
  readonly version: 1;
  readonly model: string;
  readonly sampleChars: number;
  readonly maxAttempts: number;
  archives: LeakResumeArchiveState[];
}

export interface LeakCoverageCounts {
  readonly archivesTotal: number;
  readonly archivesComplete: number;
  readonly membersTotal: number | null;
  readonly membersDone: number;
  readonly membersFailed: number;
  readonly membersPending: number | null;
  readonly bytesAnalyzed: number;
  readonly bytesTotal: number;
  readonly analyses: number;
}

export function createProgress(
  archives: Array<{ archivePath: string; archiveId: string; fileSizeBytes: number }>,
  opts: { sampleChars?: number; maxAttempts?: number } = {},
): LeakResumeProgress {
  return {
    version: 1,
    model: LEAK_RESUME_MODEL,
    sampleChars: opts.sampleChars ?? 6000,
    maxAttempts: opts.maxAttempts ?? 3,
    archives: archives.map((a) => ({
      archivePath: a.archivePath,
      archiveId: a.archiveId,
      fileSizeBytes: a.fileSizeBytes,
      membersTotal: null,
      membersDone: 0,
      membersFailed: 0,
      bytesAnalyzed: 0,
      bytesTotal: 0,
      status: 'pending' as const,
      members: [],
    })),
  };
}

export function loadProgress(file: string): LeakResumeProgress | null {
  if (!fs.existsSync(file)) return null;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as LeakResumeProgress;
  if (raw.version !== 1 || raw.model !== LEAK_RESUME_MODEL) {
    throw new Error(`leak-resume-progress-incompatible: version=${(raw as { version?: unknown }).version} model=${(raw as { model?: unknown }).model}`);
  }
  return raw;
}

/** Atomic progress save (tmp + rename), mode 0600. */
export function saveProgress(file: string, progress: LeakResumeProgress): void {
  const dir = path.dirname(path.resolve(file));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${path.resolve(file)}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(progress, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, path.resolve(file));
}

export function coverageCounts(progress: LeakResumeProgress, analyses: number): LeakCoverageCounts {
  let membersDone = 0;
  let membersFailed = 0;
  let bytesAnalyzed = 0;
  let bytesTotal = 0;
  let membersKnown: number | null = 0;
  let archivesComplete = 0;
  for (const a of progress.archives) {
    membersDone += a.membersDone;
    membersFailed += a.membersFailed;
    bytesAnalyzed += a.bytesAnalyzed;
    bytesTotal += a.bytesTotal;
    if (a.membersTotal === null) membersKnown = null;
    else if (membersKnown !== null) membersKnown += a.membersTotal;
    if (a.status === 'complete') archivesComplete++;
  }
  const pending = membersKnown === null ? null : Math.max(0, membersKnown - membersDone - membersFailed);
  return {
    archivesTotal: progress.archives.length,
    archivesComplete,
    membersTotal: membersKnown,
    membersDone,
    membersFailed,
    membersPending: pending,
    bytesAnalyzed,
    bytesTotal,
    analyses,
  };
}

export interface StreamedMember {
  readonly index: number;
  readonly memberPath: string;
  readonly sizeBytes: number;
  readonly bytes: Uint8Array;
  readonly truncated: boolean;
}

function parseTarHeader(
  header: Buffer,
): { name: string; size: number; isFile: boolean; isZero: boolean } {
  if (header.every((b) => b === 0)) return { name: '', size: 0, isFile: false, isZero: true };
  const text = (buf: Uint8Array) =>
    new TextDecoder('utf-8', { fatal: false }).decode(buf).replace(/\0.*$/s, '');
  const sizeText = text(header.subarray(124, 136)).trim();
  const size = sizeText ? parseInt(sizeText, 8) : 0;
  const typeFlag = String.fromCharCode(header[156] ?? 48);
  const name = text(header.subarray(0, 100));
  const prefix = text(header.subarray(345, 500));
  const fullName = prefix ? `${prefix}/${name}` : name;
  return {
    name: fullName,
    size: Number.isFinite(size) && size >= 0 ? size : -1,
    isFile: typeFlag === '0' || typeFlag === '\0' || typeFlag === '7',
    isZero: false,
  };
}

/**
 * Stream regular-file members of a .tar.gz in order, bounded memory.
 * `isDone(index, memberPath)` lets a resumed run skip materializing
 * already-finished members (headers are still parsed to advance).
 * Per-member kept bytes are capped at maxMemberBytes (bounded sample);
 * `truncated` reports when the cap or an incomplete tail applied.
 */
export async function streamTarGzMembers(
  filePath: string,
  opts: {
    maxMemberBytes?: number;
    isDone?: (index: number, memberPath: string) => boolean;
    onMember: (m: StreamedMember) => void | Promise<void>;
  },
): Promise<{ membersSeen: number; bytesTotal: number; truncated: boolean }> {
  const maxMemberBytes = opts.maxMemberBytes ?? 1024 * 1024;
  const { createGunzip } = await import('node:zlib');
  const { createReadStream } = await import('node:fs');
  const gz = createGunzip();
  const src = createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 });
  src.pipe(gz);
  let buf: Buffer = Buffer.alloc(0);
  let current: { name: string; size: number; skip: number; parts: Buffer[]; kept: number; keep: boolean; index: number } | null = null;
  let membersSeen = 0;
  let bytesTotal = 0;
  let truncated = false;
  const finishMember = async (): Promise<void> => {
    if (!current) return;
    const cur = current;
    current = null;
    if (!cur.keep) return;
    await opts.onMember({
      index: cur.index,
      memberPath: cur.name,
      sizeBytes: cur.size,
      bytes: new Uint8Array(Buffer.concat(cur.parts)),
      truncated: cur.kept < cur.size,
    });
    if (cur.kept < cur.size) truncated = true;
  };
  try {
    for await (const part of gz) {
      buf = Buffer.concat([buf, part as Buffer]);
      let off = 0;
      while (off < buf.length) {
        if (!current) {
          if (buf.length - off < 512) break;
          const header = buf.subarray(off, off + 512);
          const parsed = parseTarHeader(header);
          off += 512;
          if (parsed.isZero) continue;
          if (parsed.size < 0 || !parsed.name) {
            truncated = true;
            break;
          }
          if (!parsed.isFile) {
            // Directory/special entry: zero-size ones consume nothing, so
            // skip them outright (a size-0 `current` would stall take<=0
            // forever). Non-empty ones are consumed via the skip path below.
            if (parsed.size === 0) continue;
            current = { name: '', size: parsed.size, skip: 0, parts: [], kept: 0, keep: false, index: -1 };
            continue;
          }
          const index = membersSeen++;
          bytesTotal += parsed.size;
          const done = opts.isDone?.(index, parsed.name) ?? false;
          current = {
            name: parsed.name,
            size: parsed.size,
            skip: 0,
            parts: [],
            kept: 0,
            keep: !done,
            index,
          };
          if (done) continue;
          if (parsed.size === 0) {
            await finishMember();
          }
          continue;
        }
        const take = Math.min(current.size - current.skip, buf.length - off);
        if (take <= 0) break;
        if (current.keep && current.name) {
          const room = maxMemberBytes - current.kept;
          if (room > 0) {
            const keepBytes = Math.min(take, room);
            current.parts.push(Buffer.from(buf.subarray(off, off + keepBytes)));
            current.kept += keepBytes;
          }
        }
        current.skip += take;
        off += take;
        if (current.skip >= current.size) {
          const pad = (512 - (current.size % 512)) % 512;
          const havePad = Math.min(pad, buf.length - off);
          off += havePad;
          if (havePad < pad) break; // wait for more bytes for padding
          await finishMember();
        }
      }
      buf = buf.subarray(off);
      // Bound working memory: buf only ever holds a partial header/member window.
      if (buf.length > 8 * 1024 * 1024) {
        truncated = true;
        break;
      }
    }
    if (current && current.keep && current.name && current.skip >= current.size) {
      await finishMember();
    } else if (current && current.skip < current.size) {
      truncated = true;
    }
  } finally {
    src.destroy();
    gz.destroy();
  }
  return { membersSeen, bytesTotal, truncated };
}

export type ChatFn = (prompt: string, system: string) => Promise<string>;

/**
 * Analyze one member with 1-by-1 retries. `analyzeWithMurakumo` never throws
 * for chat outages -- it returns an honest `murakumo-analysis-unavailable`
 * fallback instead -- so that fallback is treated here as a retryable
 * failure: it is retried alone up to maxAttempts, then recorded as failed
 * (retryable later) rather than accepted as an analysis. A genuine analysis,
 * even severity unknown from a parsed reply, is accepted on first success.
 * Never throws for analysis failures -- the caller records them.
 */
export async function analyzeMemberWithRetry(input: {
  memberPath: string;
  bytes: Uint8Array;
  sha256: string;
  origin: string;
  chat: ChatFn;
  sampleChars: number;
  maxAttempts: number;
}): Promise<{ analysis: MurakumoAnalysis | null; attempts: number; error: string | null }> {
  const sample = sampleText(input.bytes, input.sampleChars);
  if (!sample.trim()) {
    return { analysis: null, attempts: 0, error: 'empty-sample-skipped' };
  }
  let lastError = '';
  for (let attempt = 1; attempt <= input.maxAttempts; attempt++) {
    try {
      const analyses = await analyzeWithMurakumo({
        members: [{ path: input.memberPath, bytes: input.bytes, sha256: input.sha256, origin: input.origin }],
        chat: input.chat,
        maxMembers: 1,
      });
      const analysis = analyses[0];
      if (!analysis) {
        lastError = 'no-analysis-returned';
        continue;
      }
      if (analysis.model !== LEAK_RESUME_MODEL) {
        return { analysis: null, attempts: attempt, error: `model-mismatch:${analysis.model}` };
      }
      if (analysis.summary === 'murakumo-analysis-unavailable') {
        lastError = 'murakumo-analysis-unavailable';
        continue;
      }
      return { analysis, attempts: attempt, error: null };
    } catch (e) {
      lastError = String(e instanceof Error ? e.message : e).slice(0, 300);
    }
  }
  return { analysis: null, attempts: input.maxAttempts, error: lastError || 'analysis-failed' };
}

export interface ResumeRunOptions {
  progress: LeakResumeProgress;
  progressFile: string;
  analysesOut: MurakumoAnalysis[];
  listMembers: (
    archive: LeakResumeArchiveState,
    isDone: (index: number, memberPath: string) => boolean,
    onMember: (m: StreamedMember) => void | Promise<void>,
  ) => Promise<{ membersSeen: number; bytesTotal: number; truncated: boolean }>;
  analyze: (input: {
    memberPath: string;
    bytes: Uint8Array;
    sha256: string;
    origin: string;
  }) => Promise<{ analysis: MurakumoAnalysis | null; attempts: number; error: string | null }>;
  /** Cap analysed members for partial-epoch runs; null means no cap. */
  maxMembers?: number | null;
  /**
   * Recovery pass: members marked done whose analysis never persisted
   * (promptSha256 absent from existingPromptSha256s, and not legitimately
   * empty-sample-skipped) are reset to pending and re-analyzed, so a crash
   * between progress checkpoint and analyses write cannot silently lose
   * analyses on resume.
   */
  recoverMissingAnalyses?: boolean;
  /** Prompt hashes whose analyses are already persisted in analysesOut. */
  existingPromptSha256s?: ReadonlySet<string>;
  /**
   * Materialize satisfied (done) members too, so wrappers can collect side
   * data (email texts) for them; the core still skips LLM analysis.
   */
  materializeSatisfied?: boolean;
  /** Called after each new analysis is recorded and progress checkpointed. */
  onAnalysesChanged?: () => void;
  /** Bounded concurrent analyses (default 1 = fully sequential). */
  concurrency?: number;
}

/**
 * Drive the resumable run: for each archive, stream pending members,
 * analyze 1-by-1 with retry, checkpoint progress after every member.
 * Idempotent: re-running continues where the progress file left off and
 * never duplicates analyses already recorded in `analysesOut`.
 */
export async function runResumableAnalysis(opts: ResumeRunOptions): Promise<LeakCoverageCounts> {
  const cap = opts.maxMembers ?? null;
  const recover = opts.recoverMissingAnalyses ?? false;
  const existingPrompts = opts.existingPromptSha256s ?? new Set<string>();
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? 1));
  const satisfied = (s: LeakResumeMemberState): boolean =>
    s.status === 'done' &&
    (!recover || s.lastError === 'empty-sample-skipped' || (s.promptSha256 !== null && existingPrompts.has(s.promptSha256)));
  let analyzed = opts.analysesOut.length;
  for (const archive of opts.progress.archives) {
    // Revisit complete archives that still hold failed members (or, in a
    // recovery pass, done-but-missing analyses): the next run is the retry
    // for exactly those members.
    const hasMissing = recover && archive.members.some((m) => m.status === 'done' && !satisfied(m));
    // Pending members in a 'complete' archive are unfinished work left by a
    // recovery reset whose run died before re-analyzing them; revisiting
    // only done-but-missing members would skip them forever.
    const hasPending = archive.members.some((m) => m.status === 'pending');
    if (archive.status === 'complete' && !archive.members.some((m) => m.status === 'failed') && !hasMissing && !hasPending) continue;
    if (hasMissing) {
      for (const m of archive.members) {
        if (m.status !== 'done' || satisfied(m)) continue;
        archive.membersDone--;
        archive.bytesAnalyzed -= m.bytesAnalyzed;
        m.bytesAnalyzed = 0;
        m.status = 'pending';
        m.promptSha256 = null;
        m.lastError = null;
      }
      saveProgress(opts.progressFile, opts.progress);
    }
    const byPath = new Map(archive.members.map((m) => [m.memberPath, m]));
    const isDone = (_index: number, memberPath: string): boolean => {
      if (opts.materializeSatisfied) return false;
      const s = byPath.get(memberPath);
      return s ? satisfied(s) : false;
    };
    // Bounded concurrency: the streamer blocks only when the in-flight
    // window is full, so at most MAX_INFLIGHT member buffers are held.
    // concurrency=1 keeps fully sequential semantics (window of 1).
    const MAX_INFLIGHT = concurrency === 1 ? 1 : concurrency * 4;
    let active = 0;
    const waiters: Array<() => void> = [];
    const acquire = async (): Promise<void> => {
      if (active >= MAX_INFLIGHT) await new Promise<void>((resolve) => waiters.push(resolve));
      active++;
    };
    const release = (): void => {
      active--;
      const next = waiters.shift();
      if (next) {
        active++;
        next();
      }
    };
    const tasks = new Set<Promise<void>>();
    // Separate semaphore bounding simultaneous analyze calls to `concurrency`.
    let analyzeActive = 0;
    const analyzeWaiters: Array<() => void> = [];
    const acquireAnalyze = async (): Promise<void> => {
      if (analyzeActive >= concurrency) await new Promise<void>((resolve) => analyzeWaiters.push(resolve));
      analyzeActive++;
    };
    const releaseAnalyze = (): void => {
      analyzeActive--;
      const next = analyzeWaiters.shift();
      if (next) {
        analyzeActive++;
        next();
      }
    };
    const processMember = async (m: StreamedMember): Promise<void> => {
      if (cap !== null && analyzed >= cap) return;
      const key = `${archive.archiveId}::${m.memberPath}`;
      let state = byPath.get(m.memberPath);
      if (!state) {
        state = {
          memberPath: m.memberPath,
          byteSize: m.sizeBytes,
          bytesAnalyzed: 0,
          status: 'pending',
          attempts: 0,
          lastError: null,
          promptSha256: null,
        };
        archive.members.push(state);
        byPath.set(m.memberPath, state);
      }
      if (satisfied(state)) return;
      const wasFailed = state.status === 'failed';
      const sha256 = crypto.createHash('sha256').update(m.bytes).digest('hex');
      await acquireAnalyze();
      let res: Awaited<ReturnType<typeof opts.analyze>>;
      try {
        res = await opts.analyze({ memberPath: key, bytes: m.bytes, sha256, origin: archive.archiveId });
      } finally {
        releaseAnalyze();
      }
      state.attempts += res.attempts;
      if (res.analysis) {
        if (wasFailed) archive.membersFailed--;
        state.status = 'done';
        state.bytesAnalyzed = Math.min(m.sizeBytes, m.bytes.length);
        state.lastError = null;
        state.promptSha256 = res.analysis.promptSha256;
        archive.membersDone++;
        archive.bytesAnalyzed += state.bytesAnalyzed;
        opts.analysesOut.push(res.analysis);
        analyzed++;
      } else if (res.error === 'empty-sample-skipped') {
        state.status = 'done';
        state.lastError = res.error;
        archive.membersDone++;
      } else {
        if (!wasFailed) archive.membersFailed++;
        state.status = 'failed';
        state.lastError = res.error;
      }
      saveProgress(opts.progressFile, opts.progress);
      if (res.analysis) opts.onAnalysesChanged?.();
    };
    const seen = await opts.listMembers(archive, isDone, async (m) => {
      if (cap !== null && analyzed >= cap) return;
      await acquire();
      const task: Promise<void> = (async () => {
        try {
          await processMember(m);
        } finally {
          release();
        }
      })();
      tasks.add(task);
      void task.finally(() => tasks.delete(task));
    });
    await Promise.all([...tasks]);
    archive.membersTotal = seen.membersSeen;
    archive.bytesTotal = seen.bytesTotal;
    const remaining = archive.members.filter((m) => m.status === 'pending').length;
    // A capped (partial-epoch) run leaves members unvisited: those are not
    // recorded yet, so compare accounted members against the seen total.
    const accounted = archive.membersDone + archive.membersFailed;
    archive.status = remaining === 0 && accounted >= seen.membersSeen ? 'complete' : 'partial';
    saveProgress(opts.progressFile, opts.progress);
    if (cap !== null && analyzed >= cap) break;
  }
  return coverageCounts(opts.progress, opts.analysesOut.length);
}
