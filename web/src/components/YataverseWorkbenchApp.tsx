import {
  Component,
  useMemo,
  useState,
  type ErrorInfo,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { WhereClause } from '@osdk/api';
import {
  OsdkProvider,
  useLinks,
  useOsdkAction,
  useOsdkAggregation,
  useOsdkMetadata,
  useOsdkObject,
  useOsdkObjects,
} from '@osdk/react';
import { ActionForm } from '@osdk/react-components/action-form';
import { OsdkThemeProvider } from '@osdk/react-components/experimental/theme';
import { FilterList, type FilterDefinitionUnion } from '@osdk/react-components/filter-list';
import { ObjectTable } from '@osdk/react-components/object-table';
import {
  evaluateConfirmationPolicy,
  YATAVERSE_ACTION_CONFIRMATION_POLICIES,
  type ConfirmationImpactScope,
  type ConfirmationPolicyDecision,
  type ConfirmationReversibility,
} from '../../../ontology/yataverse-plane/confirmation-policy.mts';
import {
  HozenKisei,
  KakuninHoshin,
  KensakuBun,
  KirokuDanmen,
  KirokuShomei,
  kakuninHoshinKiroku,
  koushinHozenKisei,
  torokuKensakuBun,
  torokuKirokuDanmen,
} from '../../../osdk/generated/yataverse-plane/index.js';
import { useYataverseOntologySql } from '../osdk/use-yataverse-ontology-sql.js';
import {
  assertReadOnlySql,
  buildAllowlistedSelectQuery,
  createYataverseOsdkConnection,
  YATAVERSE_ALLOWLISTED_TABLES,
  type YataverseRuntimeMode,
  type YataverseSqlEndpoint,
} from '../osdk/yataverse-ontology-sql.js';
import { useSpaShell } from '../spa/shell-context.js';

export type WorkbenchTab = 'daicho' | 'sql' | 'actions' | 'metadata';

export interface YataverseWorkbenchAppProps {
  readonly baseUrl?: string;
  readonly runtimeMode?: YataverseRuntimeMode;
  readonly initialToken?: string;
  readonly initialTab?: WorkbenchTab;
  readonly fetchImpl?: typeof fetch;
}

class WorkbenchErrorBoundary extends Component<
  { fallbackTitle: string; children: ReactNode },
  { errorMessage: string | null }
> {
  state = { errorMessage: null as string | null };

  static getDerivedStateFromError(error: Error) {
    return { errorMessage: error.message || 'Component error' };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error is displayed fail-closed in the fallback panel.
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="yv-error-box" role="alert">
          <strong>{this.props.fallbackTitle}</strong>
          <p>{this.state.errorMessage}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

function tierBadgeClass(tier: ConfirmationPolicyDecision['tier']): string {
  switch (tier) {
    case '1-click':
      return 'yv-badge yv-badge-ok';
    case 'modal':
      return 'yv-badge yv-badge-warn';
    case 'host-confirm':
      return 'yv-badge yv-badge-host';
    case 'blocked':
      return 'yv-badge yv-badge-danger';
  }
}

const DANMEN_FILTER_DEFINITIONS: FilterDefinitionUnion<typeof KirokuDanmen>[] = [
  {
    type: 'PROPERTY',
    id: 'hokankoStatus',
    key: 'hokankoStatus',
    label: 'Hokanko Status',
    filterComponent: 'LISTOGRAM',
  },
  {
    type: 'PROPERTY',
    id: 'sobaKind',
    key: 'sobaKind',
    label: 'Soba Kind',
    filterComponent: 'LISTOGRAM',
  },
];

const SQL_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly endpoint: YataverseSqlEndpoint;
  readonly table: string;
  readonly columns: readonly string[];
  readonly filterColumn?: string;
  readonly filterValue?: string;
  readonly limit: number;
}> = [
  {
    id: 'seeded-tenders',
    label: 'Seeded Tenders (POST /ontology/sql)',
    endpoint: 'ontologySql',
    table: 'tender',
    columns: ['id', 'status', 'title', 'jurisdiction', 'amount'],
    limit: 25,
  },
  {
    id: 'foundry-danmen',
    label: 'KirokuDanmen (POST /api/v2/sqlQueries/executeOntology)',
    endpoint: 'executeOntology',
    table: 'KirokuDanmen',
    columns: ['danmenId', 'hyodai', 'sobaKind', 'hokankoStatus', 'jijitsuSu'],
    limit: 25,
  },
  {
    id: 'snapshot-v2-entities',
    label: 'Snapshot v2 Entities (POST /ontology/v2/sql)',
    endpoint: 'snapshotV2Sql',
    table: 'entities',
    columns: ['eid', 'class', 'name', 'byte_size', 'source_cid'],
    limit: 25,
  },
];

interface InnerWorkbenchProps {
  readonly baseUrl: string;
  readonly runtimeMode: YataverseRuntimeMode;
  readonly hasToken: boolean;
  readonly activeTab: WorkbenchTab;
  readonly sqlHook: ReturnType<typeof useYataverseOntologySql>;
}

function DaichoPanel({
  hasToken,
  selectedDanmenId,
  onSelectDanmenId,
}: {
  hasToken: boolean;
  selectedDanmenId: string | undefined;
  onSelectDanmenId: (id: string | undefined) => void;
}) {
  const [filterClause, setFilterClause] = useState<WhereClause<typeof KirokuDanmen> | undefined>(undefined);

  const objectsQuery = useOsdkObjects(KirokuDanmen, {
    where: filterClause,
    pageSize: 10,
    enabled: hasToken,
  });

  const activeKey = selectedDanmenId ?? objectsQuery.data?.[0]?.danmenId;
  const selectedObjectQuery = useOsdkObject(KirokuDanmen, activeKey ?? '__unset__', {
    enabled: hasToken && Boolean(activeKey),
  });

  const shomeiLinks = useLinks(selectedObjectQuery.object, 'shomeiIchiran', {
    enabled: hasToken && Boolean(selectedObjectQuery.object),
    pageSize: 10,
  });
  const kensakuLinks = useLinks(selectedObjectQuery.object, 'kensakuIchiran', {
    enabled: hasToken && Boolean(selectedObjectQuery.object),
    pageSize: 10,
  });

  const aggregationQuery = useOsdkAggregation(KirokuDanmen, {
    aggregate: {
      $groupBy: { hokankoStatus: 'exact' },
      $select: { $count: 'unordered', 'jijitsuSu:sum': 'unordered' },
    },
    enabled: hasToken,
  });

  const metadataQuery = useOsdkMetadata(KirokuDanmen);

  if (!hasToken) {
    return (
      <section className="yv-card" aria-labelledby="daicho-auth-heading">
        <h2 id="daicho-auth-heading">Foundry v2 OSDK Token Required for Live Daicho Objects</h2>
        <p className="yv-muted">
          <code>/api/v2/ontologies/*</code> fails closed without an OAuth bearer token. Supply a short-lived token in
          the memory-only bar above to load <code>KirokuDanmen</code> via <code>ObjectTable</code> and{' '}
          <code>FilterList</code>, or switch to the <strong>Ontology SQL Workbench</strong> tab to query public{' '}
          <code>POST /ontology/sql</code> immediately.
        </p>
      </section>
    );
  }

  return (
    <div className="yv-daicho-grid">
      <section className="yv-card yv-kpi-strip" aria-label="KirokuDanmen Aggregation Summary">
        <div className="yv-kpi-header">
          <h2>KirokuDanmen Daicho Summary</h2>
          <span className="yv-pill">
            Loaded: {objectsQuery.data?.length ?? 0}
            {objectsQuery.totalCount ? ` / ${objectsQuery.totalCount}` : ''}
          </span>
        </div>
        {aggregationQuery.error && (
          <div className="yv-error-box" role="alert">
            Aggregation failed: {aggregationQuery.error.message}
          </div>
        )}
        <div className="yv-kpi-cards">
          {(aggregationQuery.data ?? []).map((group) => (
            <div className="yv-kpi-card" key={String(group.$group.hokankoStatus ?? 'unknown')}>
              <span className="yv-kpi-label">{String(group.$group.hokankoStatus ?? 'unspecified')}</span>
              <strong className="yv-kpi-value">{String(group.$count ?? 0)} snapshots</strong>
              <span className="yv-kpi-sub">Facts sum: {String(group.jijitsuSu.sum ?? 0)}</span>
            </div>
          ))}
          {(!aggregationQuery.data || aggregationQuery.data.length === 0) && !aggregationQuery.isLoading && (
            <div className="yv-kpi-card">
              <span className="yv-kpi-label">Total KirokuDanmen</span>
              <strong className="yv-kpi-value">{objectsQuery.data?.length ?? 0}</strong>
              <span className="yv-kpi-sub">Metadata props: {Object.keys(metadataQuery.metadata?.properties ?? {}).length}</span>
            </div>
          )}
        </div>
      </section>

      <aside className="yv-card yv-filter-pane" aria-label="Filter KirokuDanmen">
        <h3>FilterList</h3>
        <WorkbenchErrorBoundary fallbackTitle="FilterList error">
          <FilterList
            objectType={KirokuDanmen}
            filterDefinitions={DANMEN_FILTER_DEFINITIONS}
            onFilterListChanged={(event) => setFilterClause(event.snapshot.filterClause)}
            showResetButton
            showActiveFilterCount
          />
        </WorkbenchErrorBoundary>
      </aside>

      <section className="yv-card yv-table-pane" aria-label="KirokuDanmen ObjectTable">
        <div className="yv-section-head">
          <h3>ObjectTable (KirokuDanmen)</h3>
          {objectsQuery.hasMore && (
            <button
              type="button"
              className="yv-btn yv-btn-secondary"
              onClick={() => void objectsQuery.fetchMore?.()}
            >
              Load more
            </button>
          )}
        </div>
        <WorkbenchErrorBoundary fallbackTitle="ObjectTable error">
          <div className="yv-table-scroll">
            <ObjectTable
              objectType={KirokuDanmen}
              filter={filterClause}
              pageSize={10}
              selectionMode="single"
              focusedRow={activeKey ?? null}
              onFocusedRowChanged={(row) => onSelectDanmenId(row ? row.danmenId : undefined)}
              onRowClick={(row) => onSelectDanmenId(row.danmenId)}
            />
          </div>
        </WorkbenchErrorBoundary>
      </section>

      <section className="yv-card yv-inspector-pane" aria-label="Selected KirokuDanmen Inspector">
        <h3>Inspector &amp; Linked Receipts (<code>useOsdkObject</code> + <code>useLinks</code>)</h3>
        {selectedObjectQuery.isLoading && <p className="yv-muted">Loading selected KirokuDanmen...</p>}
        {selectedObjectQuery.error && (
          <div className="yv-error-box" role="alert">
            {selectedObjectQuery.error.message}
          </div>
        )}
        {selectedObjectQuery.object ? (
          <div className="yv-inspector-body">
            <dl className="yv-kv-list">
              <div>
                <dt>danmenId</dt>
                <dd><code>{selectedObjectQuery.object.danmenId}</code></dd>
              </div>
              <div>
                <dt>hyodai</dt>
                <dd>{selectedObjectQuery.object.hyodai ?? '-'}</dd>
              </div>
              <div>
                <dt>basisCid</dt>
                <dd><code className="yv-wrap-code">{selectedObjectQuery.object.basisCid ?? '-'}</code></dd>
              </div>
              <div>
                <dt>sobaKind / status</dt>
                <dd>{selectedObjectQuery.object.sobaKind ?? '-'} / {selectedObjectQuery.object.hokankoStatus ?? '-'}</dd>
              </div>
              <div>
                <dt>jijitsuSu / quadSu</dt>
                <dd>{selectedObjectQuery.object.jijitsuSu ?? 0} / {selectedObjectQuery.object.quadSu ?? 0}</dd>
              </div>
            </dl>

            <div className="yv-subgrid">
              <div>
                <h4>Linked KirokuShomei ({shomeiLinks.links?.length ?? 0})</h4>
                <ul className="yv-link-list">
                  {(shomeiLinks.links ?? []).map((item) => (
                    <li key={item.shomeiId}>
                      <code>{item.shomeiId}</code> — {item.kenshoKekka ?? 'pending'} (epoch {item.kagiEpoch ?? 0})
                    </li>
                  ))}
                  {(!shomeiLinks.links || shomeiLinks.links.length === 0) && (
                    <li className="yv-muted">No KirokuShomei links on this snapshot.</li>
                  )}
                </ul>
              </div>
              <div>
                <h4>Linked KensakuBun ({kensakuLinks.links?.length ?? 0})</h4>
                <ul className="yv-link-list">
                  {(kensakuLinks.links ?? []).map((item) => (
                    <li key={item.bunId}>
                      <code>{item.bunId}</code> — {item.hyodai ?? item.keiroKind ?? 'SQL'}
                    </li>
                  ))}
                  {(!kensakuLinks.links || kensakuLinks.links.length === 0) && (
                    <li className="yv-muted">No saved KensakuBun links on this snapshot.</li>
                  )}
                </ul>
              </div>
            </div>
          </div>
        ) : (
          <p className="yv-muted">Select a KirokuDanmen row in ObjectTable to inspect receipts and linked SQL queries.</p>
        )}
      </section>
    </div>
  );
}

function SqlWorkbenchPanel({
  hasToken,
  sqlHook,
}: {
  hasToken: boolean;
  sqlHook: ReturnType<typeof useYataverseOntologySql>;
}) {
  const [endpoint, setEndpoint] = useState<YataverseSqlEndpoint>('ontologySql');
  const [table, setTable] = useState<string>('tender');
  const [selectedColumns, setSelectedColumns] = useState<string[]>(['id', 'status', 'title', 'jurisdiction', 'amount']);
  const [filterColumn, setFilterColumn] = useState<string>('');
  const [filterOperator, setFilterOperator] = useState<'=' | '!=' | '>' | '>=' | '<' | '<='>('=');
  const [filterValue, setFilterValue] = useState<string>('');
  const [limit, setLimit] = useState<number>(25);
  const [basisCid, setBasisCid] = useState<string>('');
  const [packCidInput, setPackCidInput] = useState<string>('');
  const [sqlOverride, setSqlOverride] = useState<string>('');
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const saveQueryAction = useOsdkAction(torokuKensakuBun);

  const availableColumns = YATAVERSE_ALLOWLISTED_TABLES[table] ?? [];

  const builtPreview = useMemo(() => {
    try {
      return buildAllowlistedSelectQuery({
        table,
        columns: selectedColumns,
        ...(filterColumn && filterValue ? { filterColumn, filterOperator, filterValue } : {}),
        limit,
      });
    } catch {
      return null;
    }
  }, [table, selectedColumns, filterColumn, filterOperator, filterValue, limit]);

  const effectiveSql = sqlOverride.trim()
    ? sqlOverride.trim()
    : endpoint === 'ontologySql'
      ? (builtPreview?.literalSql ?? '')
      : endpoint === 'snapshotV2Sql'
        ? (builtPreview?.parameterizedV2Sql ?? '')
        : (builtPreview?.parameterizedSql ?? '');

  const handleTableChange = (nextTable: string) => {
    setTable(nextTable);
    setSelectedColumns([...(YATAVERSE_ALLOWLISTED_TABLES[nextTable] ?? [])]);
    setFilterColumn('');
    setFilterValue('');
    setSqlOverride('');
  };

  const applyPreset = (preset: (typeof SQL_PRESETS)[number]) => {
    setEndpoint(preset.endpoint);
    setTable(preset.table);
    setSelectedColumns([...preset.columns]);
    setFilterColumn(preset.filterColumn ?? '');
    setFilterValue(preset.filterValue ?? '');
    setLimit(preset.limit);
    setSqlOverride('');
  };

  const handleRun = async (event: FormEvent) => {
    event.preventDefault();
    setSaveFeedback(null);
    const packCids = packCidInput
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);

    if (sqlOverride.trim()) {
      try {
        assertReadOnlySql(sqlOverride);
      } catch (err) {
        await sqlHook.runQuery({ endpoint, query: sqlOverride });
        return;
      }
      await sqlHook.runQuery({
        endpoint,
        query: sqlOverride.trim(),
        ...(basisCid.trim() ? { basisCid: basisCid.trim() } : {}),
        ...(packCids.length === 1 ? { packCid: packCids[0] } : packCids.length > 1 ? { packCids } : {}),
        rowLimit: limit,
      });
      return;
    }

    await sqlHook.runAllowlistedQuery(
      {
        table,
        columns: selectedColumns,
        ...(filterColumn && filterValue ? { filterColumn, filterOperator, filterValue } : {}),
        limit,
      },
      {
        endpoint,
        ...(basisCid.trim() ? { basisCid: basisCid.trim() } : {}),
        ...(packCids.length === 1 ? { packCid: packCids[0] } : packCids.length > 1 ? { packCids } : {}),
      },
    );
  };

  const handleQuickSaveQuery = async () => {
    setSaveFeedback(null);
    if (!hasToken) {
      setSaveFeedback('In-memory bearer token required to save KensakuBun via OSDK action.');
      return;
    }
    const keiroKind = endpoint;
    try {
      const bunId = `bun-${Date.now()}`;
      await saveQueryAction.applyAction({
        bunId,
        danmenId: basisCid.trim() || 'danmen-default',
        hyodai: `${table} query (${keiroKind})`,
        sqlBun: effectiveSql,
        keiroKind,
        saigoGyoSu: sqlHook.result?.rowCount ?? 0,
        jikkoJikoku: new Date().toISOString(),
      });
      setSaveFeedback(`Saved KensakuBun ${bunId} via useOsdkAction(torokuKensakuBun).`);
    } catch (err) {
      setSaveFeedback(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="yv-sql-layout">
      <section className="yv-card" aria-labelledby="sql-workbench-heading">
        <div className="yv-section-head">
          <h2 id="sql-workbench-heading">Yataverse Ontology SQL Workbench</h2>
          <div className="yv-preset-row">
            {SQL_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="yv-btn yv-btn-secondary"
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <form className="yv-sql-form" onSubmit={(e) => void handleRun(e)}>
          <div className="yv-form-grid">
            <label className="yv-field">
              <span>Target Route</span>
              <select
                aria-label="Target Route"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value as YataverseSqlEndpoint)}
              >
                <option value="ontologySql">POST /ontology/sql (Public basis-pinned v1)</option>
                <option value="executeOntology">POST /api/v2/sqlQueries/executeOntology (Foundry v2 Arrow IPC)</option>
                <option value="snapshotV2Sql">POST /ontology/v2/sql (CARv2 Range / Federated)</option>
              </select>
            </label>

            <label className="yv-field">
              <span>Allowlisted Table</span>
              <select
                aria-label="Allowlisted Table"
                value={table}
                onChange={(e) => handleTableChange(e.target.value)}
              >
                {Object.keys(YATAVERSE_ALLOWLISTED_TABLES).map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </label>

            <label className="yv-field">
              <span>Filter Column</span>
              <select
                aria-label="Filter Column"
                value={filterColumn}
                onChange={(e) => setFilterColumn(e.target.value)}
              >
                <option value="">(no filter)</option>
                {availableColumns.map((col) => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
            </label>

            <label className="yv-field">
              <span>Operator</span>
              <select
                aria-label="Operator"
                value={filterOperator}
                onChange={(e) => setFilterOperator(e.target.value as typeof filterOperator)}
              >
                <option value="=">=</option>
                <option value="!=">!=</option>
                <option value=">">&gt;</option>
                <option value=">=">&gt;=</option>
                <option value="<">&lt;</option>
                <option value="<=">&lt;=</option>
              </select>
            </label>

            <label className="yv-field">
              <span>Parameter Value</span>
              <input
                aria-label="Parameter Value"
                type="text"
                value={filterValue}
                onChange={(e) => setFilterValue(e.target.value)}
                placeholder="Parameterized value (no SQL interpolation)"
              />
            </label>

            <label className="yv-field">
              <span>Row Limit</span>
              <input
                aria-label="Row Limit"
                type="number"
                min={1}
                max={1000}
                value={limit}
                onChange={(e) => setLimit(Math.max(1, Math.min(1000, Number(e.target.value) || 25)))}
              />
            </label>
          </div>

          {endpoint === 'ontologySql' && (
            <label className="yv-field">
              <span>Optional Pinned basisCid (defaults to seeded snapshot)</span>
              <input
                type="text"
                value={basisCid}
                onChange={(e) => setBasisCid(e.target.value)}
                placeholder="bafyrei..."
              />
            </label>
          )}

          {endpoint === 'snapshotV2Sql' && (
            <label className="yv-field">
              <span>Snapshot v2 packCid or comma-separated packCids (up to 16)</span>
              <input
                type="text"
                value={packCidInput}
                onChange={(e) => setPackCidInput(e.target.value)}
                placeholder="bafkreib..."
              />
            </label>
          )}

          <label className="yv-field">
            <span>Read-Only SQL Query (SELECT / WITH only; leave blank to use allowlisted builder)</span>
            <textarea
              aria-label="SQL Query"
              rows={3}
              value={sqlOverride || effectiveSql}
              onChange={(e) => setSqlOverride(e.target.value)}
            />
          </label>

          <div className="yv-action-row">
            <button type="submit" className="yv-btn" disabled={sqlHook.status === 'running'}>
              {sqlHook.status === 'running' ? 'Executing...' : 'Run Read-Only SQL'}
            </button>
            <button
              type="button"
              className="yv-btn yv-btn-secondary"
              onClick={() => void handleQuickSaveQuery()}
              disabled={saveQueryAction.isPending || !effectiveSql}
            >
              {saveQueryAction.isPending ? 'Saving...' : 'Save as KensakuBun (1-click)'}
            </button>
            <button
              type="button"
              className="yv-btn yv-btn-secondary"
              onClick={() => {
                setSqlOverride('');
                sqlHook.reset();
                setSaveFeedback(null);
              }}
            >
              Reset
            </button>
          </div>
          {saveFeedback && (
            <p className="yv-status-note" role="status">{saveFeedback}</p>
          )}
        </form>
      </section>

      <section className="yv-card" aria-label="Ontology SQL Results">
        <div className="yv-section-head">
          <h3>Query Results</h3>
          <div className="yv-result-meta">
            {sqlHook.result && (
              <>
                <span className="yv-pill">{sqlHook.result.wirePath}</span>
                <span className="yv-pill">Rows: {sqlHook.result.rowCount}</span>
                {sqlHook.elapsedMs !== null && <span className="yv-pill">{sqlHook.elapsedMs} ms</span>}
                {sqlHook.result.basisCid && (
                  <code className="yv-wrap-code">basisCid: {sqlHook.result.basisCid}</code>
                )}
              </>
            )}
          </div>
        </div>

        {sqlHook.error && (
          <div className="yv-error-box" role="alert">
            <strong>Fail-Closed SQL Error:</strong> {sqlHook.error}
          </div>
        )}

        {sqlHook.result && (
          <div className="yv-table-scroll">
            <table className="yv-data-table">
              <thead>
                <tr>
                  {sqlHook.result.columns.map((col) => (
                    <th key={col}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sqlHook.result.rows.map((row, idx) => (
                  <tr key={idx}>
                    {sqlHook.result!.columns.map((col) => (
                      <td key={col}>
                        {row[col] === null || row[col] === undefined
                          ? ''
                          : typeof row[col] === 'object'
                            ? JSON.stringify(row[col])
                            : String(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
                {sqlHook.result.rows.length === 0 && (
                  <tr>
                    <td colSpan={Math.max(1, sqlHook.result.columns.length)} className="yv-muted">
                      0 rows returned.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {!sqlHook.result && !sqlHook.error && (
          <p className="yv-muted">
            Select a preset or table above and click <strong>Run Read-Only SQL</strong>. No silent mock fallback is ever used.
          </p>
        )}
      </section>
    </div>
  );
}

type ActionKey = 'torokuKirokuDanmen' | 'torokuKensakuBun' | 'koushinHozenKisei' | 'kakuninHoshinKiroku';

function ActionsPanel({ hasToken }: { hasToken: boolean }) {
  const [selectedAction, setSelectedAction] = useState<ActionKey>('torokuKensakuBun');
  const [reversibility, setReversibility] = useState<ConfirmationReversibility>('reversible');
  const [impactScope, setImpactScope] = useState<ConfirmationImpactScope>('single-record');
  const [externalEgress, setExternalEgress] = useState(false);
  const [containsPersonalData, setContainsPersonalData] = useState(false);
  const [hostConfirmed, setHostConfirmed] = useState(false);
  const [validationState, setValidationState] = useState<string | null>(null);
  const [submissionOutcome, setSubmissionOutcome] = useState<string | null>(null);

  const policy = useMemo(
    () =>
      evaluateConfirmationPolicy({
        sosaApiName: selectedAction,
        reversibility,
        impactScope,
        externalEgress,
        containsPersonalData,
      }),
    [selectedAction, reversibility, impactScope, externalEgress, containsPersonalData],
  );

  const actionMeta = useMemo(() => {
    switch (selectedAction) {
      case 'torokuKirokuDanmen':
        return torokuKirokuDanmen;
      case 'torokuKensakuBun':
        return torokuKensakuBun;
      case 'koushinHozenKisei':
        return koushinHozenKisei;
      case 'kakuninHoshinKiroku':
        return kakuninHoshinKiroku;
    }
  }, [selectedAction]);

  const submitBlocked = !policy.allowed || (policy.tier === 'host-confirm' && !hostConfirmed);

  return (
    <div className="yv-actions-grid">
      <section className="yv-card" aria-labelledby="policy-gate-heading">
        <h2 id="policy-gate-heading">Deterministic ConfirmationPolicy Gate</h2>
        <div className="yv-form-grid">
          <label className="yv-field">
            <span>ActionType</span>
            <select
              aria-label="ActionType"
              value={selectedAction}
              onChange={(e) => {
                const next = e.target.value as ActionKey;
                setSelectedAction(next);
                setHostConfirmed(false);
                setValidationState(null);
                setSubmissionOutcome(null);
              }}
            >
              <option value="torokuKensakuBun">toroku-kensaku-bun (Save KensakuBun)</option>
              <option value="torokuKirokuDanmen">toroku-kiroku-danmen (Register KirokuDanmen)</option>
              <option value="koushinHozenKisei">koushin-hozen-kisei (Update HozenKisei)</option>
              <option value="kakuninHoshinKiroku">kakunin-hoshin-kiroku (Record KakuninHoshin)</option>
            </select>
          </label>

          <label className="yv-field">
            <span>Reversibility</span>
            <select
              aria-label="Reversibility"
              value={reversibility}
              onChange={(e) => setReversibility(e.target.value as ConfirmationReversibility)}
            >
              <option value="reversible">reversible</option>
              <option value="irreversible">irreversible</option>
            </select>
          </label>

          <label className="yv-field">
            <span>Impact Scope</span>
            <select
              aria-label="Impact Scope"
              value={impactScope}
              onChange={(e) => setImpactScope(e.target.value as ConfirmationImpactScope)}
            >
              <option value="public-read">public-read</option>
              <option value="single-record">single-record</option>
              <option value="workspace">workspace</option>
              <option value="production-fleet">production-fleet</option>
              <option value="external-org">external-org (fail-closed blocked)</option>
            </select>
          </label>

          <div className="yv-checkbox-col">
            <label>
              <input
                type="checkbox"
                checked={externalEgress}
                onChange={(e) => setExternalEgress(e.target.checked)}
              />{' '}
              External Egress
            </label>
            <label>
              <input
                type="checkbox"
                checked={containsPersonalData}
                onChange={(e) => setContainsPersonalData(e.target.checked)}
              />{' '}
              Contains PII
            </label>
          </div>
        </div>

        <div className="yv-policy-summary">
          <span className={tierBadgeClass(policy.tier)}>Tier: {policy.tier}</span>
          <span className="yv-pill">requiresOwner: {String(policy.requiresOwner)}</span>
          <span className="yv-pill">allowed: {String(policy.allowed)}</span>
          <span className="yv-muted">Reasons: {policy.reasons.join(', ')}</span>
        </div>

        {policy.tier === 'host-confirm' && (
          <label className="yv-host-confirm">
            <input
              type="checkbox"
              checked={hostConfirmed}
              onChange={(e) => setHostConfirmed(e.target.checked)}
            />{' '}
            Explicit host-confirm acknowledgment required before execution.
          </label>
        )}
        {!policy.allowed && (
          <div className="yv-error-box" role="alert">
            Fail-closed blocked: this scope/origin policy cannot execute.
          </div>
        )}
      </section>

      <section className="yv-card" aria-labelledby="action-form-heading">
        <h3 id="action-form-heading">OSDK ActionForm (VALIDATE_ONLY -&gt; VALIDATE_AND_EXECUTE)</h3>
        {!hasToken ? (
          <p className="yv-muted">
            Provide an in-memory bearer token (or loopback mode) to run <code>ActionForm</code> against{' '}
            <code>/api/v2/ontologies/*/actions/*/apply</code>.
          </p>
        ) : (
          <WorkbenchErrorBoundary fallbackTitle="ActionForm error">
            <ActionForm
              actionDefinition={actionMeta}
              isSubmitDisabled={submitBlocked}
              onValidationResponse={(res) => setValidationState(res.result)}
              onSuccess={() => setSubmissionOutcome('Action executed (VALIDATE_AND_EXECUTE)')}
              onError={(err) => setSubmissionOutcome(`Error: ${String(err?.error ?? 'Action failed')}`)}
            />
          </WorkbenchErrorBoundary>
        )}
        {validationState && <p className="yv-status-note">Validation: {validationState}</p>}
        {submissionOutcome && <p className="yv-status-note" role="status">{submissionOutcome}</p>}
      </section>
    </div>
  );
}

function MetadataPolicyPanel({
  hasToken,
  baseUrl,
  runtimeMode,
}: {
  hasToken: boolean;
  baseUrl: string;
  runtimeMode: YataverseRuntimeMode;
}) {
  const danmenMeta = useOsdkMetadata(KirokuDanmen);
  const shomeiMeta = useOsdkMetadata(KirokuShomei);
  const bunMeta = useOsdkMetadata(KensakuBun);
  const kiseiMeta = useOsdkMetadata(HozenKisei);
  const hoshinMeta = useOsdkMetadata(KakuninHoshin);

  return (
    <div className="yv-meta-grid">
      <section className="yv-card">
        <h2>Yataverse Plane Schema (<code>useOsdkMetadata</code>)</h2>
        <p className="yv-muted">
          Target: <code>{baseUrl}</code> ({runtimeMode})
        </p>
        {!hasToken && (
          <p className="yv-muted">Live `/fullMetadata` queries require a bearer token; showing static policy matrix below.</p>
        )}
        <ul className="yv-link-list">
          {[danmenMeta, shomeiMeta, bunMeta, kiseiMeta, hoshinMeta].map((m, idx) => {
            const fallbackNames = ['KirokuDanmen', 'KirokuShomei', 'KensakuBun', 'HozenKisei', 'KakuninHoshin'];
            return (
              <li key={fallbackNames[idx]}>
                <strong>{m.metadata?.apiName ?? fallbackNames[idx]}</strong> —{' '}
                {m.metadata
                  ? `${Object.keys(m.metadata.properties).length} properties, ${Object.keys(m.metadata.links).length} links`
                  : m.error
                    ? `Unavailable (${m.error})`
                    : m.loading
                      ? 'Loading...'
                      : 'Declared'}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="yv-card">
        <h3>Default ConfirmationPolicy Matrix</h3>
        <div className="yv-table-scroll">
          <table className="yv-data-table">
            <thead>
              <tr>
                <th>Operation</th>
                <th>Tier</th>
                <th>requiresOwner</th>
                <th>Reasons</th>
              </tr>
            </thead>
            <tbody>
              {Object.values(YATAVERSE_ACTION_CONFIRMATION_POLICIES).map((item) => (
                <tr key={item.sosaApiName}>
                  <td><code>{item.sosaApiName}</code></td>
                  <td><span className={tierBadgeClass(item.tier)}>{item.tier}</span></td>
                  <td>{String(item.requiresOwner)}</td>
                  <td>{item.reasons.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function YataverseWorkbenchApp(props: YataverseWorkbenchAppProps) {
  const shell = useSpaShell();
  const runtimeMode: YataverseRuntimeMode = props.runtimeMode ?? 'remote-yataverse';
  const [localThemeMode, setLocalThemeMode] = useState<'light' | 'dark'>('light');
  const themeMode: 'light' | 'dark' = shell.inSpaShell
    ? (shell.theme === 'night' ? 'dark' : 'light')
    : localThemeMode;
  const [activeTab, setActiveTab] = useState<WorkbenchTab>(props.initialTab ?? 'daicho');
  const [selectedDanmenId, setSelectedDanmenId] = useState<string | undefined>(undefined);
  const [tokenInput, setTokenInput] = useState<string>(props.initialToken ?? '');
  const [memoryToken, setMemoryToken] = useState<string>(props.initialToken ?? '');
  const [showTokenBar, setShowTokenBar] = useState(false);

  const connection = useMemo(() => {
    const trimmed = memoryToken.trim();
    return createYataverseOsdkConnection({
      baseUrl: props.baseUrl,
      runtimeMode,
      fetchImpl: props.fetchImpl,
      ...(trimmed ? { bearerTokenProvider: async () => trimmed } : {}),
    });
  }, [props.baseUrl, runtimeMode, props.fetchImpl, memoryToken]);

  const sqlHook = useYataverseOntologySql(connection.sqlAdapter);
  const hasToken = memoryToken.trim().length > 0 || connection.runtimeMode === 'loopback-explicit';

  return (
    <OsdkThemeProvider theme={themeMode}>
      <OsdkProvider client={connection.osdkClient}>
        <div className="yv-shell" data-theme={themeMode} data-runtime-mode={connection.runtimeMode}>
          <header className="yv-header">
            <div className="yv-brand-row">
              <div>
                <h1>Yataverse Ontology Workbench</h1>
                <p className="yv-muted">
                  Palantir OSDK + <code>@osdk/react</code> + Yataverse Ontology SQL (
                  <code>{connection.baseUrl}</code>)
                </p>
              </div>
              <div className="yv-header-controls">
                <nav aria-label="Ontology views"><a href="/ontology/map">Earth Map</a> · <a href="/ontology/position-map">Conceptual Positioning Map</a></nav>
                <span className="yv-pill">{connection.runtimeMode}</span>
                <button
                  type="button"
                  className="yv-btn yv-btn-secondary"
                  onClick={() => setShowTokenBar((v: boolean) => !v)}
                >
                  {hasToken ? 'Token Set (Memory)' : 'Set Bearer Token'}
                </button>
                {!shell.inSpaShell ? (
                  <button
                    type="button"
                    className="yv-btn yv-btn-secondary"
                    onClick={() => setLocalThemeMode((prev: 'light' | 'dark') => (prev === 'light' ? 'dark' : 'light'))}
                  >
                    Theme: {themeMode}
                  </button>
                ) : null}
              </div>
            </div>

            {showTokenBar && (
              <form
                className="yv-token-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  setMemoryToken(tokenInput.trim());
                }}
              >
                <label className="yv-field yv-token-field">
                  <span>In-Memory Bearer Token (never written to storage)</span>
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="Paste short-lived OAuth bearer token"
                    autoComplete="off"
                  />
                </label>
                <button type="submit" className="yv-btn">Apply</button>
                <button
                  type="button"
                  className="yv-btn yv-btn-secondary"
                  onClick={() => {
                    setTokenInput('');
                    setMemoryToken('');
                  }}
                >
                  Clear
                </button>
              </form>
            )}

            <nav className="yv-tabs" role="tablist" aria-label="Workbench Views">
              {(
                [
                  ['daicho', 'KirokuDanmen Daicho'],
                  ['sql', 'Ontology SQL Workbench'],
                  ['actions', 'Action & Confirmation Gate'],
                  ['metadata', 'Schema & Policy'],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tabId}
                  className={activeTab === tabId ? 'yv-tab yv-tab-active' : 'yv-tab'}
                  onClick={() => setActiveTab(tabId)}
                >
                  {label}
                </button>
              ))}
            </nav>
          </header>

          <main className="yv-main">
            {activeTab === 'daicho' && (
              <DaichoPanel
                hasToken={hasToken}
                selectedDanmenId={selectedDanmenId}
                onSelectDanmenId={setSelectedDanmenId}
              />
            )}
            {activeTab === 'sql' && <SqlWorkbenchPanel hasToken={hasToken} sqlHook={sqlHook} />}
            {activeTab === 'actions' && <ActionsPanel hasToken={hasToken} />}
            {activeTab === 'metadata' && (
              <MetadataPolicyPanel
                hasToken={hasToken}
                baseUrl={connection.baseUrl}
                runtimeMode={connection.runtimeMode}
              />
            )}
          </main>
        </div>
      </OsdkProvider>
    </OsdkThemeProvider>
  );
}
