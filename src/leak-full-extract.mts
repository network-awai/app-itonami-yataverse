// Full-byte streaming email extraction for coverage verification (AWAI-4533 Track B).
//
// The epoch5 email index was built from bounded samples: per member, the
// first 24,000 decoded bytes of the first 1MiB, capped at 500 emails
// (scripts/leak-resume-run.mts). This module extracts from 100% of member
// bytes instead: a chunk-boundary-safe scanner over the shared EMAIL_RE,
// plus a streaming tar member scanner with the same header semantics as
// src/leak-resume.mts streamTarGzMembers (so member paths join with the
// published index), without ever holding a whole member in memory.
//
// Deterministic and LLM-free. Emitted emails are normalized exactly as
// extractEmails does (trim/lowercase via normalizeEmail, >320 chars dropped).
import { EMAIL_RE, normalizeEmail } from './leak-email-lookup.mts';

/** Chars retained unscanned at the tail so matches crossing chunk boundaries complete. */
export const EXTRACTOR_RETAIN_CHARS = 1024;

export interface FullMemberExtractorOpts {
  /** Called once per unique normalized email in the member (or per match when dedupe is false). */
  onEmail: (email: string) => void;
  /** Called when a password keyword appears in the decoded member text. */
  onPasswordKeyword?: () => void;
  /**
   * In-memory per-member dedupe (default true). Pass false for members that
   * may hold tens of millions of unique emails: the seen set would OOM the
   * heap, so callers dedupe externally (spill + sort -u) instead.
   */
  dedupe?: boolean;
}

const PASSWORD_KEYWORDS = ['password', 'passwd', 'pwd', 'passwort', 'motdepasse'];
const KEYWORD_CARRY_CHARS = 16;

/**
 * Streaming per-member extractor. Feed arbitrary byte chunks; finish()
 * flushes the retained tail and returns the unique email count.
 */
export class FullMemberEmailExtractor {
  private readonly opts: FullMemberExtractorOpts;
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });
  private text = '';
  private readonly seen = new Set<string>();
  private keywordCarry = '';
  private keywordHit = false;
  private finished = false;
  private emitted = 0;

  constructor(opts: FullMemberExtractorOpts) { this.opts = opts; }

  get emailCount(): number {
    return this.emitted;
  }

  get hasPasswordKeyword(): boolean {
    return this.keywordHit;
  }

  push(chunk: Uint8Array): void {
    if (this.finished) throw new Error('leak-full-extract-push-after-finish');
    const decoded = this.decoder.decode(chunk, { stream: true });
    this.scanKeywords(decoded);
    this.text += decoded;
    this.drain(false);
  }

  finish(): number {
    if (!this.finished) {
      this.finished = true;
      const tail = this.decoder.decode();
      this.scanKeywords(tail);
      this.text += tail;
      this.drain(true);
    }
    return this.emitted;
  }

  private scanKeywords(decoded: string): void {
    if (this.keywordHit || !this.opts.onPasswordKeyword) return;
    const haystack = this.keywordCarry + decoded.toLowerCase();
    for (const kw of PASSWORD_KEYWORDS) {
      if (haystack.includes(kw)) {
        this.keywordHit = true;
        this.opts.onPasswordKeyword();
        break;
      }
    }
    this.keywordCarry = haystack.slice(-KEYWORD_CARRY_CHARS);
  }

  private drain(final: boolean): void {
    const safeEnd = final ? this.text.length : Math.max(0, this.text.length - EXTRACTOR_RETAIN_CHARS);
    if (safeEnd <= 0) {
      if (final) this.text = '';
      return;
    }
    EMAIL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    let consumed = 0;
    while ((m = EMAIL_RE.exec(this.text)) !== null) {
      const end = m.index + m[0].length;
      if (end > safeEnd) break;
      consumed = end;
      const email = normalizeEmail(m[0]);
      if (email.length > 320) continue;
      if (this.opts.dedupe === false) {
        this.emitted++;
        this.opts.onEmail(email);
      } else if (!this.seen.has(email)) {
        this.seen.add(email);
        this.emitted++;
        this.opts.onEmail(email);
      }
    }
    // Keep memory bounded on long no-match stretches: any match of length
    // <= 320 ending at or before safeEnd was already consumed above, so
    // text before safeEnd - 320 cannot start a still-relevant match.
    const floor = final ? this.text.length : Math.max(consumed, safeEnd - 320, 0);
    this.text = this.text.slice(floor);
  }
}

// ── Streaming tar scanner (same header semantics as leak-resume) ───────────

export interface TarScannerCallbacks {
  onMemberStart: (memberPath: string, sizeBytes: number) => void;
  onMemberData: (chunk: Uint8Array) => void;
  onMemberEnd: () => void;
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
 * Push-based tar scanner over decompressed bytes. Non-file entries are
 * skipped (their data consumed silently), mirroring streamTarGzMembers.
 */
export class TarStreamScanner {
  private readonly cb: TarScannerCallbacks;
  private buf: Buffer = Buffer.alloc(0);
  private current: { name: string; size: number; consumed: number; pad: number; isFile: boolean } | null = null;

  constructor(cb: TarScannerCallbacks) { this.cb = cb; }

  push(chunk: Uint8Array): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, Buffer.from(chunk)]) : Buffer.from(chunk);
    this.drain();
  }

  /** Throws when the stream ends mid-header or mid-member. */
  finish(): void {
    if (this.current) throw new Error(`leak-full-extract-tar-truncated-member: ${this.current.name}`);
    const rest = this.buf.map((b) => b);
    if (rest.some((b) => b !== 0)) throw new Error('leak-full-extract-tar-truncated-header');
    this.buf = Buffer.alloc(0);
  }

  private drain(): void {
    for (;;) {
      if (!this.current) {
        if (this.buf.length < 512) return;
        const header = this.buf.subarray(0, 512);
        const parsed = parseTarHeader(Buffer.from(header));
        this.buf = this.buf.subarray(512);
        if (parsed.isZero) continue;
        if (parsed.size < 0 || !parsed.name) throw new Error('leak-full-extract-tar-malformed-header');
        const pad = (512 - (parsed.size % 512)) % 512;
        this.current = { name: parsed.name, size: parsed.size, consumed: 0, pad, isFile: parsed.isFile };
        if (parsed.isFile) this.cb.onMemberStart(parsed.name, parsed.size);
        if (parsed.size === 0) {
          if (parsed.isFile) this.cb.onMemberEnd();
          this.current = null;
        }
        continue;
      }
      const remaining = this.current.size - this.current.consumed;
      if (remaining > 0) {
        if (this.buf.length === 0) return;
        const take = Math.min(remaining, this.buf.length);
        if (this.current.isFile) this.cb.onMemberData(this.buf.subarray(0, take));
        this.current.consumed += take;
        this.buf = this.buf.subarray(take);
        if (this.current.consumed < this.current.size) return;
        continue;
      }
      if (this.current.pad > 0) {
        if (this.buf.length < this.current.pad) return;
        this.buf = this.buf.subarray(this.current.pad);
        this.current.pad = 0;
      }
      const wasFile = this.current.isFile;
      this.current = null;
      if (wasFile) this.cb.onMemberEnd();
    }
  }
}

/** Diff key joining a full-extraction entry to a published-index entry. */
export function diffKey(emailHash16: string, archiveId: string, memberPath: string): string {
  return `${emailHash16}|${archiveId}|${memberPath}`;
}
