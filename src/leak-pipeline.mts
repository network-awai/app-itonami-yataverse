// Torrent -> decrypt -> decompress -> Murakumo ontology analysis -> snapshot pipeline.
//
// Stage contract (each stage records its own evidence; nothing is upgraded
// from a claim to a fact without a verifier):
//   1. sync      Cloudflare Container webseed fetch, sealed chunks to B2.
//   2. decrypt   Owner recipient key opens wrapped chunks (Mac only).
//   3. decompress gzip / tar.gz / zip members are expanded in memory with
//                strict path, count, and byte budgets. Nested archives are
//                expanded recursively up to a fixed depth.
//   4. analyze   Murakumo Qwen4 worker classifies each expanded text sample
//                into ontology fields (kind, actor hints, domains, severity).
//                The worker output is stored as a claim with its prompt hash;
//                deterministic rules still decide alerts.
//   5. snapshot  Events, actors, domains, analyses, and alerts land in one
//                Ontology SQL snapshot pinned to B2.
//
// Privacy: raw leak payloads never leave the decrypt host. Murakumo receives
// bounded samples only (first N bytes of text members, capped), never whole
// archives and never watchlist addresses.
import crypto from 'node:crypto';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { readTorrentFromFleetBlocks } from './torrent-peer-sync.mts';

export interface ExpandedMember {
  path: string;
  bytes: Uint8Array;
  sha256: string;
  origin: string;
}

export interface MurakumoAnalysis {
  path: string;
  kind: string;
  summary: string;
  actorHints: string[];
  domains: string[];
  hasEmails: boolean;
  hasPasswords: boolean;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'unknown';
  promptSha256: string;
  model: string;
}

export interface PipelineArchiveRecord {
  path: string;
  depth: number;
  expandedCount: number;
  expandedBytes: number;
  truncated: boolean;
}

const DEFAULT_MAX_MEMBERS = 2000;
const DEFAULT_MAX_EXPANDED_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_SAMPLE_CHARS = 6000;

const sha256hex = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

function safeJoinPath(base: string, name: string): string | null {
  const clean = name.replace(/\\0/g, '').replace(/\\\\/g, '/');
  const parts = clean.split('/').filter((p) => p && p !== '.' );
  if (parts.some((p) => p === '..')) return null;
  const joined = [...(base ? base.split('/') : []), ...parts].join('/');
  if (!joined || joined.startsWith('/') || /^[a-zA-Z]:/.test(joined)) return null;
  return joined;
}

function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function isTar(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  const magic = new TextDecoder('latin1').decode(bytes.subarray(257, 265));
  return magic.startsWith('ustar');
}

