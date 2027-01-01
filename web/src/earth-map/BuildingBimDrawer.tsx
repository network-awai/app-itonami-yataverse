// AWAI-5109: Right-hand 9-Domain Building Lifecycle Object View Drawer
// Sumi & Washi monograph UI with 3 compact sub-tabs:
//   1. BIM・設備 (Observed PLATEAU + Photo-reconstructed hypothesis BIM + MEP UNSPSC/NTA/Art.12)
//   2. 施工・地価・権利・管理 (AEC + Land Price/Rosenka + PII Gate + PM/BM + 9 Inspections + Tenants)
//   3. 契約・保険・法令 (3-Tier visibility boundary + locked Tier 3 E2EE Vault + Insurance/PML + ESG + 19 LawIds)
// Zero node:* imports, zero external hosts, zero secrets, strictly read-only.
import type { ReactElement } from 'react';
import type {
  BuildingContractRecord,
  SingleBuildingBimPackPayload,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  BIM_MEP_CATEGORY_META,
  BIM_TIER_BILINGUAL_TOOLTIPS,
  PHASE6B_MURAKUMO_UI_PROMPT_SHA256,
} from './building-bim-loader.mts';
import type { SubEarthVertexScenarioId } from './sub-earth-vertex-whatif.mts';

export type BuildingBimDrawerTabId = 'bim-mep' | 'aec-land-ops' | 'contracts-insurance-e2ee';

