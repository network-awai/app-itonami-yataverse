// yataverse-pds-relay: the signing relay and state of the Aozora PDS (codex:aozora-pds-yataverse).
//
// The repo signing key is in the Secure Enclave of the 21mbp host and never leaves it (KeyCustody,
// ADR-0093). The signing broker there (scripts/pds-signing-broker.mts) opens an outbound WebSocket
// to this relay, through the PDS origin (`/broker/connect`), so the host needs no inbound route,
// tunnel or DNS name. The PDS asks for a signature over a service binding (PdsRelayRpc.sign), the
// relay passes the request to the connected broker and returns the signature only after it
// verifies under the pinned public key. Nobody here holds a secret:
//
//   - the broker proves itself by signing a fresh challenge with the same key (SIGNER_KEYS pins
//     the public half), so only the key holder can attach;
//   - the PDS verifies every signature again before it uses it.
//
// It also keeps the small, strongly consistent state the PDS needs: each repo's head (compare and
// swap), OAuth requests, codes and token digests (never tokens), DPoP replay and nonces. Blocks
// are not kept here; they go to the bytes plane (Backblaze B2).
//
// One Durable Object instance ("main"). Its class is new in this Worker, so removing the Worker
// (`wrangler delete --name yataverse-pds-relay`) is the rollback; the PDS keeps reading pinned
// heads without it.
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { BROKER_HELLO_PREFIX, b64url, multikeyToP256, toLowS, verifyP256 } from '../../pds/src/keys.mts';

export const HELLO_PREFIX = BROKER_HELLO_PREFIX;
const SIGN_TIMEOUT_MS = 15_000;
const NONCE_ROTATE_MS = 180_000;

