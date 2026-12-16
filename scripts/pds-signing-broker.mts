// Signing broker for the Aozora PDS, run on the 21mbp host (codex:aozora-pds-yataverse, ADR-0093).
//
// The repo signing key is a P-256 key in this Mac's Secure Enclave (ops/keystore/se-p256.swift).
// The broker opens an outbound WebSocket to the PDS (`/broker/connect`, forwarded to the
// yataverse-pds-relay Durable Object), proves itself by signing the relay's challenge, and then
// signs only what it can check itself:
//
//   commit        an unsigned ATProto commit v3 of one of --dids, prev null
//   service-auth  a PDS-attested ES256 JWT for the bytes plane: lxm com.yataverse.importCar,
//                 aud did:web:yataverse.com, sub in --dids, lifetime <= 300 s, issued now
//   approve       an OAuth grant for one of --dids, after host-confirm: the owner compares the
//                 user code on the authorize page with the one printed here and answers y.
//                 --approve auto-test approves without asking, and only with a *-staging key.
//
// Nothing secret leaves this process or is logged: the key never leaves the Secure Enclave, and
// the log lines name only kinds, DIDs, user codes and outcomes.
//
//   node scripts/pds-signing-broker.mts key create <keyRef>     new Secure Enclave key -> KeyCustody record
//   node scripts/pds-signing-broker.mts key show <keyRef>       KeyCustody record of an existing key
//   node scripts/pds-signing-broker.mts run --pds <origin> --key-ref <keyRef> --dids <did,...> [--approve prompt|auto-test]
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeDagCbor } from '../src/dag-cbor.mts';
import { b64url, keyFingerprint, p256Multikey } from '../pds/src/keys.mts';
import { APPROVAL_PREFIX } from '../pds/src/oauth.mts';
import { BROKER_HELLO_PREFIX as HELLO_PREFIX } from '../pds/src/keys.mts';

const SWIFT_SRC = fileURLToPath(new URL('../ops/keystore/se-p256.swift', import.meta.url));
const HELPER_DIR = join(homedir(), 'Library', 'Caches', 'network.awai.yataverse-pds');
const HELPER = join(HELPER_DIR, 'se-p256');
const dec = new TextDecoder();

export function helperPath(): string {
  if (!existsSync(HELPER) || statSync(HELPER).mtimeMs < statSync(SWIFT_SRC).mtimeMs) {
    mkdirSync(HELPER_DIR, { recursive: true });
    execFileSync('swiftc', ['-O', '-o', HELPER, SWIFT_SRC], { stdio: 'inherit' });
  }
  return HELPER;
}

export function custodyRecord(keyRef: string, pubB64: string) {
  const pub = Uint8Array.from(Buffer.from(pubB64, 'base64'));
  return { keyRef, keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)', publicKeyMultibase: p256Multikey(pub), publicKeyFingerprint: keyFingerprint(pub) };
}

/** A long-lived helper process; one request at a time. */
export class Enclave {
  private p: ChildProcessWithoutNullStreams;
  private queue: ((line: string) => void)[] = [];
  constructor() {
    this.p = spawn(helperPath(), ['serve']);
    createInterface({ input: this.p.stdout }).on('line', (l) => this.queue.shift()?.(l));
    this.p.on('exit', (c) => { console.error(`[broker] signer helper exited ${c}`); process.exit(1); });
  }
  private call(req: Record<string, string>): Promise<Record<string, string>> {
    return new Promise((resolve) => { this.queue.push((l) => resolve(JSON.parse(l))); this.p.stdin.write(JSON.stringify(req) + '\n'); });
  }
  close() { this.p.removeAllListeners('exit'); this.p.kill(); }
  async pub(keyRef: string): Promise<string> { const r = await this.call({ op: 'pub', keyRef }); if (!r.publicKey) throw new Error(r.error); return r.publicKey; }
  async sign(keyRef: string, msg: Uint8Array): Promise<Uint8Array> {
    const r = await this.call({ op: 'sign', keyRef, msg: Buffer.from(msg).toString('base64') });
    if (!r.sig) throw new Error(r.error ?? 'sign failed');
    return Uint8Array.from(Buffer.from(r.sig, 'base64'));
  }
}