function readTarMembers(bytes: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const out: Array<{ name: string; data: Uint8Array }> = [];
  let off = 0;
  const text = (buf: Uint8Array) => new TextDecoder('utf-8', { fatal: false }).decode(buf).replace(/\0.*$/s, '');
  while (off + 512 <= bytes.length) {
    const header = bytes.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const name = text(header.subarray(0, 100));
    const sizeText = text(header.subarray(124, 136)).trim();
    const size = sizeText ? parseInt(sizeText, 8) : 0;
    if (!Number.isFinite(size) || size < 0) break;
    const typeFlag = String.fromCharCode(header[156] ?? 48);
    const prefix = text(header.subarray(345, 500));
    const fullName = prefix ? `${prefix}/${name}` : name;
    const dataStart = off + 512;
    if ((typeFlag === '0' || typeFlag === '\0' || typeFlag === '7') && fullName) {
      out.push({ name: fullName, data: new Uint8Array(bytes.subarray(dataStart, dataStart + size)) });
    }
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return out;
}

export interface ExpandOptions {
  maxMembers?: number;
  maxExpandedBytes?: number;
  maxDepth?: number;
}

export function expandArchiveMembers(files: Map<string, Uint8Array>, opts: ExpandOptions = {}): { members: ExpandedMember[]; archives: PipelineArchiveRecord[] } {
  const maxMembers = opts.maxMembers ?? DEFAULT_MAX_MEMBERS;
  const maxBytes = opts.maxExpandedBytes ?? DEFAULT_MAX_EXPANDED_BYTES;
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const members: ExpandedMember[] = [];
  const archives: PipelineArchiveRecord[] = [];
  let totalBytes = 0;
  const visit = (pathIn: string, data: Uint8Array, depth: number, origin: string): void => {
    if (depth > maxDepth) return;
    const lower = pathIn.toLowerCase();
    const gz = isGzip(data) || lower.endsWith('.gz');
    const tarLike = isTar(gz ? safeGunzip(data) : data) || lower.endsWith('.tar') || lower.endsWith('.tar.gz') || lower.endsWith('.tgz');
    const zipLike = data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
    if (gz || tarLike || zipLike) {
      const inner = gz ? safeGunzip(data) : data;
      let children: Array<{ name: string; data: Uint8Array }> = [];
      let kind = 'archive';
      if (zipLike) { children = readZipMembers(data); kind = 'zip'; }
      else if (isTar(inner) || lower.includes('.tar')) { children = readTarMembers(inner); kind = 'tar'; }
      else if (gz) { children = [{ name: pathIn.split('/').pop().replace(/\.gz$/i, ''), data: inner }]; kind = 'gzip'; }
      const rec: PipelineArchiveRecord = { path: pathIn, depth, expandedCount: children.length, expandedBytes: children.reduce((n, c) => n + c.data.length, 0), truncated: false };
      for (const child of children) {
        if (members.length >= maxMembers || totalBytes + child.data.length > maxBytes) { rec.truncated = true; break; }
        const joined = safeJoinPath(pathIn.replace(/\\.(tar\\.gz|tgz|tar|zip|gz)$/i, ''), child.name);
        if (!joined) continue;
        visit(joined, child.data, depth + 1, `${origin}::${kind}:${pathIn}`);
      }
      archives.push(rec);
      return;
    }
    if (members.length >= maxMembers || totalBytes + data.length > maxBytes) return;
    totalBytes += data.length;
    members.push({ path: pathIn, bytes: data, sha256: sha256hex(data), origin });
  };
  for (const [path, data] of files) visit(path, data, 0, path);
  return { members, archives };
}

function safeGunzip(data: Uint8Array): Uint8Array {
  try { return new Uint8Array(gunzipSync(Buffer.from(data), { maxOutputLength: 512 * 1024 * 1024 })); }
  catch { return data; }
}

function readZipMembers(bytes: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const out: Array<{ name: string; data: Uint8Array }> = [];
  let off = 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (off + 30 <= bytes.length) {
    if (!(bytes[off] === 0x50 && bytes[off + 1] === 0x4b && bytes[off + 2] === 0x03 && bytes[off + 3] === 0x04)) break;
    const method = dv.getUint16(off + 8, true);
    const compSize = dv.getUint32(off + 18, true);
    const nameLen = dv.getUint16(off + 26, true);
    const extraLen = dv.getUint16(off + 28, true);
    const name = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(off + 30, off + 30 + nameLen));
    const dataStart = off + 30 + nameLen + extraLen;
    const comp = bytes.subarray(dataStart, dataStart + compSize);
    if (name && !name.endsWith('/')) {
      try {
        const data = method === 0 ? new Uint8Array(comp) : new Uint8Array(comp);
        if (method === 0) out.push({ name, data });
        else if (method === 8) {
          out.push({ name, data: new Uint8Array(inflateRawSync(Buffer.from(comp))) });
        }
      } catch { /* skip unreadable member; caller records truncation via counts */ }
    }
    off = dataStart + compSize;
  }
  return out;
}

export function sampleText(bytes: Uint8Array, maxChars = DEFAULT_SAMPLE_CHARS): string {
  const head = bytes.subarray(0, Math.min(bytes.length, maxChars * 4));
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: false }).decode(head); }
  catch { text = ''; }
  const printable = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  return printable.split(/\\s+/).join(' ').slice(0, maxChars);
}

export type MurakumoChatFn = (prompt: string, system: string) => Promise<string>;

