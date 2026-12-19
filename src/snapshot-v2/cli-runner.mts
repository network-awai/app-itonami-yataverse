// Complete Node.js CLI Command Module for `yataverse.ontology.snapshot/v2`.
//
// Directly runnable via:
//   node src/snapshot-v2/cli-runner.mts <build|verify|inspect|sql|query|migrate-v1> ...
// And cleanly exportable (`runSnapshotV2Cli`, `detectSnapshotCarVersion`) for
// `src/cli.mts` integration post-PR #395 (zero merge conflicts).
//
// Deliberately isolated as a Node-only entrypoint (like `fs-persistence.mts`,
// `native-subprocess.mts`, and `zstd-node-codec.mts`).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyOntologySnapshot } from '../ontology.mts';
import { executeSql, explainSql } from '../ontology-sql.mts';
import { CarV2Reader, MemoryRangeReader } from './carv2.mts';
import {
  CidLink,
  ExactF64,
  MH_BLAKE3,
  MH_SHA2_256,
  SnapshotV2Error,
  decodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  hexToBytes,
} from './codec.mts';
import { detectSnapshotContainerFormat, isCarV2Bytes } from './foundry-object-set-adapter.mts';
import {
  SNAPSHOT_V2_SCHEMA,
  openSnapshotV2,
  validateSnapshotV2Manifest,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
  type SnapshotV2Manifest,
} from './layouts.mts';
import { projectOacToSnapshotV2, type LossDeclaration } from './oac-projection.mts';
import { openPrivateSnapshotV2, sealPrivateSnapshotV2 } from './private-pages.mts';
import {
  executeSnapshotV2Query,
  type CostPolicyWeights,
  type SnapshotV2Query,
} from './sql-pushdown-planner.mts';
import {
  openSnapshotV2SqlTables,
  type StandardColumnName,
} from './sql-table-adapter.mts';
import { createNodeZstdCodec } from './zstd-node-codec.mts';

export interface SnapshotV2CliIo {
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

export interface SnapshotV2CliResult {
  readonly exitCode: number;
  readonly data: unknown;
}

export type DetectedSnapshotVersion =
  | { readonly version: 'v2'; readonly container: 'carv2'; readonly manifestCid: string; readonly manifest: SnapshotV2Manifest; readonly encrypted: boolean }
  | { readonly version: 'v1'; readonly container: 'carv1'; readonly rootCid: string };

const CLI_USAGE = `yataverse snapshot-v2 — CLI for yataverse.ontology.snapshot/v2 (CARv2 0x0401)

  node src/snapshot-v2/cli-runner.mts build <input.json> [-o <out.car>]
      [--oac <schema.kotoba>] [--multihash sha256|blake3|mixed] [--zstd]
      [--encrypt-key <64-hex>] [--column-page-size N] [--csr-page-size N]

  node src/snapshot-v2/cli-runner.mts verify <snapshot.car>
      [--basis <cid>] [--allow-blake3] [--decrypt-key <64-hex>]

  node src/snapshot-v2/cli-runner.mts inspect <snapshot.car>
      [--basis <cid>] [--allow-blake3]

  node src/snapshot-v2/cli-runner.mts sql <snapshot.car> --query "<SQL>"
      [--basis <cid>] [--allow-blake3] [--columns a,b] [--byte-size-min N] [--byte-size-max N]
      [--eid-min N] [--eid-max N] [--explain]

  node src/snapshot-v2/cli-runner.mts query <snapshot.car>
      [--point <eid>] [--byte-size-range <lo>:<hi>] [--eid-range <lo>:<hi>]
      [--class <cls>] [--name <name>] [--domain <dom>] [--columns a,b]
      [--traverse <eid> [--rel <rel>] [--hops <n>]] [--order-by <col[:asc|desc]>]
      [--limit <n>] [--cost-policy <json>] [--allow-blake3]

  node src/snapshot-v2/cli-runner.mts migrate-v1 <input.car|objects.json|spec.json>
      [-o <out.car>] [--oac <schema.kotoba>] [--zstd] [--multihash sha256|blake3]
`;

// ── JSON Serialization & Flag Parsing Helpers ────────────────────────────────

function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof CidLink) return value.cid;
  if (value instanceof ExactF64) return value.toNumber();
  if (value instanceof Uint8Array) return `bytes(${value.length})`;
  return value;
}

function toJsonText(value: unknown): string {
  return JSON.stringify(value, jsonReplacer, 2);
}

