// AWAI-4640: self-hosted Web Worker entry. Runs canonical Ontology SQL off-thread.
import './buffer-entry.mjs';
import { openSnapshotCar, runClientSqlOnSnapshot, runClientSqlOnCarV2Range, assertPublicRangeUrl, CLIENT_SQL_LIMITS } from './client-sql-engine.mjs';
import { projectedColumnsForSql, byteSizeRangeForSql } from './projector.mjs';
type Mounted = ReturnType<typeof openSnapshotCar>;
let mounted: Mounted | null = null;
let snapshotCacheHits = 0;
function post(msg: unknown): void { (self as unknown as { postMessage: (m: unknown) => void }).postMessage(msg); }
type WorkerMsg = { type?: string; carBytes?: Uint8Array; basisCid?: string; seq?: number; sql?: string; sourceKind?: string; rangeUrl?: string; rangeSize?: number };
(self as unknown as { addEventListener: (t: string, f: (e: MessageEvent<WorkerMsg>) => void) => void }).addEventListener('message', async (event: MessageEvent<WorkerMsg>) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'mount-snapshot') {
    try {
      const opened = openSnapshotCar(data.carBytes as Uint8Array, data.basisCid);
      if (mounted && mounted.basisCid === opened.basisCid) snapshotCacheHits += 1;
      mounted = opened;
      post({ type: 'mounted', basisCid: opened.basisCid, bytesFetched: opened.bytesFetched, cacheHits: snapshotCacheHits, serverSqlCalls: 0 });
    } catch (e) { post({ type: 'error', code: 'mount-failed', detail: String((e as Error)?.message || e), serverSqlCalls: 0 }); }
    return;
  }
  if (data.type === 'query') {
    const seq = typeof data.seq === 'number' ? data.seq : 0;
    const sql = typeof data.sql === 'string' ? data.sql : '';
    const startedAt = performance.now();
    try {
      if (data.sourceKind === 'carv2-range-url' && typeof data.rangeUrl === 'string') {
        const url = assertPublicRangeUrl(data.rangeUrl);
        const res = await runClientSqlOnCarV2Range({ kind: 'carv2-range', url: url.toString(), size: data.rangeSize ?? 0 }, sql, { columns: projectedColumnsForSql(sql), byteSizeRange: byteSizeRangeForSql(sql), startedAt });
        post({ type: 'result', seq, basisCid: res.basisCid, columns: res.columns, rows: res.rows, rowCount: res.rowCount, scannedRows: res.scannedRows, telemetry: res.telemetry });
        return;
      }
      if (!mounted) { post({ type: 'error', seq, code: 'not-mounted', detail: 'snapshot not mounted', serverSqlCalls: 0 }); return; }
      const res = runClientSqlOnSnapshot(mounted, sql, { startedAt });
      post({ type: 'result', seq, basisCid: res.basisCid, columns: res.columns, rows: res.rows, rowCount: res.rowCount, scannedRows: res.scannedRows, telemetry: { ...res.telemetry, cacheHits: snapshotCacheHits } });
    } catch (e) {
      const err = e as { code?: string; detail?: string; message?: string };
      post({ type: 'error', seq, code: err.code || 'sql-error', detail: String(err.detail || err.message || e), serverSqlCalls: 0 });
    }
    return;
  }
  if (data.type === 'ping') post({ type: 'pong', limits: CLIENT_SQL_LIMITS, serverSqlCalls: 0 });
});
