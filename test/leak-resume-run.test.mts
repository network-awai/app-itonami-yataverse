import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function waitFor(pred: () => boolean, what: string, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return;
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${what}`);
}

function runScript(args: string[], env: NodeJS.ProcessEnv): { child: ChildProcess; output: () => string } {
  const script = fileURLToPath(new URL('../scripts/leak-resume-run.mts', import.meta.url));
  const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '';
  child.stdout?.on('data', (d: Buffer) => { buf += d.toString(); });
  child.stderr?.on('data', (d: Buffer) => { buf += d.toString(); });
  return { child, output: () => buf };
}

test('leak-resume-run persists analyses incrementally and resumes after SIGKILL without duplicates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-runner-'));
  let server: Server | undefined;
  try {
    const members = Array.from({ length: 5 }, (_, i) => ({
      name: `m${i}.txt`,
      data: Buffer.from(`synthetic${i}@example.com:password${i}`),
    }));
    fs.writeFileSync(path.join(dir, 'sample.tar.gz'), gzipSync(tarBytes(members)), { mode: 0o600 });
    const progressFile = path.join(dir, 'progress.json');
    const outFile = path.join(dir, 'analyses.json');
    const emailIndexOut = path.join(dir, 'email-index.json');
    const sidecar = `${outFile}.jsonl`;
    const sidecarLines = (): number =>
      fs.existsSync(sidecar) ? fs.readFileSync(sidecar, 'utf8').split('\n').filter((l) => l.trim()).length : 0;

    let requests = 0;
    let hangAfter = Number.POSITIVE_INFINITY;
    server = createServer((req, res) => {
      requests++;
      req.on('data', () => {});
      req.on('end', () => {
        if (requests > hangAfter) return; // hang: client timeout (120s) never reached; test kills first
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                kind: 'combo-list', summary: 'synthetic sample', actorHints: [],
                domains: ['example.com'], hasEmails: true, hasPasswords: false, severity: 'low',
              }),
            },
          }],
        }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const env = {
      MURAKUMO_URL: `http://127.0.0.1:${port}/v1/chat/completions`,
      MURAKUMO_MODEL: 'qwen4-35b-a3b',
    };
    const args = ['--dir', dir, '--progress', progressFile, '--out', outFile, '--email-index-out', emailIndexOut, '--max-attempts', '1'];

    // Phase 1: hang on the 3rd analysis, kill -9 once 2 analyses persisted.
    hangAfter = 2;
    const p1 = runScript(args, env);
    await waitFor(() => sidecarLines() >= 2, 'incremental analyses sidecar');
    p1.child.kill('SIGKILL');
    await new Promise((r) => p1.child.once('exit', r));
    assert.ok(sidecarLines() >= 2, `expected >=2 persisted analyses before kill, got ${sidecarLines()}`);

    // Phase 2: healthy server; resume must finish all 5 without duplicating.
    hangAfter = Number.POSITIVE_INFINITY;
    const before = requests;
    const p2 = runScript(args, env);
    const exit2 = await new Promise<number | null>((r) => p2.child.once('exit', (c) => r(c)));
    assert.equal(exit2, 0, p2.output());
    assert.match(p2.output(), /archives=1\/1 members=5 failed=0 analyses=5/);
    assert.ok(requests > before);
    const analyses = JSON.parse(fs.readFileSync(outFile, 'utf8')) as Array<{ path: string; promptSha256: string }>;
    assert.equal(analyses.length, 5);
    assert.equal(new Set(analyses.map((a) => a.path)).size, 5);
    const index = JSON.parse(fs.readFileSync(emailIndexOut, 'utf8')) as unknown[];
    assert.ok(index.length >= 5, `email index entries=${index.length}`);

    // Phase 3: fully resumed run makes no new model calls and duplicates nothing.
    const before3 = requests;
    const p3 = runScript(args, env);
    const exit3 = await new Promise<number | null>((r) => p3.child.once('exit', (c) => r(c)));
    assert.equal(exit3, 0, p3.output());
    assert.equal(requests, before3);
    const analyses3 = JSON.parse(fs.readFileSync(outFile, 'utf8')) as unknown[];
    assert.equal(analyses3.length, 5);
  } finally {
    server?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