interface ParsedArgs {
  readonly positionals: string[];
  readonly flags: Map<string, string | boolean>;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  const booleanFlags = new Set(['--zstd', '--allow-blake3', '--explain', '--help', '-h']);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-o' || arg === '--out') {
      flags.set('--out', argv[++i] ?? '');
    } else if (booleanFlags.has(arg)) {
      flags.set(arg, true);
    } else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags.set(arg.slice(0, eq), arg.slice(eq + 1));
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags.set(arg, next);
          i++;
        } else {
          flags.set(arg, true);
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function flagStr(flags: Map<string, string | boolean>, key: string): string | undefined {
  const v = flags.get(key);
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function parseBigIntArg(raw: string, label: string): bigint {
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new SnapshotV2Error(':cli/invalid-argument', `${label} must be an integer, got "${raw}"`);
  }
  return BigInt(raw.trim());
}

function parseRangeArg(raw: string, label: string): { lo: bigint; hi: bigint } {
  const parts = raw.split(':');
  if (parts.length !== 2) {
    throw new SnapshotV2Error(':cli/invalid-argument', `${label} must be "<lo>:<hi>", got "${raw}"`);
  }
  return {
    lo: parseBigIntArg(parts[0], `${label}.lo`),
    hi: parseBigIntArg(parts[1], `${label}.hi`),
  };
}

// ── Automatic v1-vs-v2 Magic / Manifest Detection ────────────────────────────

export function detectSnapshotCarVersion(
  bytes: Uint8Array,
  options: { allowBlake3?: boolean } = {},
): DetectedSnapshotVersion {
  const fmt = detectSnapshotContainerFormat(bytes);
  if (fmt === 'carv2' || isCarV2Bytes(bytes)) {
    // Allow both SHA-256 and BLAKE3 during auto-detection if requested or if CARv2 contains 0x1e bucket
    let car: CarV2Reader;
    try {
      car = new CarV2Reader(bytes, { allowBlake3: options.allowBlake3 ?? true });
    } catch (err) {
      throw err;
    }
    const manifestCid = car.roots[0];
    const manifestRaw = car.getBlock(manifestCid, { verify: true });
    const decoded = decodeCanonicalDagCbor<Record<string, unknown>>(manifestRaw);
    if (decoded?.schema !== SNAPSHOT_V2_SCHEMA) {
      throw new SnapshotV2Error(
        ':snapshot-v2/invalid-manifest',
        `CARv2 root schema "${String(decoded?.schema)}" is not ${SNAPSHOT_V2_SCHEMA}`,
      );
    }
    const manifest = validateSnapshotV2Manifest(decoded);
    return {
      version: 'v2',
      container: 'carv2',
      manifestCid,
      manifest,
      encrypted: manifest.encryption.mode === 'per-page-aead-aes-256-gcm',
    };
  }
  if (fmt === 'carv1') {
    const v1 = verifyOntologySnapshot(bytes);
    return {
      version: 'v1',
      container: 'carv1',
      rootCid: v1.rootCid,
    };
  }
  throw new SnapshotV2Error(':car/unsupported-container-format', 'unrecognized CAR header (neither CARv1 nor CARv2)');
}

// ── Input Normalization (Entities/Edges, Legacy objects.json, spec.json, v1 CAR) ─

function normalizeEntityInput(raw: Record<string, unknown>, fallbackEid: bigint, defaultSrcCid: CidLink): EntityRecord {
  const eid =
    raw.eid !== undefined
      ? parseBigIntArg(String(raw.eid), 'entity.eid')
      : fallbackEid;
  const entityClass = String(raw.entityClass ?? raw.class ?? ':kotoba/Entity');
  const name = String(raw.name ?? raw.id ?? raw.label ?? `entity-${eid.toString()}`);
  const domain = String(raw.domain ?? 'default');
  const relPath = String(raw.relPath ?? raw.rel_path ?? `${domain}/${name}`);
  const byteSize =
    raw.byteSize !== undefined
      ? parseBigIntArg(String(raw.byteSize), 'entity.byteSize')
      : raw.byte_size !== undefined
        ? parseBigIntArg(String(raw.byte_size), 'entity.byte_size')
        : BigInt(encodeUtf8(JSON.stringify(raw)).length);
  const lineCount = BigInt(raw.lineCount !== undefined ? String(raw.lineCount) : raw.line_count !== undefined ? String(raw.line_count) : '1');
  const symbolCount = BigInt(raw.symbolCount !== undefined ? String(raw.symbolCount) : raw.symbol_count !== undefined ? String(raw.symbol_count) : '1');
  const exportCount = BigInt(raw.exportCount !== undefined ? String(raw.exportCount) : raw.export_count !== undefined ? String(raw.export_count) : '0');
  const commentRatioNum = Number(raw.commentRatio ?? raw.comment_ratio ?? 0);
  const commentRatio = ExactF64.fromNumber(Number.isFinite(commentRatioNum) ? commentRatioNum : 0);
  const isPureForm = Boolean(raw.isPureForm ?? raw.is_pure_form ?? true);
  const hasExports = Boolean(raw.hasExports ?? raw.has_exports ?? exportCount > 0n);
  const sourceCid =
    typeof raw.sourceCid === 'string'
      ? new CidLink(raw.sourceCid, ':cid/source-form')
      : typeof raw.source_cid === 'string'
        ? new CidLink(raw.source_cid, ':cid/source-form')
        : defaultSrcCid;
  const txEpoch = BigInt(raw.txEpoch !== undefined ? String(raw.txEpoch) : raw.tx_epoch !== undefined ? String(raw.tx_epoch) : '1');

  return {
    eid,
    entityClass,
    name,
    domain,
    relPath,
    byteSize,
    lineCount,
    symbolCount,
    exportCount,
    commentRatio,
    isPureForm,
    hasExports,
    sourceCid,
    txEpoch,
  };
}

function normalizeJsonDataset(
  parsed: Record<string, unknown>,
): { entities: EntityRecord[]; edges: EdgeRecord[]; sourceFormat: string } {
  const defaultSrcCid = new CidLink(
    encodeRawBlock(encodeUtf8(JSON.stringify(parsed))).cid,
    ':cid/source-form',
  );

  // Case 1: Native snapshot/v2 JSON ({ entities: [...], edges?: [...] })
  if (Array.isArray(parsed.entities)) {
    const entities = parsed.entities.map((item, idx) =>
      normalizeEntityInput(item as Record<string, unknown>, BigInt(idx + 1), defaultSrcCid),
    );
    const edges: EdgeRecord[] = Array.isArray(parsed.edges)
      ? parsed.edges.map((e) => {
          const rec = e as Record<string, unknown>;
          return {
            srcEid: parseBigIntArg(String(rec.srcEid ?? rec.src_eid), 'edge.srcEid'),
            relKind: String(rec.relKind ?? rec.rel_kind ?? ':kotoba/requires'),
            dstEid: parseBigIntArg(String(rec.dstEid ?? rec.dst_eid), 'edge.dstEid'),
          };
        })
      : [];
    return { entities, edges, sourceFormat: 'snapshot-v2-json' };
  }

  // Case 2: Legacy objects.json ({ ontology, seq, objects: { Type: [...] } })
  if (parsed.objects && typeof parsed.objects === 'object' && !Array.isArray(parsed.objects)) {
    const entities: EntityRecord[] = [];
    const ontologyName = String(parsed.ontology ?? 'legacy');
    let nextEid = 1n;
    const objectsMap = parsed.objects as Record<string, Record<string, unknown>[]>;
    for (const typeName of Object.keys(objectsMap).sort()) {
      const rows = objectsMap[typeName] ?? [];
      for (const row of rows) {
        const serialized = JSON.stringify(row);
        const srcBlock = encodeRawBlock(encodeUtf8(serialized));
        entities.push(
          normalizeEntityInput(
            {
              ...row,
              entityClass: `:${ontologyName}/${typeName}`,
              domain: ontologyName,
              relPath: `${ontologyName}/${typeName}/${String(nextEid)}`,
              byteSize: encodeUtf8(serialized).length,
              sourceCid: srcBlock.cid,
            },
            nextEid++,
            defaultSrcCid,
          ),
        );
      }
    }
    return { entities, edges: [], sourceFormat: 'legacy-objects-json' };
  }

  // Case 3: Ontology spec.json ({ id, objectTypes, facts, joinMappings })
  if (Array.isArray(parsed.facts)) {
    const domain = String(parsed.id ?? 'spec');
    const connectorToType = new Map<string, string>();
    if (Array.isArray(parsed.connectors)) {
      for (const c of parsed.connectors as Record<string, unknown>[]) {
        if (typeof c.id === 'string' && typeof c.objectType === 'string') {
          connectorToType.set(c.id, c.objectType);
        }
      }
    }
    const entities: EntityRecord[] = [];
    let nextEid = 1n;
    for (const fact of parsed.facts as Record<string, unknown>[]) {
      const objType =
        (typeof fact.connectorId === 'string' ? connectorToType.get(fact.connectorId) : undefined) ??
        String(fact.objectType ?? 'Fact');
      const serialized = JSON.stringify(fact);
      const srcBlock = encodeRawBlock(encodeUtf8(serialized));
      entities.push(
        normalizeEntityInput(
          {
            eid: nextEid++,
            entityClass: `:${domain}/${objType}`,
            name: String(fact.name ?? fact.situation ?? fact.id ?? `fact-${nextEid}`),
            domain,
            relPath: `${domain}/${objType}/${String(fact.id ?? nextEid)}`,
            byteSize: encodeUtf8(serialized).length,
            sourceCid: srcBlock.cid,
          },
          nextEid,
          defaultSrcCid,
        ),
      );
    }
    return { entities, edges: [], sourceFormat: 'ontology-spec-json' };
  }

  throw new SnapshotV2Error(
    ':cli/unsupported-input',
    'input JSON must contain `entities` array, `objects` map, or `facts` array',
  );
}

// ── Subcommand Implementations ───────────────────────────────────────────────

async function cmdBuild(positionals: string[], flags: Map<string, string | boolean>): Promise<unknown> {
  const inputPath = positionals[0];
  if (!inputPath) {
    throw new SnapshotV2Error(':cli/missing-argument', 'build requires <input.json>');
  }
  const rawText = readFileSync(inputPath, 'utf8');
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const { entities, edges, sourceFormat } = normalizeJsonDataset(parsed);

  const oacPath = flagStr(flags, '--oac');
  let oacSchemaCid: CidLink;
  let lossDeclarations: LossDeclaration[] = [];
  if (oacPath) {
    const oacSrc = readFileSync(oacPath, 'utf8');
    const projected = projectOacToSnapshotV2(oacSrc);
    oacSchemaCid = new CidLink(projected.module.ontologyCid, ':cid/ontology');
    lossDeclarations = projected.lossDeclarations;
  } else {
    const fallbackSchema = encodeDagCborBlock({
      schema: 'kotoba/oac/v1',
      sourceFormat,
      entityCount: BigInt(entities.length),
    });
    oacSchemaCid = new CidLink(fallbackSchema.cid, ':cid/ontology');
  }

  const mhFlag = (flagStr(flags, '--multihash') ?? 'sha256').toLowerCase();
  const multihash =
    mhFlag === 'blake3' || mhFlag === 'mixed'
      ? { allowBlake3: true }
      : { allowedMultihashes: [MH_SHA2_256] };

  const useZstd = flags.get('--zstd') === true || flagStr(flags, '--compress') === 'zstd';
  const zstdCodec = useZstd ? createNodeZstdCodec({ level: 3, checksum: true }) : null;
  const buildCompressionOpts = zstdCodec
    ? { compress: zstdCodec.compress, ...(mhFlag === 'blake3' ? { mhCode: MH_BLAKE3 } : {}) }
    : undefined;

  const encryptKeyHex = flagStr(flags, '--encrypt-key');
  const colPageSize = flagStr(flags, '--column-page-size');
  const csrPageSize = flagStr(flags, '--csr-page-size');
  const profile = {
    includeColumnDag: true,
    includePagedCsr: edges.length > 0,
    ...(colPageSize ? { columnPageSize: Number(colPageSize) } : {}),
    ...(csrPageSize ? { csrPageSize: Number(csrPageSize) } : {}),
  };

  let outBytes: Uint8Array;
  let manifestCid: string;
  let blockCount: number;
  let encryptionMode: string;
  let compressionMode: string;

  if (encryptKeyHex) {
    const keyBytes = hexToBytes(encryptKeyHex);
    const sealed = await sealPrivateSnapshotV2({
      oacSchemaCid,
      entities,
      edges,
      lossDeclarations,
      profile,
      keyBytes32: keyBytes,
      snapshotEpoch: 1n,
    });
    outBytes = sealed.carv2.archiveBytes;
    manifestCid = sealed.manifestCid;
    blockCount = sealed.encryptedPagesCount;
    encryptionMode = sealed.manifest.encryption.mode;
    compressionMode = 'none';
  } else {
    const written = writeSnapshotV2({
      oacSchemaCid,
      entities,
      edges,
      lossDeclarations,
      profile,
      ...(buildCompressionOpts ? { compression: buildCompressionOpts } : {}),
      multihash,
    });
    outBytes = written.carv2.archiveBytes;
    manifestCid = written.manifestCid;
    blockCount = Number(written.manifest.stats.blockCount);
    encryptionMode = written.manifest.encryption.mode;
    compressionMode = written.manifest.compression?.mode ?? 'none';
  }

  const outPath = flagStr(flags, '--out');
  if (outPath) {
    mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    writeFileSync(outPath, outBytes);
  }

  return {
    ok: true,
    command: 'build',
    schema: SNAPSHOT_V2_SCHEMA,
    sourceFormat,
    manifestCid,
    oacSchemaCid: oacSchemaCid.cid,
    entityCount: entities.length,
    edgeCount: edges.length,
    blockCount,
    archiveBytes: outBytes.length,
    multihash: mhFlag,
    compression: compressionMode,
    encryption: encryptionMode,
    ...(outPath ? { outPath } : {}),
  };
}

async function cmdVerify(positionals: string[], flags: Map<string, string | boolean>): Promise<unknown> {
  const carPath = positionals[0];
  if (!carPath) {
    throw new SnapshotV2Error(':cli/missing-argument', 'verify requires <snapshot.car>');
  }
  const bytes = new Uint8Array(readFileSync(carPath));
  const expectedBasis = flagStr(flags, '--basis');
  const allowBlake3 = flags.get('--allow-blake3') === true;
  const decryptKeyHex = flagStr(flags, '--decrypt-key');

  const detected = detectSnapshotCarVersion(bytes, { allowBlake3: allowBlake3 || true });
  if (detected.version === 'v1') {
    const v1 = verifyOntologySnapshot(bytes, { expectedBasisCid: expectedBasis ?? null });
    return {
      ok: true,
      command: 'verify',
      version: 'v1',
      container: 'carv1',
      rootCid: v1.rootCid,
      basisCid: v1.basisCid,
      factCount: v1.facts.length,
      archiveBytes: bytes.length,
    };
  }

  if (expectedBasis && detected.manifestCid !== expectedBasis) {
    throw new SnapshotV2Error(
      ':snapshot-v2/basis-cid-mismatch',
      `expected basisCid ${expectedBasis}, got ${detected.manifestCid}`,
    );
  }

  // Strictly enforce SHA-256 unless --allow-blake3 is passed or archive uses BLAKE3
  const reader = new CarV2Reader(bytes, { allowBlake3 });
  const manifestCid = reader.roots[0];
  const manifest = validateSnapshotV2Manifest(
    decodeCanonicalDagCbor(reader.getBlock(manifestCid, { verify: true })),
  );

  // Verify every single block in the CARv2 archive (CID + multihash digest)
  const payloadFrames = reader.readContiguousRange(
    reader.dataOffset + reader.headerFrameLength,
    reader.dataSize - reader.headerFrameLength,
    { verify: true },
  );
  let verifiedBlocks = 0;
  let verifiedBytes = 0;
  for (const [, blkBytes] of payloadFrames.entries()) {
    verifiedBlocks += 1;
    verifiedBytes += blkBytes.length;
  }

  // If encrypted & decrypt key provided, verify private AEAD decryption + plaintext CID readback
  let decryptedEntityCheck = false;
  if (manifest.encryption.mode === 'per-page-aead-aes-256-gcm' && decryptKeyHex) {
    const keyBytes = hexToBytes(decryptKeyHex);
    const priv = await openPrivateSnapshotV2(bytes, keyBytes);
    await priv.projectColumns();
    decryptedEntityCheck = true;
  }

  return {
    ok: true,
    command: 'verify',
    version: 'v2',
    container: 'carv2',
    schema: manifest.schema,
    adlVersion: manifest.adlVersion,
    manifestCid,
    basisCid: manifestCid,
    verifiedBlocks,
    verifiedBytes,
    archiveBytes: bytes.length,
    encryption: manifest.encryption.mode,
    compression: manifest.compression?.mode ?? 'none',
    decryptedEntityCheck,
  };
}

async function cmdInspect(positionals: string[], flags: Map<string, string | boolean>): Promise<unknown> {
  const carPath = positionals[0];
  if (!carPath) {
    throw new SnapshotV2Error(':cli/missing-argument', 'inspect requires <snapshot.car>');
  }
  const bytes = new Uint8Array(readFileSync(carPath));
  const expectedBasis = flagStr(flags, '--basis');
  const allowBlake3 = flags.get('--allow-blake3') === true;

  const detected = detectSnapshotCarVersion(bytes, { allowBlake3: allowBlake3 || true });
  if (detected.version === 'v1') {
    const v1 = verifyOntologySnapshot(bytes, { expectedBasisCid: expectedBasis ?? null });
    return {
      ok: true,
      command: 'inspect',
      version: 'v1',
      container: 'carv1',
      rootCid: v1.rootCid,
      basisCid: v1.basisCid,
      objectTypes: v1.objectTypes.map((o: { id: string }) => o.id),
      factCount: v1.facts.length,
      archiveBytes: bytes.length,
    };
  }

  if (expectedBasis && detected.manifestCid !== expectedBasis) {
    throw new SnapshotV2Error(
      ':snapshot-v2/basis-cid-mismatch',
      `expected basisCid ${expectedBasis}, got ${detected.manifestCid}`,
    );
  }
  const m = detected.manifest;
  return {
    ok: true,
    command: 'inspect',
    version: 'v2',
    container: 'carv2',
    manifestCid: detected.manifestCid,
    schema: m.schema,
    adlVersion: m.adlVersion,
    oacSchemaVersion: m.oacSchemaVersion,
    oacSchemaCid: m.oacSchemaCid.cid,
    rootMode: m.rootMode,
    views: {
      prollySelective: m.views.prollySelective,
      ...(m.views.columnDag ? { columnDag: m.views.columnDag } : {}),
      ...(m.views.pagedCsr ? { pagedCsr: m.views.pagedCsr } : {}),
    },
    packing: m.packing,
    stats: m.stats,
    encryption: m.encryption,
    ...(m.compression ? { compression: m.compression } : {}),
    lossDeclarations: m.lossDeclarations,
    archiveBytes: bytes.length,
  };
}

async function cmdSql(positionals: string[], flags: Map<string, string | boolean>): Promise<unknown> {
  const carPath = positionals[0];
  const sqlQuery = flagStr(flags, '--query');
  if (!carPath || !sqlQuery) {
    throw new SnapshotV2Error(':cli/missing-argument', 'sql requires <snapshot.car> and --query "<SQL>"');
  }
  const bytes = new Uint8Array(readFileSync(carPath));
  const expectedBasis = flagStr(flags, '--basis');
  const allowBlake3 = flags.get('--allow-blake3') === true;
  const doExplain = flags.get('--explain') === true;

  const detected = detectSnapshotCarVersion(bytes, { allowBlake3: allowBlake3 || true });
  if (detected.version === 'v1') {
    const v1 = verifyOntologySnapshot(bytes, { expectedBasisCid: expectedBasis ?? null });
    const out = doExplain
      ? explainSql(v1, sqlQuery)
      : executeSql(v1, sqlQuery, { basisCid: v1.basisCid });
    return { ok: true, command: 'sql', version: 'v1', ...out };
  }

  if (expectedBasis && detected.manifestCid !== expectedBasis) {
    throw new SnapshotV2Error(
      ':snapshot-v2/basis-cid-mismatch',
      `expected basisCid ${expectedBasis}, got ${detected.manifestCid}`,
    );
  }

  const colsRaw = flagStr(flags, '--columns');
  const columns = colsRaw
    ? (colsRaw.split(',').map((s) => s.trim()).filter(Boolean) as StandardColumnName[])
    : undefined;
  const bsMin = flagStr(flags, '--byte-size-min');
  const bsMax = flagStr(flags, '--byte-size-max');
  const eidMin = flagStr(flags, '--eid-min');
  const eidMax = flagStr(flags, '--eid-max');

  const sqlSnap = await openSnapshotV2SqlTables(bytes, {
    allowBlake3,
    ...(columns ? { columns } : {}),
    ...(bsMin !== undefined && bsMax !== undefined
      ? { byteSizeRange: { lo: parseBigIntArg(bsMin, '--byte-size-min'), hi: parseBigIntArg(bsMax, '--byte-size-max') } }
      : {}),
    ...(eidMin !== undefined && eidMax !== undefined
      ? { eidRange: { lo: parseBigIntArg(eidMin, '--eid-min'), hi: parseBigIntArg(eidMax, '--eid-max') } }
      : {}),
  });

  const out = doExplain
    ? explainSql(sqlSnap, sqlQuery)
    : executeSql(sqlSnap, sqlQuery, { basisCid: sqlSnap.basisCid });

  return {
    ok: true,
    command: 'sql',
    version: 'v2',
    readStats: sqlSnap.readStats(),
    ...out,
  };
}

async function cmdQuery(positionals: string[], flags: Map<string, string | boolean>): Promise<unknown> {
  const carPath = positionals[0];
  if (!carPath) {
    throw new SnapshotV2Error(':cli/missing-argument', 'query requires <snapshot.car>');
  }
  const bytes = new Uint8Array(readFileSync(carPath));
  const allowBlake3 = flags.get('--allow-blake3') === true;
  const reader = openSnapshotV2(new MemoryRangeReader(bytes), { allowBlake3 });

  const pointRaw = flagStr(flags, '--point');
  const bsRangeRaw = flagStr(flags, '--byte-size-range');
  const eidRangeRaw = flagStr(flags, '--eid-range');
  const clsRaw = flagStr(flags, '--class');
  const nameRaw = flagStr(flags, '--name');
  const domainRaw = flagStr(flags, '--domain');
  const colsRaw = flagStr(flags, '--columns');
  const travRaw = flagStr(flags, '--traverse');
  const relRaw = flagStr(flags, '--rel');
  const hopsRaw = flagStr(flags, '--hops');
  const orderByRaw = flagStr(flags, '--order-by');
  const limitRaw = flagStr(flags, '--limit');
  const costPolicyRaw = flagStr(flags, '--cost-policy');

  let orderBy: SnapshotV2Query['orderBy'];
  if (orderByRaw) {
    const [col, dir] = orderByRaw.split(':');
    orderBy = {
      column: col as StandardColumnName,
      direction: dir === 'desc' ? 'desc' : 'asc',
    };
  }

  const query: SnapshotV2Query = {
    ...(pointRaw !== undefined ? { pointEid: parseBigIntArg(pointRaw, '--point') } : {}),
    ...(bsRangeRaw ? { byteSizeRange: parseRangeArg(bsRangeRaw, '--byte-size-range') } : {}),
    ...(eidRangeRaw ? { eidRange: parseRangeArg(eidRangeRaw, '--eid-range') } : {}),
    ...(clsRaw ? { entityClass: clsRaw } : {}),
    ...(nameRaw ? { nameEquals: nameRaw } : {}),
    ...(domainRaw ? { domainEquals: domainRaw } : {}),
    ...(colsRaw
      ? { columns: colsRaw.split(',').map((s) => s.trim()).filter(Boolean) as StandardColumnName[] }
      : {}),
    ...(travRaw !== undefined
      ? {
          traversal: {
            startEid: parseBigIntArg(travRaw, '--traverse'),
            ...(relRaw ? { relKind: relRaw } : {}),
            ...(hopsRaw ? { hops: Number(hopsRaw) } : {}),
          },
        }
      : {}),
    ...(orderBy ? { orderBy } : {}),
    ...(limitRaw ? { limit: Number(limitRaw) } : {}),
  };

  const costPolicy = costPolicyRaw
    ? (JSON.parse(costPolicyRaw) as Partial<CostPolicyWeights>)
    : undefined;

  const result = executeSnapshotV2Query(reader, query, costPolicy);
  return {
    ok: true,
    command: 'query',
    ...result,
  };
}

async function cmdMigrateV1(positionals: string[], flags: Map<string, string | boolean>): Promise<unknown> {
  const inputPath = positionals[0];
  if (!inputPath) {
    throw new SnapshotV2Error(':cli/missing-argument', 'migrate-v1 requires <input.car|objects.json|spec.json>');
  }
  const rawBytes = new Uint8Array(readFileSync(inputPath));
  const fmt = detectSnapshotContainerFormat(rawBytes);

  let entities: EntityRecord[];
  let edges: EdgeRecord[] = [];
  let sourceFormat: string;
  let sourceRootCid: string | null = null;

  if (fmt === 'carv1') {
    const v1 = verifyOntologySnapshot(rawBytes);
    sourceFormat = 'snapshot-v1-car';
    sourceRootCid = v1.rootCid;
    const domain = String(v1.manifest?.id ?? 'v1-migrated');
    entities = [];
    let nextEid = 1n;
    const factIdToEid = new Map<string, bigint>();
    for (const fact of v1.facts as Record<string, unknown>[]) {
      const eid = nextEid++;
      const serialized = JSON.stringify(fact);
      const srcBlock = encodeRawBlock(encodeUtf8(serialized));
      if (typeof fact.id === 'string') factIdToEid.set(fact.id, eid);
      const clsName = String(fact.objectType ?? fact.connectorId ?? 'Fact');
      entities.push({
        eid,
        entityClass: `:${domain}/${clsName}`,
        name: String(fact.name ?? fact.situation ?? fact.id ?? `fact-${eid}`),
        domain,
        relPath: `${domain}/${clsName}/${String(fact.id ?? eid)}`,
        byteSize: BigInt(encodeUtf8(serialized).length),
        lineCount: 1n,
        symbolCount: BigInt(Object.keys(fact).length),
        exportCount: 0n,
        commentRatio: ExactF64.fromNumber(0),
        isPureForm: true,
        hasExports: false,
        sourceCid: new CidLink(srcBlock.cid, ':cid/source-form'),
        txEpoch: 1n,
      });
    }
    // Project join mappings into edges if present
    if (Array.isArray(v1.joinMappings)) {
      const byTypeKey = new Map<string, bigint[]>();
      for (let i = 0; i < v1.facts.length; i++) {
        const f = v1.facts[i] as Record<string, unknown>;
        const t = String(f.objectType ?? '');
        const eid = entities[i].eid;
        for (const [k, v] of Object.entries(f)) {
          if (typeof v === 'string') {
            const mapKey = `${t}\0${k}\0${v}`;
            let list = byTypeKey.get(mapKey);
            if (!list) { list = []; byTypeKey.set(mapKey, list); }
            list.push(eid);
          }
        }
      }
      for (const jm of v1.joinMappings as Array<{ leftType: string; leftKey: string; rightType: string; rightKey: string }>) {
        for (let i = 0; i < v1.facts.length; i++) {
          const f = v1.facts[i] as Record<string, unknown>;
          if (String(f.objectType ?? '') !== jm.leftType) continue;
          const val = f[jm.leftKey];
          if (typeof val !== 'string') continue;
          const targets = byTypeKey.get(`${jm.rightType}\0${jm.rightKey}\0${val}`) ?? [];
          for (const dst of targets) {
            edges.push({ srcEid: entities[i].eid, relKind: ':kotoba/requires', dstEid: dst });
          }
        }
      }
    }
  } else if (fmt === 'carv2') {
    throw new SnapshotV2Error(':cli/already-v2', `${inputPath} is already a CARv2 snapshot/v2 archive`);
  } else {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(rawBytes)) as Record<string, unknown>;
    const normalized = normalizeJsonDataset(parsed);
    entities = normalized.entities;
    edges = normalized.edges;
    sourceFormat = normalized.sourceFormat;
  }

  const oacPath = flagStr(flags, '--oac');
  let oacSchemaCid: CidLink;
  let lossDeclarations: LossDeclaration[] = [];
  if (oacPath) {
    const projected = projectOacToSnapshotV2(readFileSync(oacPath, 'utf8'));
    oacSchemaCid = new CidLink(projected.module.ontologyCid, ':cid/ontology');
    lossDeclarations = projected.lossDeclarations;
  } else {
    const schemaBlk = encodeDagCborBlock({
      schema: 'kotoba/oac/v1',
      migratedFrom: sourceFormat,
      ...(sourceRootCid ? { sourceRootCid } : {}),
    });
    oacSchemaCid = new CidLink(schemaBlk.cid, ':cid/ontology');
  }

  const mhFlag = (flagStr(flags, '--multihash') ?? 'sha256').toLowerCase();
  const multihash =
    mhFlag === 'blake3' || mhFlag === 'mixed'
      ? { allowBlake3: true }
      : { allowedMultihashes: [MH_SHA2_256] };

  const useZstd = flags.get('--zstd') === true || flagStr(flags, '--compress') === 'zstd';
  const zstdCodec = useZstd ? createNodeZstdCodec({ level: 3, checksum: true }) : null;
  const migrateCompressionOpts = zstdCodec
    ? { compress: zstdCodec.compress, ...(mhFlag === 'blake3' ? { mhCode: MH_BLAKE3 } : {}) }
    : undefined;

  const written = writeSnapshotV2({
    oacSchemaCid,
    entities,
    edges,
    lossDeclarations,
    profile: { includeColumnDag: true, includePagedCsr: edges.length > 0 },
    ...(migrateCompressionOpts ? { compression: migrateCompressionOpts } : {}),
    multihash,
  });

  // Self-verify readback before emitting receipt!
  const verifyReader = openSnapshotV2(written.carv2.archiveBytes, {
    allowBlake3: mhFlag === 'blake3' || mhFlag === 'mixed',
  });
  if (verifyReader.manifestCid !== written.manifestCid) {
    throw new SnapshotV2Error(':block/cid-mismatch', 'migrated archive readback manifestCid mismatch');
  }

  const outPath = flagStr(flags, '--out');
  if (outPath) {
    mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    writeFileSync(outPath, written.carv2.archiveBytes);
  }

  return {
    ok: true,
    command: 'migrate-v1',
    sourceFormat,
    ...(sourceRootCid ? { sourceRootCid } : {}),
    manifestCid: written.manifestCid,
    oacSchemaCid: oacSchemaCid.cid,
    entityCount: entities.length,
    edgeCount: edges.length,
    sourceBytes: rawBytes.length,
    v2ArchiveBytes: written.carv2.archiveBytes.length,
    multihash: mhFlag,
    compression: written.manifest.compression?.mode ?? 'none',
    ...(outPath ? { outPath } : {}),
  };
}

