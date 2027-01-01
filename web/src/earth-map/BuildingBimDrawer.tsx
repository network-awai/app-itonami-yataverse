// AWAI-5109 + AWAI-5134: Right-hand 9-Domain Building Lifecycle Object View Drawer
// Supports BOTH Tokyo Phase 6B (SingleBuildingBimPackPayload) and Worldwide 5 International
// Flagship Cities Phase 7B (GlobalBuildingRecord) in Sumi & Washi monograph styling:
//   1. BIM・設備 (Observed PLATEAU/Overture + Photo-reconstructed hypothesis BIM + MEP UNSPSC/LEI/NTA)
//   2. 施工・地価・管理 (AEC + Valuation + PII Gate + PM/BM + Statutory Inspections + Tenants)
//   3. 契約・保険・法令 (3-Tier visibility boundary + locked Tier 3 E2EE Vault + Insurance/PML + ESG + Statutes)
// Zero node:* imports, zero external hosts, zero secrets, strictly read-only.
import type { ReactElement } from 'react';
import type {
  BuildingContractRecord,
  SingleBuildingBimPackPayload,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import type {
  GlobalBuildingRecord,
  GlobalCurrencyCode,
} from '../../../ontology/sub-earth/global-building-twin-ontology.mts';
import {
  BIM_MEP_CATEGORY_META,
  BIM_TIER_BILINGUAL_TOOLTIPS,
  PHASE6B_MURAKUMO_UI_PROMPT_SHA256,
} from './building-bim-loader.mts';
import {
  GLOBAL_CITY_UI_DESCRIPTORS,
  PHASE7B_MURAKUMO_UI_PROMPT_SHA256,
} from './global-region-loader.mts';
import type { SubEarthVertexScenarioId } from './sub-earth-vertex-whatif.mts';

export type BuildingBimDrawerTabId = 'bim-mep' | 'aec-land-ops' | 'contracts-insurance-e2ee';

export interface BuildingBimDrawerProps {
  readonly pack: SingleBuildingBimPackPayload | null;
  readonly globalBuilding?: GlobalBuildingRecord | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  readonly activeTab: BuildingBimDrawerTabId;
  readonly onChangeTab: (tab: BuildingBimDrawerTabId) => void;
  readonly onClose: () => void;
  readonly onOpenVertexScenario: (scenarioId: SubEarthVertexScenarioId) => void;
  readonly onRun8HopSql: () => void;
}

const CONTRACT_TIER_LABEL: Readonly<Record<BuildingContractRecord['visibilityTier'], string>> = Object.freeze({
  'observed-public': 'Tier 1 observed-public',
  'hypothesis-public': 'Tier 2 hypothesis-public',
  'private-e2ee': 'Tier 3 private-e2ee',
});

const CURRENCY_SYMBOL: Readonly<Record<GlobalCurrencyCode, string>> = Object.freeze({
  JPY: '¥',
  USD: '$',
  GBP: '£',
  EUR: '€',
  SGD: 'S$',
  AUD: 'A$',
});

function formatYenMan(yen: number | undefined): string {
  if (typeof yen !== 'number' || !Number.isFinite(yen)) return '—';
  return `${Math.round(yen / 10_000).toLocaleString()}万円/m²`;
}

function formatGlobalLandValue(amount: number, currency: GlobalCurrencyCode): string {
  const sym = CURRENCY_SYMBOL[currency] ?? currency + ' ';
  return `${sym}${amount.toLocaleString()}/m² (${currency})`;
}

function formatGlobalNationalId(org?: {
  readonly secCik?: string;
  readonly ukCompaniesHouse?: string;
  readonly frSiren?: string;
  readonly sgUen?: string;
  readonly auAbn?: string;
  readonly jpNtaCorporateNumber13?: string;
}): string {
  if (!org) return '';
  if (org.secCik) return `SEC CIK ${org.secCik}`;
  if (org.ukCompaniesHouse) return `UK CH ${org.ukCompaniesHouse}`;
  if (org.frSiren) return `SIREN ${org.frSiren}`;
  if (org.sgUen) return `UEN ${org.sgUen}`;
  if (org.auAbn) return `ABN ${org.auAbn}`;
  if (org.jpNtaCorporateNumber13) return `NTA ${org.jpNtaCorporateNumber13}`;
  return '';
}

export function BuildingBimDrawer(props: BuildingBimDrawerProps): ReactElement {
  const {
    pack,
    globalBuilding = null,
    status,
    error,
    activeTab,
    onChangeTab,
    onClose,
    onOpenVertexScenario,
    onRun8HopSql,
  } = props;

  if (!pack && !globalBuilding) {
    return (
      <aside className="yv-earth-object-drawer yv-sub-earth-drawer yv-bim-drawer" data-testid="building-bim-drawer" aria-label="Building Lifecycle Object View">
        <div className="yv-earth-drawer-head">
          <span className="yv-earth-type-badge">:bim/Building · 9-Domain</span>
          <button type="button" className="atg-icon-close" aria-label="Close Building BIM Drawer" onClick={onClose}>×</button>
        </div>
        <p className="yv-earth-pop-note">
          {status === 'error'
            ? `BIM pack load failed: ${error ?? 'unknown error'}`
            : '2-pin SHA-256 検証付き /ipfs/<cid> 建物 BIM パックを読み込み中…'}
        </p>
      </aside>
    );
  }

  // ── Phase 7B Worldwide International Flagship Building View ──
  if (globalBuilding) {
    const gb = globalBuilding;
    const cityUi = GLOBAL_CITY_UI_DESCRIPTORS[gb.regionId];
    const hasOverdueOrRecall = gb.equipmentAssets.some(
      (e) => e.inspectionOverdue || Boolean(e.activeRecallNoticeId),
    );
    const e2eeContracts = gb.contracts.filter((c) => c.visibilityTier === 'private-e2ee');
    const publicContracts = gb.contracts.filter((c) => c.visibilityTier !== 'private-e2ee');
    const observedEls = gb.bimElements.filter((el) => el.epistemicStatus !== 'hypothesis');
    const hypEls = gb.bimElements.filter((el) => el.epistemicStatus === 'hypothesis');
    const ownerLei = gb.ownershipValuation.ownerEntity?.lei ?? null;
    const ownerNatId = formatGlobalNationalId(gb.ownershipValuation.ownerEntity);

    return (
      <aside
        className="yv-earth-object-drawer yv-sub-earth-drawer yv-bim-drawer"
        data-testid="building-bim-drawer"
        data-region-id={gb.regionId}
        data-building-id={gb.buildingId}
        data-active-tab={activeTab}
        aria-label="Global 9-Domain Building Lifecycle Object View"
      >
        <div className="yv-bim-drawer-header">
          <div className="yv-earth-drawer-head">
            <span className="yv-earth-type-badge">{`:sekai-bim/GlobalBuilding · ${cityUi.jurisdiction}`}</span>
            <button type="button" className="atg-icon-close" aria-label="Close Building BIM Drawer" onClick={onClose}>×</button>
          </div>
          <h2>{gb.nameEn}</h2>
          <p className="yv-earth-rid">{`${gb.address} · ${cityUi.carbonCodeShort}`}</p>
          <div className="yv-sub-earth-badges" style={{ marginBottom: '0.32rem' }}>
            <span className="yv-sub-earth-ok" data-testid="bim-drawer-sha256-badge">2-pin SHA-256 ✓</span>
            {ownerLei ? (
              <span className="yv-bim-lei-pill" data-testid="bim-drawer-lei-badge" title="ISO 17442 GLEIF LEI mod-97 verified">
                {`GLEIF LEI ${ownerLei} ✓`}
              </span>
            ) : null}
            <span className="yv-bim-e2ee-pill" data-testid="bim-drawer-e2ee-pill">
              {`E2EE: ${e2eeContracts.length} slots · 0 B leak`}
            </span>
          </div>

          <div className="yv-bim-tabs" role="tablist" aria-label="Building lifecycle tabs">
            {([
              ['bim-mep', 'BIM・設備'],
              ['aec-land-ops', '施工・地価・管理'],
              ['contracts-insurance-e2ee', '契約・保険・法令'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                data-testid={'bim-tab-' + id}
                className={activeTab === id ? 'yv-bim-tab yv-bim-tab-active' : 'yv-bim-tab'}
                onClick={() => onChangeTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="yv-bim-tab-body" role="tabpanel">
          {activeTab === 'bim-mep' ? (
            <>
              <p className="yv-earth-sec-title">Observed Overture / Cadastre Outer Envelope</p>
              <table className="yv-earth-infobox">
                <tbody>
                  <tr><th>Overture ID</th><td className="yv-bim-mono-cell">{gb.overtureBuildingId}</td></tr>
                  <tr><th>Scale / Height</th><td>{`${gb.floorsAboveGround}F / B${gb.floorsBelowGround}F · ${gb.heightMeters}m`}</td></tr>
                  <tr><th>GFA / Built</th><td>{`${gb.grossFloorAreaSqm.toLocaleString()} m² · ${gb.completionYear}`}</td></tr>
                  <tr><th>Structure</th><td>{`${gb.structureTypeEn} · ${gb.zoningCode}`}</td></tr>
                  <tr><th>Statutory Code</th><td>{cityUi.statutoryCodeShort}</td></tr>
                </tbody>
              </table>

              <p className="yv-earth-sec-title">
                {`Photo-Reconstructed BIM (${observedEls.length} obs / ${hypEls.length} hyp)`}
              </p>
              <div className="yv-bim-hyp-banner" data-testid="bim-hypothesis-banner">
                <strong>◎ HYPOTHESIS (ISO 19650 / IFC 4.3)</strong>
                <span>observedPromotionForbidden · promptSha256: </span>
                <code>{gb.photoHypothesisResilienceNotes.promptSha256.slice(0, 16) + '…'}</code>
              </div>
              <div className="yv-bim-el-list">
                {hypEls.slice(0, 4).map((el) => (
                  <div key={el.elementId} className="yv-bim-card-item">
                    <div className="yv-bim-card-top">
                      <span className="yv-bim-ifc-chip">{el.ifcClass}</span>
                      <strong>{el.labelEn.replace(' [hypothesis]', '')}</strong>
                      <span className="yv-sub-earth-mono">
                        {el.confidence !== undefined ? `${Math.round(el.confidence * 100)}%` : '—'}
                      </span>
                    </div>
                    <p className="yv-bim-mini-note">{`Falsifier: ${el.falsifiers[0] ?? 'verify as-built'}`}</p>
                  </div>
                ))}
              </div>
              <p className="yv-bim-mini-note" style={{ marginTop: '0.26rem' }}>
                {`UI Copy SHA-256: ${PHASE7B_MURAKUMO_UI_PROMPT_SHA256.slice(0, 16)}… · ${gb.photoHypothesisResilienceNotes.floodOrHazardBcp}`}
              </p>

              <p className="yv-earth-sec-title" style={{ marginTop: '0.46rem' }}>
                {`MEP Equipment (${gb.equipmentAssets.length} · Brick + UNSPSC v26 + GLEIF LEI)`}
              </p>
              <div className="yv-bim-mep-table-wrap">
                <table className="yv-bim-mep-table">
                  <thead>
                    <tr>
                      <th>Asset / Floor</th>
                      <th>UNSPSC</th>
                      <th>OEM (GLEIF LEI)</th>
                      <th>Code / Due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gb.equipmentAssets.map((eq) => {
                      const meta = BIM_MEP_CATEGORY_META[eq.category];
                      return (
                        <tr key={eq.assetId} className={eq.inspectionOverdue ? 'yv-bim-row-alert' : undefined}>
                          <td>
                            <div className="yv-bim-mep-name">
                              <i style={{ background: meta.hex }} aria-hidden="true" />
                              <span>{eq.labelEn}</span>
                            </div>
                            <span className="yv-sub-earth-mono">{`${eq.floorLocation} · ${eq.usefulLifeYears}y`}</span>
                          </td>
                          <td className="yv-bim-mono-cell">{eq.unspscCode}</td>
                          <td>
                            <div>{eq.manufacturer.legalName}</div>
                            <span className="yv-sub-earth-mono">{eq.manufacturer.lei}</span>
                          </td>
                          <td>
                            {eq.inspectionOverdue ? (
                              <span className="yv-bim-alert-badge" data-testid={'mep-overdue-' + eq.assetId}>
                                OVERDUE!
                              </span>
                            ) : (
                              <span className="yv-bim-ok-mini">{eq.localStatutoryCodeRef}</span>
                            )}
                            <div className="yv-sub-earth-mono">{eq.nextInspectionDueIso}</div>
                            {eq.activeRecallNoticeId ? (
                              <div className="yv-bim-recall-tag">{eq.activeRecallNoticeId}</div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {activeTab === 'aec-land-ops' ? (
            <>
              <p className="yv-earth-sec-title">Ownership, Land Registry & Valuation (Zero Natural-Person PII)</p>
              <table className="yv-earth-infobox">
                <tbody>
                  <tr><th>Assessed Value</th><td>{`${formatGlobalLandValue(gb.ownershipValuation.assessedLandValuePerSqm, gb.ownershipValuation.currency)} (${gb.ownershipValuation.valuationRefYear})`}</td></tr>
                  <tr><th>Land Registry</th><td>{gb.ownershipValuation.landRegistrySource}</td></tr>
                  <tr><th>Title / PML / NOI</th><td>{`${gb.ownershipValuation.titleRight} · PML ${gb.ownershipValuation.pmlPercent}% · NOI ${gb.ownershipValuation.noiYieldPercent}%`}</td></tr>
                  <tr><th>Owner Entity</th><td>{gb.ownershipValuation.ownerDisplayLabel}</td></tr>
                  {ownerLei ? (
                    <tr><th>GLEIF LEI</th><td className="yv-bim-mono-cell">{ownerLei + (ownerNatId ? ` (${ownerNatId})` : '')}</td></tr>
                  ) : null}
                  <tr><th>PII Gate</th><td><span className="yv-sub-earth-ok" data-testid="bim-drawer-pii-badge">PII Gate: Natural-Person Excluded ✓</span></td></tr>
                </tbody>
              </table>

              <p className="yv-earth-sec-title">AEC Development & Construction Chain (GLEIF LEI)</p>
              <div className="yv-bim-el-list">
                {gb.aecSupplyChain.map((aec) => (
                  <div key={aec.entryId} className="yv-bim-card-item">
                    <div className="yv-bim-card-top">
                      <span className="yv-bim-ifc-chip">{aec.role}</span>
                      <strong>{aec.organization.legalName}</strong>
                      <span className="yv-sub-earth-mono">{aec.milestoneYear}</span>
                    </div>
                    <p className="yv-bim-mini-note">{`LEI ${aec.organization.lei} · ${aec.scopeSummary}`}</p>
                  </div>
                ))}
              </div>

              <p className="yv-earth-sec-title" style={{ marginTop: '0.45rem' }}>Property Management (AM / PM / BM)</p>
              <div className="yv-bim-el-list">
                {gb.propertyManagement.map((pm) => (
                  <div key={pm.partyId} className="yv-bim-card-item">
                    <div className="yv-bim-card-top">
                      <span className="yv-bim-ifc-chip">{pm.role}</span>
                      <strong>{pm.organization.legalName}</strong>
                      <span className="yv-sub-earth-mono">{pm.epistemicStatus}</span>
                    </div>
                    <p className="yv-bim-mini-note">{`LEI ${pm.organization.lei} · ${pm.scopeSummary}`}</p>
                  </div>
                ))}
              </div>

              <p className="yv-earth-sec-title" style={{ marginTop: '0.45rem' }}>
                {`Statutory Inspections (${gb.statutoryInspections.length} · ${cityUi.jurisdiction})`}
              </p>
              <div className="yv-bim-el-list">
                {gb.statutoryInspections.map((insp) => (
                  <div key={insp.inspectionId} className="yv-bim-card-item">
                    <div className="yv-bim-card-top">
                      <span className={insp.statusLabel === 'overdue-simulated-check' ? 'yv-bim-alert-badge' : 'yv-bim-ok-mini'}>
                        {insp.statusLabel === 'overdue-simulated-check' ? 'OVERDUE CHECK' : insp.statusLabel}
                      </span>
                      <strong>{insp.labelEn}</strong>
                    </div>
                    <p className="yv-bim-mini-note">{`${insp.statuteId} · ${insp.provisionRef} · ${insp.frequencyLabel}`}</p>
                  </div>
                ))}
              </div>

              <p className="yv-earth-sec-title" style={{ marginTop: '0.45rem' }}>Anchor Tenants</p>
              <div className="yv-bim-el-list">
                {gb.tenantAnchors.map((t) => (
                  <div key={t.tenantId} className="yv-bim-card-item">
                    <div className="yv-bim-card-top">
                      <span className="yv-bim-ifc-chip">{`${t.industryCodeScheme} ${t.industryCode}`}</span>
                      <strong>{t.displayName}</strong>
                    </div>
                    <p className="yv-bim-mini-note">{`${t.sectorLabel} · ${t.floorTier}${t.organization ? ' · LEI ' + t.organization.lei : ''}`}</p>
                  </div>
                ))}
              </div>
            </>
          ) : null}

          {activeTab === 'contracts-insurance-e2ee' ? (
            <>
              <p className="yv-earth-sec-title">3-Tier Contract Visibility Boundary (Tier 1 / Tier 2 / Tier 3 E2EE)</p>
              <div className="yv-bim-el-list">
                {publicContracts.map((c) => (
                  <div key={c.contractId} className="yv-bim-card-item">
                    <div className="yv-bim-card-top">
                      <span
                        className={
                          c.visibilityTier === 'observed-public'
                            ? 'yv-bim-tier-badge yv-bim-tier-observed'
                            : 'yv-bim-tier-badge yv-bim-tier-hypothesis'
                        }
                      >
                        {CONTRACT_TIER_LABEL[c.visibilityTier]}
                      </span>
                      <strong>{c.labelJa.replace(' [hypothesis]', '')}</strong>
                    </div>
                    <p className="yv-bim-mini-note">{c.termBandSummary}</p>
                    <p className="yv-bim-mini-note">
                      {`publicSummaryOnly: true · containsRawContractText: ${String(c.containsRawContractText)}`}
                    </p>
                  </div>
                ))}
              </div>

              <div className="yv-bim-e2ee-vault" data-testid="bim-e2ee-vault-slot" title={BIM_TIER_BILINGUAL_TOOLTIPS.e2ee.en}>
                <div className="yv-bim-e2ee-vault-head">
                  <strong>{'🔒 Tier 3 private-e2ee · Kagitaba Vault Slot'}</strong>
                  <span className="yv-bim-e2ee-zero">0 B public leak</span>
                </div>
                <p className="yv-bim-mini-note">
                  {`${BIM_TIER_BILINGUAL_TOOLTIPS.e2ee.en} — read-only, fail-closed (encrypted payloads & DEKs stay off public plane).`}
                </p>
                {e2eeContracts.map((c) => (
                  <div key={c.contractId} className="yv-bim-e2ee-row">
                    <div><strong>{c.labelJa}</strong></div>
                    <div><code>{c.dekKeyRef ?? 'kagitaba://locked'}</code></div>
                    <div className="yv-sub-earth-mono">
                      {`${c.privatePackCid ?? 'snapshot-v2-private-packs'} · containsRawContractText: ${String(c.containsRawContractText)}`}
                    </div>
                  </div>
                ))}
              </div>

              <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>
                {`Insurance Policies · PML · Exclusions (${gb.insurancePolicies.length})`}
              </p>
              <div className="yv-bim-el-list">
                {gb.insurancePolicies.map((pol) => (
                  <div key={pol.policyId} className="yv-bim-card-item">
                    <div className="yv-bim-card-top">
                      <strong>{pol.labelEn}</strong>
                      {pol.excludesUninspectedEquipment ? (
                        <span className="yv-bim-alert-badge">Uninspected Excl.</span>
                      ) : null}
                    </div>
                    <p className="yv-bim-mini-note">
                      {`${pol.insurer.legalName} (LEI ${pol.insurer.lei})`
                        + (pol.pmlPercent !== undefined ? ` · PML ${pol.pmlPercent}%` : '')
                        + (pol.coversFlood ? ' · Flood' : '')
                        + (pol.coversBusinessInterruption ? ' · BI' : '')}
                    </p>
                  </div>
                ))}
              </div>

              <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>ESG Certifications</p>
              <div className="yv-bim-esg-grid">
                {gb.esgCertifications.map((cert) => (
                  <div key={cert.certId} className="yv-bim-statute-chip">
                    <strong>{cert.scheme}</strong>
                    <span>{cert.ratingOrStage}</span>
                  </div>
                ))}
              </div>

              <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>
                {`Local Statutory Codes (${gb.statutes.length} · ${cityUi.jurisdiction})`}
              </p>
              <div className="yv-bim-statute-grid" data-testid="bim-statutes-grid">
                {gb.statutes.map((st) => (
                  <div key={st.statuteId} className="yv-bim-statute-chip" title={`${st.title} — ${st.authority} (${st.relevantProvisions})`}>
                    <strong>{st.statuteId}</strong>
                    <span>{st.title}</span>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>

        <div className="yv-earth-action-grid yv-bim-drawer-footer">
          <button
            type="button"
            className="yv-earth-action-btn yv-earth-action-primary"
            data-testid="bim-open-vertex"
            onClick={() => onOpenVertexScenario(hasOverdueOrRecall ? 'elevator-recall-statutory-audit' : 'carbon-mandate-ll97-epbd')}
          >
            複合 What-if
          </button>
          <button
            type="button"
            className="yv-earth-action-btn"
            data-testid="bim-open-8hop-sql"
            onClick={onRun8HopSql}
          >
            8-Hop SQL ▷
          </button>
          <a
            className="yv-earth-action-btn"
            data-testid="bim-open-wiki"
            href={'/wiki?domain=sekai-tatemono-bim&building=' + encodeURIComponent(gb.buildingId)}
          >
            Wiki →
          </a>
        </div>
      </aside>
    );
  }

  // ── Phase 6B Tokyo Building View (100% preserved!) ──
  const tokyoPack = pack!;
  const hasOverdueOrRecall = tokyoPack.equipmentAssets.some(
    (e) => e.inspectionOverdue || Boolean(e.activeRecallNoticeId),
  );
  const e2eeContracts = tokyoPack.contracts.filter((c) => c.visibilityTier === 'private-e2ee');
  const publicContracts = tokyoPack.contracts.filter((c) => c.visibilityTier !== 'private-e2ee');
  const observedEls = tokyoPack.bimElements.filter((el) => el.epistemicStatus !== 'hypothesis');
  const hypEls = tokyoPack.bimElements.filter((el) => el.epistemicStatus === 'hypothesis');

  return (
    <aside
      className="yv-earth-object-drawer yv-sub-earth-drawer yv-bim-drawer"
      data-testid="building-bim-drawer"
      data-region-id="jp-tokyo-marunouchi"
      data-building-id={tokyoPack.buildingId}
      data-active-tab={activeTab}
      aria-label="9-Domain Building Lifecycle Object View"
    >
      <div className="yv-bim-drawer-header">
        <div className="yv-earth-drawer-head">
          <span className="yv-earth-type-badge">:bim/Building · 9-Domain Lifecycle</span>
          <button type="button" className="atg-icon-close" aria-label="Close Building BIM Drawer" onClick={onClose}>×</button>
        </div>
        <h2>{tokyoPack.nameJa}</h2>
        <p className="yv-earth-rid">{`${tokyoPack.nameEn} · ${tokyoPack.addressJa}`}</p>
        <div className="yv-sub-earth-badges" style={{ marginBottom: '0.32rem' }}>
          <span className="yv-sub-earth-ok" data-testid="bim-drawer-sha256-badge">2-pin SHA-256 ✓</span>
          <span className="yv-sub-earth-ok" data-testid="bim-drawer-pii-badge">PII Gate: 自然人非保持 ✓</span>
          <span className="yv-bim-e2ee-pill" data-testid="bim-drawer-e2ee-pill">
            {`E2EE: ${e2eeContracts.length} slots · 0 B leak`}
          </span>
        </div>

        <div className="yv-bim-tabs" role="tablist" aria-label="Building lifecycle tabs">
          {([
            ['bim-mep', 'BIM・設備'],
            ['aec-land-ops', '施工・地価・管理'],
            ['contracts-insurance-e2ee', '契約・保険・法令'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              data-testid={'bim-tab-' + id}
              className={activeTab === id ? 'yv-bim-tab yv-bim-tab-active' : 'yv-bim-tab'}
              onClick={() => onChangeTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="yv-bim-tab-body" role="tabpanel">
        {activeTab === 'bim-mep' ? (
          <>
            <p className="yv-earth-sec-title">Observed PLATEAU Outer Envelope</p>
            <table className="yv-earth-infobox">
              <tbody>
                <tr><th>PLATEAU GML</th><td>{tokyoPack.plateauGmlId}</td></tr>
                <tr><th>規模・高さ</th><td>{`地上${tokyoPack.floorsAboveGround}F / 地下B${tokyoPack.floorsBelowGround}F · ${tokyoPack.heightMeters}m`}</td></tr>
                <tr><th>延床 / 竣工</th><td>{`${tokyoPack.grossFloorAreaSqm.toLocaleString()} m² · ${tokyoPack.completionYear}年`}</td></tr>
                <tr><th>構造 / 用途</th><td>{`${tokyoPack.structureTypeJa} · ${tokyoPack.zoningCode}`}</td></tr>
                <tr><th>DHC 接続</th><td>{tokyoPack.dhcConnected ? '丸の内熱供給（DHC）接続済' : '単独熱源'}</td></tr>
              </tbody>
            </table>

            <p className="yv-earth-sec-title">
              {`Photo-Reconstructed BIM (${observedEls.length} obs / ${hypEls.length} hyp)`}
            </p>
            <div className="yv-bim-hyp-banner" data-testid="bim-hypothesis-banner">
              <strong>◎ HYPOTHESIS (写真再構成)</strong>
              <span>observedPromotionForbidden · Murakumo promptSha256: </span>
              <code>{tokyoPack.photoHypothesisResilienceNotes.promptSha256.slice(0, 16) + '…'}</code>
            </div>
            <div className="yv-bim-el-list">
              {hypEls.slice(0, 5).map((el) => (
                <div key={el.elementId} className="yv-bim-card-item">
                  <div className="yv-bim-card-top">
                    <span className="yv-bim-ifc-chip">{el.ifcClass}</span>
                    <strong>{el.labelJa.replace(' [hypothesis]', '')}</strong>
                    <span className="yv-sub-earth-mono">
                      {el.confidence !== undefined ? `${Math.round(el.confidence * 100)}%` : '—'}
                    </span>
                  </div>
                  <p className="yv-bim-mini-note">{`Falsifier: ${el.falsifiers[0] ?? 'verify on-site'}`}</p>
                </div>
              ))}
            </div>
            <p className="yv-bim-mini-note" style={{ marginTop: '0.28rem' }}>
              {`UI Copy SHA-256: ${PHASE6B_MURAKUMO_UI_PROMPT_SHA256.slice(0, 16)}… · Flood BCP: ${tokyoPack.photoHypothesisResilienceNotes.floodBcp}`}
            </p>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>
              {`MEP 設備 (${tokyoPack.equipmentAssets.length} · Brick + UNSPSC v26 + NTA 13桁)`}
            </p>
            <div className="yv-bim-mep-table-wrap">
              <table className="yv-bim-mep-table">
                <thead>
                  <tr>
                    <th>設備 / 階</th>
                    <th>UNSPSC</th>
                    <th>メーカー (NTA)</th>
                    <th>点検</th>
                  </tr>
                </thead>
                <tbody>
                  {tokyoPack.equipmentAssets.map((eq) => {
                    const meta = BIM_MEP_CATEGORY_META[eq.category];
                    return (
                      <tr key={eq.assetId} className={eq.inspectionOverdue ? 'yv-bim-row-alert' : undefined}>
                        <td>
                          <div className="yv-bim-mep-name">
                            <i style={{ background: meta.hex }} aria-hidden="true" />
                            <span>{eq.labelJa.replace(/（.*）/, '')}</span>
                          </div>
                          <span className="yv-sub-earth-mono">{`${eq.floorLocation} · 耐用${eq.usefulLifeYears}年`}</span>
                        </td>
                        <td className="yv-bim-mono-cell">{eq.unspscCode}</td>
                        <td>
                          <div>{eq.manufacturerNameJa.replace('株式会社', '')}</div>
                          <span className="yv-sub-earth-mono">{eq.manufacturerCorporateNumber ?? '—'}</span>
                        </td>
                        <td>
                          {eq.inspectionOverdue ? (
                            <span className="yv-bim-alert-badge" data-testid={'mep-overdue-' + eq.assetId}>
                              12条超過!
                            </span>
                          ) : (
                            <span className="yv-bim-ok-mini">{eq.nextInspectionDueIso ?? '予定'}</span>
                          )}
                          {eq.activeRecallNoticeId ? (
                            <div className="yv-bim-recall-tag">{eq.activeRecallNoticeId}</div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        {activeTab === 'aec-land-ops' ? (
          <>
            <p className="yv-earth-sec-title">地価・路線価・権利・評価（自然人 PII 非保持）</p>
            <table className="yv-earth-infobox">
              <tbody>
                <tr><th>公示地価参考</th><td>{`${formatYenMan(tokyoPack.ownershipValuation.landPriceYenPerSqm)} (${tokyoPack.ownershipValuation.landPriceRefYear})`}</td></tr>
                <tr><th>NTA 路線価参考</th><td>{formatYenMan(tokyoPack.ownershipValuation.rosenkaYenPerSqm)}</td></tr>
                <tr><th>権利形態</th><td>{tokyoPack.ownershipValuation.titleRight}</td></tr>
                <tr><th>PML / NOI</th><td>{`PML ${tokyoPack.ownershipValuation.pmlPercent ?? '—'}% · NOI ${tokyoPack.ownershipValuation.noiYieldPercent ?? '—'}%`}</td></tr>
                <tr><th>法人所有者</th><td>{`${tokyoPack.ownershipValuation.ownerDisplayLabel}${tokyoPack.ownershipValuation.corporateNumber13 ? ' (' + tokyoPack.ownershipValuation.corporateNumber13 + ')' : ''}`}</td></tr>
                <tr><th>PII ゲート</th><td><span className="yv-sub-earth-ok">自然人非保持 ✓</span></td></tr>
              </tbody>
            </table>

            <p className="yv-earth-sec-title">AEC 施工・設計・開発チェーン</p>
            <div className="yv-bim-el-list">
              {tokyoPack.aecSupplyChain.map((aec) => (
                <div key={aec.entryId} className="yv-bim-card-item">
                  <div className="yv-bim-card-top">
                    <span className="yv-bim-ifc-chip">{aec.role}</span>
                    <strong>{aec.organizationNameJa}</strong>
                    <span className="yv-sub-earth-mono">{aec.milestoneYear}</span>
                  </div>
                  <p className="yv-bim-mini-note">{`${aec.corporateNumber13 ?? '—'} · ${aec.scopeSummary}`}</p>
                </div>
              ))}
            </div>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.45rem' }}>PM / BM / 保守管理体制</p>
            <div className="yv-bim-el-list">
              {tokyoPack.propertyManagement.map((pm) => (
                <div key={pm.partyId} className="yv-bim-card-item">
                  <div className="yv-bim-card-top">
                    <span className="yv-bim-ifc-chip">{pm.role}</span>
                    <strong>{pm.organizationNameJa.replace('株式会社', '')}</strong>
                    <span className="yv-sub-earth-mono">{pm.epistemicStatus}</span>
                  </div>
                  <p className="yv-bim-mini-note">{`${pm.corporateNumber13 ?? '—'} · ${pm.scopeSummary}`}</p>
                </div>
              ))}
            </div>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.45rem' }}>
              {`法定定期検査 (${tokyoPack.statutoryInspections.length}件 · 12条/消防/電事/ビル管/省エネ/フロン)`}
            </p>
            <div className="yv-bim-el-list">
              {tokyoPack.statutoryInspections.map((insp) => (
                <div key={insp.inspectionId} className="yv-bim-card-item">
                  <div className="yv-bim-card-top">
                    <span className={insp.statusLabel === 'overdue-simulated-check' ? 'yv-bim-alert-badge' : 'yv-bim-ok-mini'}>
                      {insp.statusLabel === 'overdue-simulated-check' ? '超過試算' : insp.statusLabel}
                    </span>
                    <strong>{insp.labelJa.replace(/（.*）/, '')}</strong>
                  </div>
                  <p className="yv-bim-mini-note">{`${insp.lawId} ${insp.articleRef} · ${insp.frequencyLabel}`}</p>
                </div>
              ))}
            </div>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.45rem' }}>主要テナントアンカー (JSIC)</p>
            <div className="yv-bim-el-list">
              {tokyoPack.tenantAnchors.map((t) => (
                <div key={t.tenantId} className="yv-bim-card-item">
                  <div className="yv-bim-card-top">
                    <span className="yv-bim-ifc-chip">{`JSIC ${t.jsicCode}`}</span>
                    <strong>{t.nameJa}</strong>
                  </div>
                  <p className="yv-bim-mini-note">{`${t.jsicSectorJa} · ${t.floorTier}${t.corporateNumber13 ? ' · ' + t.corporateNumber13 : ''}`}</p>
                </div>
              ))}
            </div>
          </>
        ) : null}

        {activeTab === 'contracts-insurance-e2ee' ? (
          <>
            <p className="yv-earth-sec-title">3層契約可視性境界 (Tier 1 / Tier 2 / Tier 3 E2EE)</p>
            <div className="yv-bim-el-list">
              {publicContracts.map((c) => (
                <div key={c.contractId} className="yv-bim-card-item">
                  <div className="yv-bim-card-top">
                    <span
                      className={
                        c.visibilityTier === 'observed-public'
                          ? 'yv-bim-tier-badge yv-bim-tier-observed'
                          : 'yv-bim-tier-badge yv-bim-tier-hypothesis'
                      }
                    >
                      {CONTRACT_TIER_LABEL[c.visibilityTier]}
                    </span>
                    <strong>{c.labelJa.replace(' [hypothesis]', '')}</strong>
                  </div>
                  <p className="yv-bim-mini-note">{c.termBandSummary}</p>
                  {c.falsifiers && c.falsifiers.length > 0 ? (
                    <p className="yv-bim-mini-note" style={{ color: '#92400e' }}>
                      {`Falsifier: ${c.falsifiers[0]}`}
                    </p>
                  ) : null}
                  <p className="yv-bim-mini-note">
                    {`publicSummaryOnly: true · containsRawContractText: ${String(c.containsRawContractText)}`}
                  </p>
                </div>
              ))}
            </div>

            <div className="yv-bim-e2ee-vault" data-testid="bim-e2ee-vault-slot" title={BIM_TIER_BILINGUAL_TOOLTIPS.e2ee.ja}>
              <div className="yv-bim-e2ee-vault-head">
                <strong>{'🔒 Tier 3 private-e2ee · Kagitaba Vault Slot'}</strong>
                <span className="yv-bim-e2ee-zero">0 B public leak</span>
              </div>
              <p className="yv-bim-mini-note">
                {`${BIM_TIER_BILINGUAL_TOOLTIPS.e2ee.en} — read-only, fail-closed (秘密鍵・本文は非公開プレーン外).`}
              </p>
              {e2eeContracts.map((c) => (
                <div key={c.contractId} className="yv-bim-e2ee-row">
                  <div><strong>{c.labelJa}</strong></div>
                  <div><code>{c.dekKeyRef ?? 'kagitaba://locked'}</code></div>
                  <div className="yv-sub-earth-mono">
                    {`${c.privatePackCid ?? 'snapshot-v2-private-packs'} · containsRawContractText: ${String(c.containsRawContractText)}`}
                  </div>
                </div>
              ))}
            </div>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>
              {`保険証券・PML・未点検免責 (${tokyoPack.insurancePolicies.length}件)`}
            </p>
            <div className="yv-bim-el-list">
              {tokyoPack.insurancePolicies.map((pol) => (
                <div key={pol.policyId} className="yv-bim-card-item">
                  <div className="yv-bim-card-top">
                    <strong>{pol.labelJa}</strong>
                    {pol.excludesUninspectedEquipment ? (
                      <span className="yv-bim-alert-badge">未点検免責</span>
                    ) : null}
                  </div>
                  <p className="yv-bim-mini-note">
                    {`${pol.insurerNameJa.replace('株式会社', '')} (${pol.insurerCorporateNumber13 ?? '—'})`
                      + (pol.pmlPercent !== undefined ? ` · PML ${pol.pmlPercent}%` : '')
                      + (pol.coversFlood ? ' · 水災' : '')
                      + (pol.coversBusinessInterruption ? ' · BI' : '')}
                  </p>
                </div>
              ))}
            </div>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>ESG 認証・評価</p>
            <div className="yv-bim-esg-grid">
              {tokyoPack.esgCertifications.map((cert) => (
                <div key={cert.certId} className="yv-bim-statute-chip">
                  <strong>{cert.scheme}</strong>
                  <span>{cert.ratingOrStage}</span>
                </div>
              ))}
            </div>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>
              {`適用法令 e-Gov LawIds (${tokyoPack.statutes.length}件 検証済)`}
            </p>
            <div className="yv-bim-statute-grid" data-testid="bim-statutes-grid">
              {tokyoPack.statutes.map((st) => (
                <div key={st.lawId} className="yv-bim-statute-chip" title={`${st.lawName} (${st.lawNo}) ${st.relevantArticles}`}>
                  <strong>{st.shortName}</strong>
                  <span>{st.lawId}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>

      <div className="yv-earth-action-grid yv-bim-drawer-footer">
        <button
          type="button"
          className="yv-earth-action-btn yv-earth-action-primary"
          data-testid="bim-open-vertex"
          onClick={() => onOpenVertexScenario(hasOverdueOrRecall ? 'building-elevator-recall-art12' : 'building-flood-substation-bi')}
        >
          複合 What-if
        </button>
        <button
          type="button"
          className="yv-earth-action-btn"
          data-testid="bim-open-8hop-sql"
          onClick={onRun8HopSql}
        >
          8-Hop SQL ▷
        </button>
        <a
          className="yv-earth-action-btn"
          data-testid="bim-open-wiki"
          href={'/wiki?domain=tatemono-bim-fudosan&rid=' + encodeURIComponent(tokyoPack.buildingRid)}
        >
          Wiki →
        </a>
      </div>
    </aside>
  );
}
