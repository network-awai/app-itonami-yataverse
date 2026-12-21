// AWAI-4649: unified shared @osdk/react SPA for yataverse.com and the Tauri v3
// Awai OS app. Canonical .mts decision record (design-default@2026-12-18.2).
import {
  canonicalDesignCriteria,
  recomputeDesignDecisionFor,
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
  type PositionMapDesignDecision,
  type PositionMapDesignDecisionOption,
  type PositionMapDesignDecisionScore,
} from '../position-map/position-map.mts';

export const UNIFIED_SPA_DECISION_ID = 'yataverse.app.unified-osdk-spa-tauri' as const;
export const UNIFIED_SPA_SCOPE = 'codex:AWAI-4649' as const;
export type UnifiedSpaDesignDecision = PositionMapDesignDecision;
export const UNIFIED_SPA_OPTION_A = 'a-unified-osdk-react-spa-shared-with-tauri' as const;
export const UNIFIED_SPA_OPTION_B = 'b-keep-separate-mpa-and-vanilla-tauri' as const;
export const UNIFIED_SPA_OPTION_C = 'c-tauri-remote-webview-wrapper' as const;

const noGate = { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } as const;
const OPTIONS: PositionMapDesignDecisionOption[] = [
  { id: UNIFIED_SPA_OPTION_A, title: 'Shared React 19 + @osdk/react SPA shell (YataversePlatformAdapter) compiled for both the Cloudflare Worker web SPA and Tauri v3 app/dist; root keeps script-src none', gate: { features: { ...noGate } } },
  { id: UNIFIED_SPA_OPTION_B, title: 'Keep 3 separate MPA web bundles plus the separate vanilla JS app/ Tauri frontend', gate: { features: { ...noGate } } },
  { id: UNIFIED_SPA_OPTION_C, title: 'Tauri remote WebView wrapper loading https://yataverse.com directly', gate: { features: { ...noGate } } },
];

const SCORES: Record<string, Record<string, number>> = {
  [UNIFIED_SPA_OPTION_A]: { 'verified-goal-throughput': 9, reversibility: 8, 'canonical-source-alignment': 10, 'impact-containment': 8, 'operational-simplicity': 7, 'cost-performance': 9 },
  [UNIFIED_SPA_OPTION_B]: { 'verified-goal-throughput': 5, reversibility: 7, 'canonical-source-alignment': 4, 'impact-containment': 7, 'operational-simplicity': 4, 'cost-performance': 5 },
  [UNIFIED_SPA_OPTION_C]: { 'verified-goal-throughput': 6, reversibility: 6, 'canonical-source-alignment': 5, 'impact-containment': 3, 'operational-simplicity': 8, 'cost-performance': 4 },
};
const EVIDENCE: Record<string, string[]> = {
  [UNIFIED_SPA_OPTION_A]: [
    'One web/src/spa shell serves viewer, position-map, workbench and drive on web and Tauri; a single SPA bundle shrinks the Worker upload by removing duplicated deck.gl and react copies',
    'One esbuild bundle behind existing routes; rollback is a single revert of generated assets and routes with no data migration',
    'UI, @osdk/react shell, deck.gl surfaces and WNFS contracts share one canonical source; the platform adapter is the only platform boundary',
    'Owned repo and owned yataverse.com zone only; root stays script-src none and ADR-0093 keys never enter web bundles',
    'One router and one adapter replace three HTML shells; platform differences stay in detectPlatformAdapter and Tauri IPC consent hooks',
    'No new paid service; one shared bundle lowers Worker upload and Android APK payload',
  ],
  [UNIFIED_SPA_OPTION_B]: [
    'Three bundles plus vanilla app duplicate React and OSDK work per change',
    'Revert is simple because nothing is unified',
    'Three unshared entry points drift from one canonical source',
    'Contained to existing routes but keeps duplicated attack surface',
    'Five entry points to keep in sync manually',
    'Duplicated deck.gl and react copies inflate Worker upload and APK',
  ],
  [UNIFIED_SPA_OPTION_C]: [
    'Zero local UI code but loses offline encrypted WNFS and native keystore isolation',
    'Wrapper removal is easy, but remote content control is external',
    'App code would live only on the server, breaking the shared-source goal',
    'Remote WebView widens network and consent surface inside Awai OS',
    'Simplest shell, but the local consent broker and Drive contracts stop working',
    'No offline bytes plane; every open needs the network',
  ],
};
const CRITERIA = ['verified-goal-throughput', 'reversibility', 'canonical-source-alignment', 'impact-containment', 'operational-simplicity', 'cost-performance'];

function buildUnifiedSpaDecision(): UnifiedSpaDesignDecision {
  const criteria = canonicalDesignCriteria();
  const scores: PositionMapDesignDecisionScore[] = [];
  for (const option of OPTIONS) {
    for (let i = 0; i < CRITERIA.length; i += 1) {
      const criterionId = CRITERIA[i]!;
      scores.push({ optionId: option.id, criterionId, score: SCORES[option.id]![criterionId] ?? 5, evidence: [EVIDENCE[option.id]![i] ?? 'scored from canonical criteria'] });
    }
  }
  const draft: UnifiedSpaDesignDecision = {
    decisionId: UNIFIED_SPA_DECISION_ID,
    question: 'Should yataverse.com and the Awai OS Tauri v3 app share one @osdk/react SPA or keep separate frontends (AWAI-4649)?',
    scope: UNIFIED_SPA_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options: OPTIONS,
    scores,
    totals: [], ranking: [], chosenOptionId: '',
    gateClass: 'a', gateRoute: 'inside-existing-authority', requiresOwner: false, outcome: 'agent-executes',
    hold: false, secretsLogged: false, mutatesPort8788: false,
    observedAt: '2026-12-21T00:00:00.000Z', inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, { decisionId: UNIFIED_SPA_DECISION_ID, scope: UNIFIED_SPA_SCOPE });
  return {
    ...draft,
    totals: computed.totals, ranking: computed.ranking,
    chosenOptionId: computed.winner ?? UNIFIED_SPA_OPTION_A,
    gateClass: computed.gateClass ?? 'a', gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const unifiedSpaDesignDecision: UnifiedSpaDesignDecision = buildUnifiedSpaDecision();
export function recomputeUnifiedSpaDesignDecision(decision: UnifiedSpaDesignDecision) {
  return recomputeDesignDecisionFor(decision, { decisionId: UNIFIED_SPA_DECISION_ID, scope: UNIFIED_SPA_SCOPE });
}
