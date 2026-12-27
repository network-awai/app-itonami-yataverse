// AWAI-4700: Canonical DesignDecision for unifying Yataverse under the
// "Sumi & Washi Scientific Monograph x Living Research Notebook" UI/UX system.
// Uses pinned criteria policy design-default@2026-12-18.2 (proposalOnly).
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

export const PAPER_INK_NOTEBOOK_DECISION_ID = 'yataverse.uiux.paper-ink-notebook-system' as const;
export const PAPER_INK_NOTEBOOK_SCOPE = 'codex:AWAI-4700' as const;
export type PaperInkNotebookDesignDecision = PositionMapDesignDecision;

export const PAPER_INK_OPTION_A = 'a-washi-monograph-plus-notebook-unified-system' as const;
export const PAPER_INK_OPTION_B = 'b-keep-dark-navy-multi-header-system' as const;
export const PAPER_INK_OPTION_C = 'c-split-light-home-dark-legacy-apps' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: PAPER_INK_OPTION_A,
    title: 'Tufte/Distill Washi & Sumi light default + Night toggle + single 42px bar + collapsible Observable SQL/delta cell + jewel domain colors across all routes & Tauri SPA',
    gate: { features: { ...noGate } },
  },
  {
    id: PAPER_INK_OPTION_B,
    title: 'Keep previous dark-navy 3-tier header, 16-pill dock, muted gray nodes, and mismatched route tones',
    gate: { features: { ...noGate } },
  },
  {
    id: PAPER_INK_OPTION_C,
    title: 'Light Washi home only, leaving viewer/wiki/workbench visually disconnected in legacy dark navy',
    gate: { features: { ...noGate } },
  },
];

const SCORES: Record<string, Record<string, number>> = {
  [PAPER_INK_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 9,
    'canonical-source-alignment': 10,
    'impact-containment': 9,
    'operational-simplicity': 8,
    'cost-performance': 10,
  },
  [PAPER_INK_OPTION_B]: {
    'verified-goal-throughput': 4,
    reversibility: 7,
    'canonical-source-alignment': 4,
    'impact-containment': 6,
    'operational-simplicity': 3,
    'cost-performance': 6,
  },
  [PAPER_INK_OPTION_C]: {
    'verified-goal-throughput': 6,
    reversibility: 7,
    'canonical-source-alignment': 5,
    'impact-containment': 7,
    'operational-simplicity': 4,
    'cost-performance': 7,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [PAPER_INK_OPTION_A]: [
    'Unifies /, /app, /ontology/viewer, /ontology/position-map, /wiki, /ontology/workbench, /drive, and Tauri app/dist under one coherent Washi monograph and executable notebook rhythm with 85%+ unobstructed 3D canvas',
    'Pure UI/theme/layout change with no Durable Object migration or data schema change; rollback is a single Worker version revert',
    'Single shared theme.mts token and jewel-palette module drives deck.gl, SVG fallbacks, Wiki, Workbench, and Tauri SPA from one canonical source',
    'Scoped strictly to UI modules; preserves HOME_CSP script-src none, worker-src self, PR #524 canary log hygiene, PR #525 provider screen, and zero sibling worker mutations',
    'Collapses 3 stacked headers and 16 bottom pills into a single 42px masthead bar, compact 4-mode switcher, Layers popover, and collapsible SQL+delta notebook drawer',
    'Zero new external dependencies, zero CDN fonts, zero server SQL calls on the default client Web Worker path',
  ],
  [PAPER_INK_OPTION_B]: [
    'Three stacked headers and 16 pills compress the 3D canvas and render muted gray nodes with obscured labels',
    'No deploy change needed, though visual debt compounds across every new route',
    'Hardcoded #040712 and cyan pill CSS duplicated inconsistently across 6 surfaces',
    'Stays within owned repo but preserves overlapping HUD clutter on Position Map and Observatory',
    'Users must navigate mismatched chrome and expanded SQL controls crowding every viewport',
    'No new cost, but high comprehension overhead',
  ],
  [PAPER_INK_OPTION_C]: [
    'Improves first impression on / but breaks visual continuity immediately on navigation to Observatory, Wiki, or Workbench',
    'Smaller diff than full unification, reversible per Worker version',
    'Splits the design system into two incompatible palettes and token layers',
    'Contained change, leaves Position Map overlap and gray 3D nodes unfixed',
    'Maintaining separate light and dark-only token sets doubles styling surface',
    'Zero added runtime cost, partial UX return',
  ],
};

const CRITERIA = [
  'verified-goal-throughput',
  'reversibility',
  'canonical-source-alignment',
  'impact-containment',
  'operational-simplicity',
  'cost-performance',
];

function buildPaperInkNotebookDecision(): PaperInkNotebookDesignDecision {
  const criteria = canonicalDesignCriteria();
  const scores: PositionMapDesignDecisionScore[] = [];
  for (const option of OPTIONS) {
    for (let i = 0; i < CRITERIA.length; i += 1) {
      const criterionId = CRITERIA[i]!;
      scores.push({
        optionId: option.id,
        criterionId,
        score: SCORES[option.id]![criterionId] ?? 5,
        evidence: [EVIDENCE[option.id]![i] ?? 'scored from canonical criteria'],
      });
    }
  }
  const draft: PaperInkNotebookDesignDecision = {
    decisionId: PAPER_INK_NOTEBOOK_DECISION_ID,
    question: 'Which unified UI/UX design system should govern Yataverse across /, /app, /ontology/*, /wiki, and Tauri v3 app/dist (AWAI-4700)?',
    scope: PAPER_INK_NOTEBOOK_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options: OPTIONS,
    scores,
    totals: [],
    ranking: [],
    chosenOptionId: '',
    gateClass: 'a',
    gateRoute: 'inside-existing-authority',
    requiresOwner: false,
    outcome: 'agent-executes',
    hold: false,
    secretsLogged: false,
    mutatesPort8788: false,
    observedAt: '2026-12-27T11:00:00.000Z',
    inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, {
    decisionId: PAPER_INK_NOTEBOOK_DECISION_ID,
    scope: PAPER_INK_NOTEBOOK_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? PAPER_INK_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const paperInkNotebookDesignDecision: PaperInkNotebookDesignDecision =
  buildPaperInkNotebookDecision();

export function recomputePaperInkNotebookDesignDecision(decision: PaperInkNotebookDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: PAPER_INK_NOTEBOOK_DECISION_ID,
    scope: PAPER_INK_NOTEBOOK_SCOPE,
  });
}
