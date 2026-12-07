#!/usr/bin/env node
// S0 usage measurement for Awai Drive / yataverse (AWAI-3997, ADR 0053 §段階 S0).
//
//   node scripts/usage/s0.mts [--out <ledger.jsonl>]
//
// Lists every version under the Worker's B2 prefix with a read-and-list-only key, totals stored
// bytes by object kind, estimates the monthly storage cost, and prints one JSON record (appended to
// --out when given). Values it cannot measure are written as `unknown` with the reason, never 0.
//
// Credentials: a JSON file with applicationKeyId, applicationKey and keyName (default
// ~/.config/yataverse/usage-ro-key.json, or YATAVERSE_USAGE_KEY_FILE). The file must not be readable
// by group or others. The key needs listFiles (and listBuckets) on the bucket; it should have no
// write or delete capability. Secrets are never printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRecord, summarize, type B2Version } from './s0-core.mts';

const AUTH_URL = 'https://api.backblazeb2.com/b2api/v4/b2_authorize_account';
const PAGE = 10000;

function readKey(file: string) {
  const st = fs.statSync(file);
  if ((st.mode & 0o077) !== 0) throw new Error(`${file} is readable by group or others; chmod 600 it`);
  const k = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!k.applicationKeyId || !k.applicationKey) throw new Error(`${file} lacks applicationKeyId/applicationKey`);
  return { id: String(k.applicationKeyId), secret: String(k.applicationKey), name: String(k.keyName ?? 'unknown') };
}

async function call(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${new URL(url).pathname} -> ${res.status} ${body.code ?? ''}`);
  return body;
}

async function main(argv: string[]) {
  const outIdx = argv.indexOf('--out');
  const out = outIdx >= 0 ? argv[outIdx + 1] : undefined;
  if (outIdx >= 0 && !out) throw new Error('--out needs a path');
  const keyFile = process.env.YATAVERSE_USAGE_KEY_FILE
    ?? path.join(os.homedir(), '.config/yataverse/usage-ro-key.json');
  const key = readKey(keyFile);

  const auth = await call(AUTH_URL, {
    headers: { authorization: 'Basic ' + Buffer.from(`${key.id}:${key.secret}`).toString('base64') },
  });
  const storage = auth.apiInfo?.storageApi;
  const bucket = storage?.allowed?.buckets?.[0] ?? (storage?.bucketId ? { id: storage.bucketId, name: storage.bucketName } : null);
  const prefix = storage?.allowed?.namePrefix ?? storage?.namePrefix ?? '';
  if (!storage?.apiUrl || !bucket?.id) throw new Error('key is not restricted to one bucket; refusing to guess which to measure');
  const caps: string[] = storage.allowed?.capabilities ?? storage.capabilities ?? [];
  const writeCaps = caps.filter((c) => /^(write|delete|bypass)/.test(c));
  if (writeCaps.length) throw new Error(`key has write/delete capabilities (${writeCaps.join(',')}); use a read-only key`);

  const versions: B2Version[] = [];
  let startFileName: string | undefined; let startFileId: string | undefined; let listCalls = 0;
  do {
    const page = await call(`${storage.apiUrl}/b2api/v4/b2_list_file_versions`, {
      method: 'POST',
      headers: { authorization: auth.authorizationToken, 'content-type': 'application/json' },
      body: JSON.stringify({ bucketId: bucket.id, prefix, maxFileCount: PAGE, startFileName, startFileId }),
    });
    listCalls += 1;
    for (const f of page.files ?? []) versions.push({
      fileName: f.fileName, fileId: f.fileId, action: f.action,
      contentLength: Number(f.contentLength ?? 0), uploadTimestamp: Number(f.uploadTimestamp ?? 0),
    });
    startFileName = page.nextFileName ?? undefined; startFileId = page.nextFileId ?? undefined;
  } while (startFileName);

  const record = buildRecord({
    at: new Date().toISOString(), bucket: bucket.name, prefix, keyName: key.name,
    summary: summarize(versions, prefix), listCalls,
  });
  const line = JSON.stringify(record);
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.appendFileSync(out, line + '\n');
  }
  process.stdout.write(JSON.stringify(record, null, 2) + '\n');
}

main(process.argv.slice(2)).catch((e) => { process.stderr.write(`usage-s0: ${e.message}\n`); process.exit(1); });