export type Policy = { dids: Set<string>; pdsDid: string; pdsOrigin: string; nowS?: () => number };

/** Why the broker refuses to sign `msg` as `kind`, or null when it may sign. */
export function refuseReason(kind: string, msg: Uint8Array, p: Policy): string | null {
  const now = p.nowS?.() ?? Math.floor(Date.now() / 1000);
  if (kind === 'commit') {
    let v;
    try { v = decodeDagCbor(msg).value; } catch { return 'commit is not dag-cbor'; }
    if (!(v instanceof Map)) return 'commit is not a map';
    const keys = [...v.keys()].sort().join(',');
    if (keys !== 'data,did,prev,rev,version') return `unexpected commit fields ${keys}`;
    if (Number(v.get('version')) !== 3 || v.get('prev') !== null) return 'not a v3 commit with prev null';
    if (!p.dids.has(String(v.get('did')))) return 'commit for a DID this broker does not sign for';
    if (!/^[234567a-z]{13}$/.test(String(v.get('rev')))) return 'rev is not a TID';
    return null;
  }
  if (kind === 'service-auth') {
    const parts = dec.decode(msg).split('.');
    if (parts.length !== 2) return 'not a JWT signing input';
    let h, b;
    try { h = JSON.parse(dec.decode(b64url.decode(parts[0])!)); b = JSON.parse(dec.decode(b64url.decode(parts[1])!)); } catch { return 'JWT does not parse'; }
    if (h.alg !== 'ES256' || h.typ !== 'JWT') return 'JWT header must be ES256';
    if (b.iss !== p.pdsDid || !p.dids.has(b.sub)) return 'JWT iss/sub not allowed';
    if (b.aud !== 'did:web:yataverse.com' || b.lxm !== 'com.yataverse.importCar') return 'JWT is not a bytes-plane CAR import token';
    if (!Number.isInteger(b.iat) || !Number.isInteger(b.exp) || b.exp - b.iat > 300 || Math.abs(b.iat - now) > 60) return 'JWT lifetime not allowed';
    return null;
  }
  if (kind === 'approve') {
    const t = dec.decode(msg);
    if (!t.startsWith(APPROVAL_PREFIX)) return 'not an approval';
    let a;
    try { a = JSON.parse(t.slice(APPROVAL_PREFIX.length)); } catch { return 'approval does not parse'; }
    if (a.aud !== p.pdsOrigin || !p.dids.has(a.sub) || !(a.exp > now)) return 'approval for another server, account or expired';
    return null;
  }
  return `unknown kind ${kind}`;
}

async function ask(q: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const a = await new Promise<string>((r) => rl.question(q, r));
  rl.close();
  return a.trim().toLowerCase() === 'y';
}