export async function analyzeWithMurakumo(input: { members: ExpandedMember[]; chat: MurakumoChatFn; maxMembers?: number; sampleChars?: number }): Promise<MurakumoAnalysis[]> {
  // Owner directive 2026-12-20: keep actor hints exactly as found, including
  // email-like handles and real addresses, so ontology linking can use them.
  // Only whitespace/control cleanup and length/count caps are applied below.
  const system = 'You analyze leak dataset samples for breach monitoring. Reply with ONLY JSON: {"kind":"stealer-log|combo-list|credential-dump|database|document|other","summary":"one short sentence","actorHints":["..."],"domains":["example.com"],"hasEmails":true,"hasPasswords":false,"severity":"critical|high|medium|low|unknown"}. Actor hints are group, persona, handle, or address strings exactly as mentioned in the sample. Domains are registrable domains mentioned. Do not invent facts not present in the sample.';
  const out: MurakumoAnalysis[] = [];
  const limit = input.maxMembers ?? 12;
  for (const m of input.members.slice(0, limit)) {
    const sample = sampleText(m.bytes, input.sampleChars ?? DEFAULT_SAMPLE_CHARS);
    if (!sample.trim()) continue;
    const prompt = `Sample path: ${m.path}\nsha256: ${m.sha256}\n---SAMPLE---\n${sample}\n---END---`;
    const promptSha256 = sha256hex(new TextEncoder().encode(prompt));
    let parsed: Record<string, unknown> | null = null;
    try {
      const reply = await input.chat(prompt, system);
      const start = reply.indexOf('{');
      const end = reply.lastIndexOf('}');
      if (start >= 0 && end > start) parsed = JSON.parse(reply.slice(start, end + 1)) as Record<string, unknown>;
    } catch { parsed = null; }
    if (!parsed) {
      out.push({ path: m.path, kind: 'other', summary: 'murakumo-analysis-unavailable', actorHints: [], domains: [], hasEmails: /[^@\\s]+@[^@\\s]+/.test(sample), hasPasswords: /pass(word)?\\s*[:=]/i.test(sample), severity: 'unknown', promptSha256, model: 'qwen4-35b-a3b' });
      continue;
    }
    const sevRaw = String(parsed.severity ?? 'unknown').toLowerCase();
    const severity = (['critical', 'high', 'medium', 'low'].includes(sevRaw) ? sevRaw : 'unknown') as MurakumoAnalysis['severity'];
    out.push({
      path: m.path,
      kind: String(parsed.kind ?? 'other').slice(0, 40),
      summary: String(parsed.summary ?? '').slice(0, 300),
      actorHints: Array.isArray(parsed.actorHints)
        ? parsed.actorHints.map((s) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').split(/\s+/).join(' ').trim().slice(0, 200)).filter((s) => s.length > 0).slice(0, 8)
        : [],
      domains: Array.isArray(parsed.domains) ? parsed.domains.map(String).map((d) => d.toLowerCase()).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)).slice(0, 16) : [],
      hasEmails: Boolean(parsed.hasEmails),
      hasPasswords: Boolean(parsed.hasPasswords),
      severity,
      promptSha256,
      model: 'qwen4-35b-a3b',
    });
  }
  return out;
}

export async function decryptManifestCar(input: { carBytes: Uint8Array; recipientPrivate?: Uint8Array; key?: Uint8Array; maxBlocks?: number }): Promise<Map<string, Uint8Array>> {
  const { parseCar } = await import('./car.mts');
  const car = parseCar(input.carBytes, { maxBlocks: input.maxBlocks ?? 200_000 }) as unknown as { roots: string[]; blocks: Array<{ cid: string; bytes: Uint8Array }> } || {};
  const blocks = new Map<string, Uint8Array>((car.blocks ?? []).map((b) => [b.cid, b.bytes]));
  const root = car.roots?.[0];
  if (!root) throw new Error('pipeline-car-no-root');
  const manifestBytes = blocks.get(root);
  if (!manifestBytes) throw new Error('pipeline-car-missing-root-block');
  return readTorrentFromFleetBlocks({ manifestBytes, blocks, recipientPrivateKeyBytes32: input.recipientPrivate, keyBytes32: input.key });
}

export function murakumoAnalysesToFacts(analyses: MurakumoAnalysis[]): Array<Record<string, unknown>> {
  return analyses.map((a, i) => ({
    id: `analysis-${i}-${a.path}`,
    connectorId: 'leak.analysis',
    analysisId: `analysis:${a.promptSha256.slice(0, 16)}:${i}`,
    path: a.path,
    kind: a.kind,
    summary: a.summary,
    actorHints: a.actorHints.join(','),
    domains: a.domains.join(','),
    hasEmails: a.hasEmails,
    hasPasswords: a.hasPasswords,
    severity: a.severity,
    model: a.model,
    promptSha256: a.promptSha256,
  }));
}