// ── Main Exportable CLI Entrypoint ───────────────────────────────────────────

export async function runSnapshotV2Cli(
  argv: readonly string[],
  io: SnapshotV2CliIo = {},
): Promise<SnapshotV2CliResult> {
  const out = io.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const errOut = io.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));

  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    out(CLI_USAGE);
    return { exitCode: 0, data: { usage: CLI_USAGE } };
  }

  const { positionals, flags } = parseArgs(rest);
  if (flags.get('--help') === true || flags.get('-h') === true) {
    out(CLI_USAGE);
    return { exitCode: 0, data: { usage: CLI_USAGE } };
  }

  try {
    let data: unknown;
    switch (cmd) {
      case 'build':
        data = await cmdBuild(positionals, flags);
        break;
      case 'verify':
        data = await cmdVerify(positionals, flags);
        break;
      case 'inspect':
        data = await cmdInspect(positionals, flags);
        break;
      case 'sql':
        data = await cmdSql(positionals, flags);
        break;
      case 'query':
        data = await cmdQuery(positionals, flags);
        break;
      case 'migrate-v1':
        data = await cmdMigrateV1(positionals, flags);
        break;
      default:
        throw new SnapshotV2Error(
          ':cli/unknown-command',
          `unknown snapshot-v2 command "${cmd}" (expected build|verify|inspect|sql|query|migrate-v1)`,
        );
    }
    out(toJsonText(data));
    return { exitCode: 0, data };
  } catch (err) {
    const code = err instanceof SnapshotV2Error ? err.code : ':cli/error';
    const message = err instanceof Error ? err.message : String(err);
    const payload = { ok: false, command: cmd, code, message };
    errOut(toJsonText(payload));
    return { exitCode: 1, data: payload };
  }
}

// Direct CLI execution guard: `node src/snapshot-v2/cli-runner.mts ...`
const isDirectMain =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  existsSync(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectMain) {
  const res = await runSnapshotV2Cli(process.argv.slice(2));
  process.exitCode = res.exitCode;
}
