// The submission criteria of an ontology's actions in one normal form, and its
// sha256 (AWAI-4323). PROVENANCE.json pins it for a vendored source whose
// export does not name its criteria, so a changed condition cannot pass unseen.
import { createHash } from 'node:crypto';
import type { OntologyModel } from './model.mts';

type Json = any;
export interface CriteriaPin { schema: 'yataverse.action-criteria.v1'; actions: number; criteria: number; sha256: string }
type Normal = Record<string, Array<{ condition: Json; failureMessage: string }>>;

/** Object keys in code-point order; arrays keep their order. */
const canonical = (value: Json): Json => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;

export const criteriaOfModel = (model: Pick<OntologyModel, 'actionTypes'>): Normal => Object.fromEntries(Object.entries(model.actionTypes)
  .map(([action, type]) => [action, type.criteria.filter((item) => item.origin === 'ontology').map(({ condition, failureMessage }) => ({ condition, failureMessage }))]));

/** The same list read straight from maker IR, before this repository's compile step. A condition that is always true says nothing and is left out on both sides. */
export const criteriaOfIr = (ir: Json): Normal => Object.fromEntries(Object.entries<Json>(ir.ontology.actionTypes ?? {}).map(([action, block]) => {
  const rules = block.actionType.actionTypeLogic?.validation?.actionTypeLevelValidation?.rules ?? {};
  return [action, Object.keys(rules).sort((a, b) => Number(a) - Number(b)).map((key) => rules[key]).filter((rule) => rule.condition?.type !== 'true')
    .map((rule) => ({ condition: rule.condition, failureMessage: rule.displayMetadata?.failureMessage ?? '' }))];
}));

export function pinCriteria(criteria: Normal): CriteriaPin {
  return {
    schema: 'yataverse.action-criteria.v1',
    actions: Object.keys(criteria).length,
    criteria: Object.values(criteria).reduce((sum, list) => sum + list.length, 0),
    sha256: createHash('sha256').update(JSON.stringify(canonical(criteria))).digest('hex'),
  };
}