export interface BuildingBimDrawerProps {
  readonly pack: SingleBuildingBimPackPayload | null;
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

function formatYenMan(yen: number | undefined): string {
  if (typeof yen !== 'number' || !Number.isFinite(yen)) return '—';
  return `${Math.round(yen / 10_000).toLocaleString()}万円/m²`;
}

export function BuildingBimDrawer(props: BuildingBimDrawerProps): ReactElement {
  const {
    pack,
    status,
    error,
    activeTab,
    onChangeTab,
    onClose,
    onOpenVertexScenario,
    onRun8HopSql,
  } = props;

  if (!pack) {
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

  const hasOverdueOrRecall = pack.equipmentAssets.some(
    (e) => e.inspectionOverdue || Boolean(e.activeRecallNoticeId),
  );
  const e2eeContracts = pack.contracts.filter((c) => c.visibilityTier === 'private-e2ee');
  const publicContracts = pack.contracts.filter((c) => c.visibilityTier !== 'private-e2ee');
  const observedEls = pack.bimElements.filter((el) => el.epistemicStatus !== 'hypothesis');
  const hypEls = pack.bimElements.filter((el) => el.epistemicStatus === 'hypothesis');

  return (
    <aside
      className="yv-earth-object-drawer yv-sub-earth-drawer yv-bim-drawer"
      data-testid="building-bim-drawer"
      data-building-id={pack.buildingId}
      data-active-tab={activeTab}
      aria-label="9-Domain Building Lifecycle Object View"
    >
      <div className="yv-bim-drawer-header">
        <div className="yv-earth-drawer-head">
          <span className="yv-earth-type-badge">:bim/Building · 9-Domain Lifecycle</span>
          <button type="button" className="atg-icon-close" aria-label="Close Building BIM Drawer" onClick={onClose}>×</button>
        </div>
        <h2>{pack.nameJa}</h2>
        <p className="yv-earth-rid">{`${pack.nameEn} · ${pack.addressJa}`}</p>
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
                <tr><th>PLATEAU GML</th><td>{pack.plateauGmlId}</td></tr>
                <tr><th>規模・高さ</th><td>{`地上${pack.floorsAboveGround}F / 地下B${pack.floorsBelowGround}F · ${pack.heightMeters}m`}</td></tr>
                <tr><th>延床 / 竣工</th><td>{`${pack.grossFloorAreaSqm.toLocaleString()} m² · ${pack.completionYear}年`}</td></tr>
                <tr><th>構造 / 用途</th><td>{`${pack.structureTypeJa} · ${pack.zoningCode}`}</td></tr>
                <tr><th>DHC 接続</th><td>{pack.dhcConnected ? '丸の内熱供給（DHC）接続済' : '単独熱源'}</td></tr>
              </tbody>
            </table>

            <p className="yv-earth-sec-title">
              {`Photo-Reconstructed BIM (${observedEls.length} obs / ${hypEls.length} hyp)`}
            </p>
            <div className="yv-bim-hyp-banner" data-testid="bim-hypothesis-banner">
              <strong>◎ HYPOTHESIS (写真再構成)</strong>
              <span>observedPromotionForbidden · Murakumo promptSha256: </span>
              <code>{pack.photoHypothesisResilienceNotes.promptSha256.slice(0, 16) + '…'}</code>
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
              {`UI Copy SHA-256: ${PHASE6B_MURAKUMO_UI_PROMPT_SHA256.slice(0, 16)}… · Flood BCP: ${pack.photoHypothesisResilienceNotes.floodBcp}`}
            </p>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>
              {`MEP 設備 (${pack.equipmentAssets.length} · Brick + UNSPSC v26 + NTA 13桁)`}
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
                  {pack.equipmentAssets.map((eq) => {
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
                <tr><th>公示地価参考</th><td>{`${formatYenMan(pack.ownershipValuation.landPriceYenPerSqm)} (${pack.ownershipValuation.landPriceRefYear})`}</td></tr>
                <tr><th>NTA 路線価参考</th><td>{formatYenMan(pack.ownershipValuation.rosenkaYenPerSqm)}</td></tr>
                <tr><th>権利形態</th><td>{pack.ownershipValuation.titleRight}</td></tr>
                <tr><th>PML / NOI</th><td>{`PML ${pack.ownershipValuation.pmlPercent ?? '—'}% · NOI ${pack.ownershipValuation.noiYieldPercent ?? '—'}%`}</td></tr>
                <tr><th>法人所有者</th><td>{`${pack.ownershipValuation.ownerDisplayLabel}${pack.ownershipValuation.corporateNumber13 ? ' (' + pack.ownershipValuation.corporateNumber13 + ')' : ''}`}</td></tr>
                <tr><th>PII ゲート</th><td><span className="yv-sub-earth-ok">自然人非保持 ✓</span></td></tr>
              </tbody>
            </table>

            <p className="yv-earth-sec-title">AEC 施工・設計・開発チェーン</p>
            <div className="yv-bim-el-list">
              {pack.aecSupplyChain.map((aec) => (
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
              {pack.propertyManagement.map((pm) => (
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
              {`法定定期検査 (${pack.statutoryInspections.length}件 · 12条/消防/電事/ビル管/省エネ/フロン)`}
            </p>
            <div className="yv-bim-el-list">
              {pack.statutoryInspections.map((insp) => (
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
              {pack.tenantAnchors.map((t) => (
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
              {`保険証券・PML・未点検免責 (${pack.insurancePolicies.length}件)`}
            </p>
            <div className="yv-bim-el-list">
              {pack.insurancePolicies.map((pol) => (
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
              {pack.esgCertifications.map((cert) => (
                <div key={cert.certId} className="yv-bim-statute-chip">
                  <strong>{cert.scheme}</strong>
                  <span>{cert.ratingOrStage}</span>
                </div>
              ))}
            </div>

            <p className="yv-earth-sec-title" style={{ marginTop: '0.5rem' }}>
              {`適用法令 e-Gov LawIds (${pack.statutes.length}件 検証済)`}
            </p>
            <div className="yv-bim-statute-grid" data-testid="bim-statutes-grid">
              {pack.statutes.map((st) => (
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
          href={'/wiki?domain=tatemono-bim-fudosan&rid=' + encodeURIComponent(pack.buildingRid)}
        >
          Wiki →
        </a>
      </div>
    </aside>
  );
}
