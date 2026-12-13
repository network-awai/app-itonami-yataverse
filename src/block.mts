// Which blocks the bytes plane accepts for writing, shared by the client and the Worker.
// CIDv1 / sha2-256 with codec raw (0x55) or dag-cbor (0x71), the core subset of the Awai
// File Format, plus dag-pb (0x70) when the block is a plain UnixFS file or directory
// (dag-pb.mts), so a published site keeps the CID an IPFS node gives it.
// A dag-cbor block must be canonical DAG-CBOR; a dag-pb block must be canonical UnixFS.
import { parseCid, verifyBlock, CODEC_RAW, CODEC_DAG_CBOR, CODEC_DAG_PB, SHA2_256 } from './cid.mts';
import { type ArrayVisitor, validateDagCbor, decodeDagCborWithLinks, DagCborError } from './dag-cbor.mts';
import { validateUnixfs } from './dag-pb.mts';

export const WRITABLE_CODECS = Object.freeze({ raw: CODEC_RAW, 'dag-cbor': CODEC_DAG_CBOR, 'dag-pb': CODEC_DAG_PB });

/** -> null when (cid, bytes) may be written, else an error code. Does not check size. */
export function checkWritableBlock(cid, bytes) {
  const p = parseCid(cid);
  if (!p || p.version !== 1 || p.hashCode !== SHA2_256) return 'put-requires-cidv1-sha2-256';
  if (p.codec !== CODEC_RAW && p.codec !== CODEC_DAG_CBOR && p.codec !== CODEC_DAG_PB) return 'put-codec-not-accepted';
  if (!verifyBlock(cid, bytes)) return 'bytes-do-not-hash-to-cid';
  if (p.codec === CODEC_DAG_CBOR) {
    const bad = validateDagCbor(bytes);
    if (bad) return `not-canonical-dag-cbor:${bad}`;
  }
  if (p.codec === CODEC_DAG_PB) {
    const bad = validateUnixfs(bytes);
    if (bad) return `not-accepted-unixfs:${bad}`;
  }
  return null;
}

/**
 * Single-pass verification of a writable block: validates CIDv1/sha2-256, codec, digest, and
 * canonical block syntax in one pass. For dag-cbor blocks, returns the decoded value and all
 * tag-42 binary CID links so callers avoid redundant SHA-256 hashing and re-decoding.
 */
export function verifyWritableBlock(cid, bytes, visitor?: ArrayVisitor) {
  const p = parseCid(cid);
  if (!p || p.version !== 1 || p.hashCode !== SHA2_256) return { error: 'put-requires-cidv1-sha2-256' };
  if (p.codec !== CODEC_RAW && p.codec !== CODEC_DAG_CBOR && p.codec !== CODEC_DAG_PB) return { error: 'put-codec-not-accepted' };
  if (!verifyBlock(cid, bytes)) return { error: 'bytes-do-not-hash-to-cid' };
  if (p.codec === CODEC_DAG_CBOR) {
    try {
      const { value, links } = decodeDagCborWithLinks(bytes, { visitor });
      return { error: null, codec: p.codec, value, links };
    } catch (e) {
      if (e instanceof DagCborError) return { error: `not-canonical-dag-cbor:${e.code}` };
      throw e;
    }
  }
  if (p.codec === CODEC_DAG_PB) {
    const bad = validateUnixfs(bytes);
    if (bad) return { error: `not-accepted-unixfs:${bad}` };
    return { error: null, codec: p.codec, value: null, links: null };
  }
  return { error: null, codec: p.codec, value: null, links: [] };
}
