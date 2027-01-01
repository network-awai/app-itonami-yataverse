import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  analyzeMemberWithRetry,
  coverageCounts,
  createProgress,
  loadProgress,
  runResumableAnalysis,
  saveProgress,
  streamTarGzMembers,
  type MurakumoAnalysis,
  type StreamedMember,
} from '../src/leak-resume.mts';

function tarBytes(files: Array<{ name: string; data: Buffer }>): Buffer {
  const parts: Buffer[] = [];
  for (const f of files) {
    const header = Buffer.alloc(512);
    header.write(f.name, 0, 100, 'utf8');
    header.write(f.data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8');
    header.write('ustar\0', 257, 6, 'utf8');
    header.write('00', 263, 2, 'utf8');
    for (let i = 148; i < 156; i++) header[i] = 32;
    let sum = 0;
    for (const b of header) sum += b;
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
    parts.push(header);
    parts.push(f.data);
    const pad = (512 - (f.data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

function writeTempTarGz(files: Array<{ name: string; data: Buffer }>): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-resume-'));
  const file = path.join(dir, 'sample.tar.gz');
  fs.writeFileSync(file, gzipSync(tarBytes(files)), { mode: 0o600 });
  return { dir, file };
}

test('streamTarGzMembers yields every member with bounded bytes', async () => {
  const { dir, file } = writeTempTarGz([
    { name: 'a.txt', data: Buffer.from('alice@example.com:x') },
    { name: 'sub/b.txt', data: Buffer.from('bob@example.net:y') },
    { name: 'empty.txt', data: Buffer.alloc(0) },
  ]);
  try {
    const seen: StreamedMember[] = [];
    const res = await streamTarGzMembers(file, { maxMemberBytes: 1024, onMember: (m) => void seen.push(m) });
    assert.equal(res.membersSeen, 3);
    assert.deepEqual(seen.map((m) => m.memberPath).sort(), ['a.txt', 'empty.txt', 'sub/b.txt']);
    assert.ok(seen.every((m) => m.bytes.length <= 1024));
    assert.equal(res.truncated, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('streamTarGzMembers caps per-member bytes and skips finished members', async () => {
  const { dir, file } = writeTempTarGz([
    { name: 'big.txt', data: Buffer.from('z'.repeat(5000)) },
    { name: 'small.txt', data: Buffer.from('hi') },
  ]);
  try {
    // Skipped members are not materialized and do not count as truncation.
    const kept: string[] = [];
    const skipped = await streamTarGzMembers(file, {
      maxMemberBytes: 100,
      isDone: (_i, p) => p === 'big.txt',
      onMember: (m) => void kept.push(m.memberPath),
    });
    assert.equal(skipped.membersSeen, 2);
    assert.deepEqual(kept, ['small.txt']);
    assert.equal(skipped.truncated, false);
    // A kept member larger than the cap is reported truncated with bounded bytes.
    const sizes: number[] = [];
    const capped = await streamTarGzMembers(file, {
      maxMemberBytes: 100,
      onMember: (m) => void sizes.push(m.bytes.length),
    });
    assert.deepEqual(sizes.sort((a, b) => a - b), [2, 100]);
    assert.equal(capped.truncated, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('directory entries do not stall the stream (Collection-1 shape)', async () => {
  const header = (name: string, size: number, type: string): Buffer => {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, 'utf8');
    h.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8');
    h.write('ustar\0', 257, 6, 'utf8');
    h[156] = type.charCodeAt(0);
    for (let i = 148; i < 156; i++) h[i] = 32;
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
    return h;
  };
  const data = Buffer.from('alice@example.com:x');
  const tar = Buffer.concat([
    header('./Collection  #1/dir/', 0, '5'),
    header('./Collection  #1/dir/a.txt', data.length, '0'),
    data,
    Buffer.alloc((512 - (data.length % 512)) % 512),
    Buffer.alloc(1024),
  ]);
  const { dir, file } = (() => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-resume-dir-'));
    const f = path.join(d, 'with-dir.tar.gz');
    fs.writeFileSync(f, gzipSync(tar), { mode: 0o600 });
    return { dir: d, file: f };
  })();
  try {
    const kept: string[] = [];
    const res = await streamTarGzMembers(file, { onMember: (m) => void kept.push(m.memberPath) });
    assert.equal(res.membersSeen, 1);
    assert.deepEqual(kept, ['./Collection  #1/dir/a.txt']);
    assert.equal(res.truncated, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('unsafe tar paths do not break the stream', async () => {
  const { dir, file } = writeTempTarGz([
    { name: '../evil.txt', data: Buffer.from('x') },
    { name: 'ok.txt', data: Buffer.from('y') },
  ]);
  try {
    const kept: string[] = [];
    await streamTarGzMembers(file, { onMember: (m) => void kept.push(m.memberPath) });
    assert.ok(kept.includes('../evil.txt') || kept.includes('ok.txt'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('analyzeMemberWithRetry retries 1-by-1 then records the error', async () => {
  let calls = 0;
  const failing = async () => {
    calls++;
    throw new Error('murakumo-down');
  };
  const res = await analyzeMemberWithRetry({
    memberPath: 'a::m',
    bytes: new TextEncoder().encode('alice@example.com:x'),
    sha256: 'ab'.repeat(32),
    origin: 'a',
    chat: failing,
    sampleChars: 6000,
    maxAttempts: 3,
  });
  assert.equal(res.analysis, null);
  assert.equal(res.attempts, 3);
  assert.equal(calls, 3);
  // analyzeWithMurakumo converts the chat throw into its honest fallback, so
  // the recorded error names the fallback, not the transport message.
  assert.equal(res.error, 'murakumo-analysis-unavailable');
});

test('analyzeMemberWithRetry succeeds after a transient failure', async () => {
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls === 1) throw new Error('timeout');
    return JSON.stringify({ kind: 'combo-list', summary: 's', actorHints: [], domains: [], hasEmails: true, hasPasswords: false, severity: 'low' });
  };
  const res = await analyzeMemberWithRetry({
    memberPath: 'a::m',
    bytes: new TextEncoder().encode('alice@example.com:x'),
    sha256: 'ab'.repeat(32),
    origin: 'a',
    chat: flaky,
    sampleChars: 6000,
    maxAttempts: 3,
  });
  assert.equal(res.error, null);
  assert.equal(res.attempts, 2);
  assert.equal(res.analysis?.kind, 'combo-list');
  assert.equal(res.analysis?.model, 'qwen4-35b-a3b');
});

test('progress file round-trips and rejects foreign models', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-progress-'));
  try {
    const file = path.join(dir, 'progress.json');
    const p = createProgress([{ archivePath: '/w/a.tar.gz', archiveId: 'a.tar.gz', fileSizeBytes: 10 }]);
    saveProgress(file, p);
    const back = loadProgress(file);
    assert.equal(back?.model, 'qwen4-35b-a3b');
    fs.writeFileSync(file, JSON.stringify({ ...p, model: 'other-model' }));
    assert.throws(() => loadProgress(file), /incompatible/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runResumableAnalysis resumes without duplicating analyses', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-run-'));
  try {
    const progressFile = path.join(dir, 'progress.json');
    const progress = createProgress([
      { archivePath: 'a.tar.gz', archiveId: 'a.tar.gz', fileSizeBytes: 100 },
    ]);
    const members: StreamedMember[] = [
      { index: 0, memberPath: 'm1.txt', sizeBytes: 10, bytes: new TextEncoder().encode('a@example.com'), truncated: false },
      { index: 1, memberPath: 'm2.txt', sizeBytes: 10, bytes: new TextEncoder().encode('b@example.com'), truncated: false },
      { index: 2, memberPath: 'm3.txt', sizeBytes: 10, bytes: new TextEncoder().encode('c@example.com'), truncated: false },
    ];
    const fakeAnalyze = async (input: { memberPath: string }): Promise<{ analysis: MurakumoAnalysis | null; attempts: number; error: string | null }> => {
      if (input.memberPath.endsWith('m2.txt') && (fakeAnalyze as { failOnce?: boolean }).failOnce) {
        (fakeAnalyze as { failOnce?: boolean }).failOnce = false;
        return { analysis: null, attempts: 1, error: 'boom' };
      }
      return {
        analysis: {
          path: input.memberPath, kind: 'combo-list', summary: 's', actorHints: [], domains: [],
          hasEmails: true, hasPasswords: false, severity: 'low', promptSha256: 'p'.repeat(64), model: 'qwen4-35b-a3b',
        },
        attempts: 1,
        error: null,
      };
    };
    (fakeAnalyze as { failOnce?: boolean }).failOnce = true;
    const listMembers = async (
      _archive: unknown,
      isDone: (index: number, memberPath: string) => boolean,
      onMember: (m: StreamedMember) => void | Promise<void>,
    ) => {
      let seen = 0;
      for (const m of members) {
        seen++;
        if (!isDone(m.index, m.memberPath)) await onMember(m);
      }
      return { membersSeen: seen, bytesTotal: 30, truncated: false };
    };
    const analyses: MurakumoAnalysis[] = [];
    // Run 1: cap at 1 analysed member (partial epoch). Archive stays partial.
    const c1 = await runResumableAnalysis({
      progress, progressFile, analysesOut: analyses, listMembers, analyze: fakeAnalyze, maxMembers: 1,
    });
    assert.equal(analyses.length, 1);
    assert.equal(c1.membersDone, 1);
    assert.equal(c1.archivesComplete, 0);
    // Run 2: no cap; m2 fails 1-by-1 (failOnce consumed), m3 completes.
    const reloaded2 = loadProgress(progressFile)!;
    const c2 = await runResumableAnalysis({
      progress: reloaded2, progressFile, analysesOut: analyses, listMembers, analyze: fakeAnalyze, maxMembers: null,
    });
    assert.equal(analyses.length, 2);
    assert.equal(c2.membersDone, 2);
    assert.equal(c2.membersFailed, 1);
    assert.equal(c2.archivesComplete, 1); // every member visited
    // Run 3: the failed member is retried alone and succeeds.
    const reloaded3 = loadProgress(progressFile)!;
    const c3 = await runResumableAnalysis({
      progress: reloaded3, progressFile, analysesOut: analyses, listMembers, analyze: fakeAnalyze, maxMembers: null,
    });
    assert.equal(analyses.length, 3);
    assert.equal(c3.membersDone, 3);
    assert.equal(c3.membersFailed, 0);
    const cov = coverageCounts(reloaded3, analyses.length);
    assert.equal(cov.archivesComplete, 1);
    assert.equal(cov.analyses, 3);
    assert.equal(cov.membersPending, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('recoverMissingAnalyses revisits done-but-missing members only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-recover-'));
  try {
    const progressFile = path.join(dir, 'progress.json');
    const progress = createProgress([{ archivePath: 'a.tar.gz', archiveId: 'a.tar.gz', fileSizeBytes: 100 }]);
    const archive = progress.archives[0]!;
    const mk = (memberPath: string, over: Partial<archive['members'][number]>): archive['members'][number] => ({
      memberPath, byteSize: 10, bytesAnalyzed: 10, status: 'done', attempts: 1, lastError: null, promptSha256: null, ...over,
    });
    // m1: done and its analysis persisted. m2: done but analysis lost (the
    // epoch5 crash shape). m3: legitimately empty-sample-skipped.
    archive.members.push(
      mk('m1.txt', { promptSha256: 'a'.repeat(64) }),
      mk('m2.txt', { promptSha256: 'b'.repeat(64), byteSize: 20, bytesAnalyzed: 20 }),
      mk('m3.txt', { lastError: 'empty-sample-skipped', promptSha256: null, bytesAnalyzed: 0 }),
    );
    archive.membersDone = 3;
    archive.bytesAnalyzed = 30;
    archive.membersTotal = 3;
    archive.bytesTotal = 60;
    archive.status = 'complete';
    saveProgress(progressFile, progress);
    const analyses: MurakumoAnalysis[] = [{
      path: 'a.tar.gz::m1.txt', kind: 'combo-list', summary: 's', actorHints: [], domains: [],
      hasEmails: true, hasPasswords: false, severity: 'low', promptSha256: 'a'.repeat(64), model: 'qwen4-35b-a3b',
    }];
    const streamed: StreamedMember[] = [
      { index: 0, memberPath: 'm1.txt', sizeBytes: 10, bytes: new TextEncoder().encode('a@example.com'), truncated: false },
      { index: 1, memberPath: 'm2.txt', sizeBytes: 20, bytes: new TextEncoder().encode('b@example.com1234567'), truncated: false },
      { index: 2, memberPath: 'm3.txt', sizeBytes: 10, bytes: new TextEncoder().encode(''), truncated: false },
    ];
    const called: string[] = [];
    let changed = 0;
    const cov = await runResumableAnalysis({
      progress: loadProgress(progressFile)!,
      progressFile,
      analysesOut: analyses,
      listMembers: async (_a, isDone, onMember) => {
        for (const m of streamed) if (!isDone(m.index, m.memberPath)) await onMember(m);
        return { membersSeen: 3, bytesTotal: 60, truncated: false };
      },
      analyze: async (input) => {
        called.push(input.memberPath);
        return {
          analysis: {
            path: input.memberPath, kind: 'combo-list', summary: 's', actorHints: [], domains: [],
            hasEmails: true, hasPasswords: false, severity: 'low', promptSha256: 'b'.repeat(64), model: 'qwen4-35b-a3b',
          },
          attempts: 1,
          error: null,
        };
      },
      maxMembers: null,
      recoverMissingAnalyses: true,
      existingPromptSha256s: new Set(['a'.repeat(64)]),
      onAnalysesChanged: () => { changed++; },
    });
    assert.deepEqual(called, ['a.tar.gz::m2.txt']);
    assert.equal(changed, 1);
    assert.equal(analyses.length, 2);
    assert.equal(cov.membersDone, 3); // reset did not double-count
    assert.equal(cov.membersFailed, 0);
    assert.equal(cov.bytesAnalyzed, 30);
    assert.equal(cov.archivesComplete, 1);
    assert.equal(cov.analyses, 2);
    const after = loadProgress(progressFile)!;
    assert.equal(after.archives[0]!.members.find((m) => m.memberPath === 'm3.txt')!.lastError, 'empty-sample-skipped');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('complete archive with pending members from a dead recovery reset is revisited', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-pend-'));
  try {
    const progressFile = path.join(dir, 'progress.json');
    const progress = createProgress([{ archivePath: 'a.tar.gz', archiveId: 'a.tar.gz', fileSizeBytes: 100 }]);
    const archive = progress.archives[0]!;
    archive.members.push(
      // m1: done and persisted. m2: reset to pending by a recovery run that
      // then died; archive status stayed 'complete' (stale). The next run
      // must revisit m2 despite no done-but-missing members existing.
      { memberPath: 'm1.txt', byteSize: 10, bytesAnalyzed: 10, status: 'done', attempts: 2, lastError: null, promptSha256: 'a'.repeat(64) },
      { memberPath: 'm2.txt', byteSize: 10, bytesAnalyzed: 0, status: 'pending', attempts: 0, lastError: null, promptSha256: null },
    );
    archive.membersDone = 1;
    archive.membersTotal = 2;
    archive.bytesTotal = 20;
    archive.bytesAnalyzed = 10;
    archive.status = 'complete';
    saveProgress(progressFile, progress);
    const analyses: MurakumoAnalysis[] = [{
      path: 'a.tar.gz::m1.txt', kind: 'combo-list', summary: 's', actorHints: [], domains: [],
      hasEmails: true, hasPasswords: false, severity: 'low', promptSha256: 'a'.repeat(64), model: 'qwen4-35b-a3b',
    }];
    const members: StreamedMember[] = [
      { index: 0, memberPath: 'm1.txt', sizeBytes: 10, bytes: new TextEncoder().encode('a@example.com'), truncated: false },
      { index: 1, memberPath: 'm2.txt', sizeBytes: 10, bytes: new TextEncoder().encode('b@example.com'), truncated: false },
    ];
    const called: string[] = [];
    const cov = await runResumableAnalysis({
      progress: loadProgress(progressFile)!,
      progressFile,
      analysesOut: analyses,
      listMembers: async (_a, isDone, onMember) => {
        for (const m of members) if (!isDone(m.index, m.memberPath)) await onMember(m);
        return { membersSeen: 2, bytesTotal: 20, truncated: false };
      },
      analyze: async (input) => {
        called.push(input.memberPath);
        return {
          analysis: {
            path: input.memberPath, kind: 'combo-list', summary: 's', actorHints: [], domains: [],
            hasEmails: true, hasPasswords: false, severity: 'low', promptSha256: 'b'.repeat(64), model: 'qwen4-35b-a3b',
          },
          attempts: 1,
          error: null,
        };
      },
      maxMembers: null,
      recoverMissingAnalyses: true,
      existingPromptSha256s: new Set(['a'.repeat(64)]),
    });
    assert.deepEqual(called, ['a.tar.gz::m2.txt']);
    assert.equal(cov.membersDone, 2);
    assert.equal(cov.membersPending, 0);
    assert.equal(cov.archivesComplete, 1);
    assert.equal(analyses.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('concurrency bounds simultaneous analyses and completes all members', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-conc-'));
  try {
    const progressFile = path.join(dir, 'progress.json');
    const progress = createProgress([{ archivePath: 'a.tar.gz', archiveId: 'a.tar.gz', fileSizeBytes: 100 }]);
    const members: StreamedMember[] = Array.from({ length: 9 }, (_, i) => ({
      index: i, memberPath: `m${i}.txt`, sizeBytes: 10,
      bytes: new TextEncoder().encode(`u${i}@example.com`), truncated: false,
    }));
    let activeNow = 0;
    let maxActive = 0;
    const analyses: MurakumoAnalysis[] = [];
    const cov = await runResumableAnalysis({
      progress,
      progressFile,
      analysesOut: analyses,
      listMembers: async (_a, isDone, onMember) => {
        for (const m of members) if (!isDone(m.index, m.memberPath)) await onMember(m);
        return { membersSeen: members.length, bytesTotal: 90, truncated: false };
      },
      analyze: async (input) => {
        activeNow++;
        maxActive = Math.max(maxActive, activeNow);
        await new Promise((r) => setTimeout(r, 15));
        activeNow--;
        return {
          analysis: {
            path: input.memberPath, kind: 'other', summary: 's', actorHints: [], domains: [],
            hasEmails: true, hasPasswords: false, severity: 'low',
            promptSha256: input.memberPath.padEnd(64, 'x').slice(0, 64), model: 'qwen4-35b-a3b',
          },
          attempts: 1,
          error: null,
        };
      },
      maxMembers: null,
      concurrency: 3,
    });
    assert.ok(maxActive > 1, `expected overlap, maxActive=${maxActive}`);
    assert.ok(maxActive <= 3, `concurrency bound exceeded: ${maxActive}`);
    assert.equal(cov.membersDone, 9);
    assert.equal(cov.archivesComplete, 1);
    assert.equal(analyses.length, 9);
    assert.equal(new Set(analyses.map((a) => a.path)).size, 9);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