type Env = { RELAY_DO: DurableObjectNamespace<PdsRelay>; SIGNER_KEYS?: string };
type Pending = { resolve: (v: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>; mk: string; msg: Uint8Array };
type Attachment = { nonce: string; mk?: string; keyRef?: string; dids?: string[] };

export function pinnedKeys(env: { SIGNER_KEYS?: string }): Set<string> {
  return new Set(String(env?.SIGNER_KEYS ?? '').split(',').map((s) => s.trim()).filter((s) => multikeyToP256(s)));
}

function randomId(n = 16): string { return b64url.encode(crypto.getRandomValues(new Uint8Array(n))); }

export class PdsRelay extends DurableObject<Env> {
  private pending = new Map<string, Pending>();

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket only\n', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const nonce = randomId(24);
    server.serializeAttachment({ nonce } satisfies Attachment);
    server.send(JSON.stringify({ type: 'challenge', nonce }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { ws.close(1003, 'bad message'); return; }
    const att = ws.deserializeAttachment() as Attachment;
    if (m?.type === 'hello') {
      const pub = multikeyToP256(m.publicKey);
      const sig = b64url.decode(m.sig);
      const ok = pub && sig && pinnedKeys(this.env).has(m.publicKey)
        && sig.length === 64 && verifyP256(pub, new TextEncoder().encode(HELLO_PREFIX + att.nonce), toLowS(sig));
      if (!ok) { ws.close(1008, 'broker key not pinned or bad signature'); return; }
      const dids = Array.isArray(m.dids) ? m.dids.filter((d) => typeof d === 'string').slice(0, 32) : [];
      ws.serializeAttachment({ nonce: att.nonce, mk: m.publicKey, keyRef: String(m.keyRef ?? '').slice(0, 64), dids } satisfies Attachment);
      ws.send(JSON.stringify({ type: 'ready' }));
      return;
    }
    if (!att.mk) { ws.close(1008, 'hello first'); return; }
    if (m?.type === 'signature' && typeof m.id === 'string') {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      const sig = typeof m.sig === 'string' ? b64url.decode(m.sig) : null;
      if (!sig || sig.length !== 64) { p.reject(new Error(m.error ? `broker refused: ${String(m.error).slice(0, 80)}` : 'bad signature from broker')); return; }
      const low = toLowS(sig);
      if (!verifyP256(multikeyToP256(p.mk)!, p.msg, low)) { p.reject(new Error('broker signature does not verify')); return; }
      p.resolve(b64url.encode(low));
      return;
    }
    if (m?.type === 'approval' && typeof m.id === 'string') {
      const key = `approval-req:${m.id}`;
      const req = await this.ctx.storage.get<{ mk: string; msg: string; exp: number }>(key);
      if (!req || req.exp < Date.now()) return;
      const sig = typeof m.sig === 'string' ? b64url.decode(m.sig) : null;
      const msg = b64url.decode(req.msg)!;
      const decision = m.approved === true && sig && verifyP256(multikeyToP256(req.mk)!, msg, toLowS(sig)) ? 'approved' : 'denied';
      await this.ctx.storage.put(`approval:${m.id}`, { decision, sig: decision === 'approved' ? b64url.encode(toLowS(sig!)) : null, exp: req.exp });
      await this.ctx.storage.delete(key);
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> { try { ws.close(1000, 'bye'); } catch { /* closed */ } }

  private broker(mk: string): WebSocket | null {
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      if (a?.mk === mk) return ws;
    }
    return null;
  }

  status(): { brokers: { keyRef: string; publicKey: string; dids: string[] }[] } {
    const brokers = [];
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      if (a?.mk) brokers.push({ keyRef: a.keyRef ?? '', publicKey: a.mk, dids: a.dids ?? [] });
    }
    return { brokers };
  }

  /** Signature (base64url, compact low-S) by the broker holding `mk` over `msg`. */
  async sign(mk: string, kind: string, msgB64: string): Promise<string> {
    if (!pinnedKeys(this.env).has(mk)) throw new Error('signing key not pinned');
    const msg = b64url.decode(msgB64);
    if (!msg || msg.length > 4096) throw new Error('bad message');
    const ws = this.broker(mk);
    if (!ws) throw new Error('signing broker not connected');
    const id = randomId();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('signing broker timed out')); }, SIGN_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer, mk, msg });
      ws.send(JSON.stringify({ type: 'sign', id, kind, msg: msgB64 }));
    });
  }

  /** Ask the broker's host to confirm an OAuth grant. The answer arrives later (approvalStatus). */
  async requestApproval(id: string, mk: string, msgB64: string, summary: Record<string, string>, ttlMs: number): Promise<boolean> {
    if (!pinnedKeys(this.env).has(mk)) throw new Error('signing key not pinned');
    const exp = Date.now() + ttlMs;
    if (await this.ctx.storage.get(`approval:${id}`) || await this.ctx.storage.get(`approval-req:${id}`)) return true;
    const ws = this.broker(mk);
    if (!ws) return false;
    await this.ctx.storage.put(`approval-req:${id}`, { mk, msg: msgB64, exp });
    ws.send(JSON.stringify({ type: 'approve', id, msg: msgB64, summary }));
    return true;
  }

  async approvalStatus(id: string): Promise<{ decision: 'pending' | 'approved' | 'denied' | 'expired'; sig?: string }> {
    const a = await this.ctx.storage.get<{ decision: 'approved' | 'denied'; sig: string | null; exp: number }>(`approval:${id}`);
    if (a) return a.exp < Date.now() ? { decision: 'expired' } : { decision: a.decision, ...(a.sig ? { sig: a.sig } : {}) };
    const r = await this.ctx.storage.get<{ exp: number }>(`approval-req:${id}`);
    return r && r.exp >= Date.now() ? { decision: 'pending' } : { decision: 'expired' };
  }

  // ---- Repo heads -------------------------------------------------------------------------------
  async getHead(did: string): Promise<{ head: string; rev: string } | null> {
    return (await this.ctx.storage.get<{ head: string; rev: string }>(`head:${did}`)) ?? null;
  }

  /** Atomic within this object: no other event runs between the read and the write. */
  async casHead(did: string, expected: string | null, next: { head: string; rev: string }): Promise<{ ok: boolean; current: string | null }> {
    const cur = await this.ctx.storage.get<{ head: string; rev: string }>(`head:${did}`);
    if ((cur?.head ?? null) !== expected) return { ok: false, current: cur?.head ?? null };
    await this.ctx.storage.put(`head:${did}`, next);
    return { ok: true, current: next.head };
  }

  // ---- OAuth state (digests only; values expire) ------------------------------------------------
  async put(key: string, value: unknown, ttlMs: number): Promise<void> {
    await this.ctx.storage.put(`kv:${key}`, { value, exp: Date.now() + ttlMs });
  }

  async read(key: string): Promise<unknown> {
    const v = await this.ctx.storage.get<{ value: unknown; exp: number }>(`kv:${key}`);
    if (!v) return null;
    if (v.exp < Date.now()) { await this.ctx.storage.delete(`kv:${key}`); return null; }
    return v.value;
  }

  /** Read and delete in one step: a code or request URI can be used once. */
  async take(key: string): Promise<unknown> {
    const v = await this.read(key);
    await this.ctx.storage.delete(`kv:${key}`);
    return v;
  }

  async del(key: string): Promise<void> { await this.ctx.storage.delete(`kv:${key}`); }

  /** true the first time a DPoP proof id is seen within ttl, false on a replay. */
  async firstUse(jti: string, ttlMs: number): Promise<boolean> {
    const k = `jti:${jti}`;
    const v = await this.ctx.storage.get<number>(k);
    if (v && v > Date.now()) return false;
    await this.ctx.storage.put(k, Date.now() + ttlMs);
    return true;
  }

  /** DPoP server nonces: the current one and the one before it are accepted. */
  async nonces(): Promise<{ current: string; previous: string | null }> {
    let n = await this.ctx.storage.get<{ current: string; previous: string | null; at: number }>('nonce');
    if (!n || Date.now() - n.at > NONCE_ROTATE_MS) {
      n = { current: randomId(16), previous: n?.current ?? null, at: Date.now() };
      await this.ctx.storage.put('nonce', n);
    }
    return { current: n.current, previous: n.previous };
  }
}

/** RPC surface for the PDS (service binding with entrypoint PdsRelayRpc). */
export class PdsRelayRpc extends WorkerEntrypoint<Env> {
  private get stub() { return this.env.RELAY_DO.get(this.env.RELAY_DO.idFromName('main')); }
  fetch(request: Request) { return this.stub.fetch(request); }
  status() { return this.stub.status(); }
  sign(mk: string, kind: string, msgB64: string) { return this.stub.sign(mk, kind, msgB64); }
  requestApproval(id: string, mk: string, msgB64: string, summary: Record<string, string>, ttlMs: number) { return this.stub.requestApproval(id, mk, msgB64, summary, ttlMs); }
  approvalStatus(id: string) { return this.stub.approvalStatus(id); }
  getHead(did: string) { return this.stub.getHead(did); }
  casHead(did: string, expected: string | null, next: { head: string; rev: string }) { return this.stub.casHead(did, expected, next); }
  put(key: string, value: unknown, ttlMs: number) { return this.stub.put(key, value, ttlMs); }
  read(key: string) { return this.stub.read(key); }
  take(key: string) { return this.stub.take(key); }
  del(key: string) { return this.stub.del(key); }
  firstUse(jti: string, ttlMs: number) { return this.stub.firstUse(jti, ttlMs); }
  nonces() { return this.stub.nonces(); }
}

export default {
  // No public routes: the broker reaches the relay only through the PDS (/broker/connect).
  fetch(): Response { return new Response('not found\n', { status: 404 }); },
};