async function run(opts: { pds: string; keyRef: string; dids: string[]; approve: 'prompt' | 'auto-test' }) {
  if (opts.approve === 'auto-test' && !opts.keyRef.endsWith('-staging')) throw new Error('--approve auto-test is only for a *-staging key');
  const origin = new URL(opts.pds).origin;
  const policy: Policy = { dids: new Set(opts.dids), pdsDid: `did:web:${new URL(origin).hostname}`, pdsOrigin: origin };
  const se = new Enclave();
  const pubB64 = await se.pub(opts.keyRef);
  const mk = p256Multikey(Uint8Array.from(Buffer.from(pubB64, 'base64')));
  const log = (o: Record<string, unknown>) => console.error(JSON.stringify({ at: new Date().toISOString(), ...o }));
  log({ event: 'start', keyRef: opts.keyRef, publicKey: mk, dids: opts.dids, approve: opts.approve, pds: origin });
  const url = `${origin.replace(/^http/, 'ws')}/broker/connect`;
  let backoff = 1000;
  for (;;) {
    await new Promise<void>((done) => {
      const ws = new WebSocket(url);
      ws.onopen = () => { backoff = 1000; log({ event: 'connected' }); };
      ws.onclose = (e) => { log({ event: 'closed', code: e.code, reason: e.reason }); done(); };
      ws.onerror = () => {};
      ws.onmessage = async (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === 'challenge') {
          const sig = await se.sign(opts.keyRef, new TextEncoder().encode(HELLO_PREFIX + m.nonce));
          ws.send(JSON.stringify({ type: 'hello', publicKey: mk, keyRef: opts.keyRef, dids: opts.dids, sig: b64url.encode(sig) }));
        } else if (m.type === 'ready') {
          log({ event: 'ready' });
        } else if (m.type === 'sign') {
          const msg = b64url.decode(m.msg) ?? new Uint8Array();
          const why = refuseReason(m.kind, msg, policy);
          if (why) { log({ event: 'refused', kind: m.kind, why }); ws.send(JSON.stringify({ type: 'signature', id: m.id, error: why })); return; }
          const sig = await se.sign(opts.keyRef, msg);
          log({ event: 'signed', kind: m.kind });
          ws.send(JSON.stringify({ type: 'signature', id: m.id, sig: b64url.encode(sig) }));
        } else if (m.type === 'approve') {
          const msg = b64url.decode(m.msg) ?? new Uint8Array();
          const why = refuseReason('approve', msg, policy);
          const s = m.summary ?? {};
          let ok = !why;
          if (ok && opts.approve === 'prompt') ok = await ask(`\nSign-in request: ${s.client} (${s.clientId})\n  account ${s.account} ${s.did}\n  scope ${s.scope}\n  user code ${s.userCode}\nApprove? [y/N] `);
          log({ event: ok ? 'approved' : 'denied', userCode: s.userCode, did: s.did, ...(why ? { why } : {}) });
          const sig = ok ? b64url.encode(await se.sign(opts.keyRef, msg)) : undefined;
          ws.send(JSON.stringify({ type: 'approval', id: m.id, approved: ok, ...(sig ? { sig } : {}) }));
        }
      };
    });
    await new Promise((r) => setTimeout(r, backoff));
    backoff = Math.min(backoff * 2, 30_000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, sub, ...rest] = process.argv.slice(2);
  const opt = (n: string) => { const a = [sub, ...rest]; const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  if (cmd === 'key' && (sub === 'create' || sub === 'show') && rest[0]) {
    const out = execFileSync(helperPath(), [sub === 'create' ? 'create' : 'pub', rest[0]], { encoding: 'utf8' });
    const { keyRef, publicKey } = JSON.parse(out);
    console.log(JSON.stringify({ ...custodyRecord(keyRef, publicKey), ...(sub === 'create' ? { createdAt: new Date().toISOString() } : {}) }, null, 2));
  } else if (cmd === 'run') {
    const pds = opt('--pds'), keyRef = opt('--key-ref'), dids = String(opt('--dids') ?? '').split(',').filter(Boolean);
    const approve = (opt('--approve') ?? 'prompt') as 'prompt' | 'auto-test';
    if (!pds || !keyRef || !dids.length || !['prompt', 'auto-test'].includes(approve)) { console.error('usage: run --pds <origin> --key-ref <ref> --dids <did,...> [--approve prompt|auto-test]'); process.exit(2); }
    await run({ pds, keyRef, dids, approve });
  } else {
    console.error('usage: node scripts/pds-signing-broker.mts key create|show <keyRef> | run --pds <origin> --key-ref <ref> --dids <did,...> [--approve prompt|auto-test]');
    process.exit(2);
  }
}
