import type { PropertyMarkingSummary } from '../../src/osdk/property-security.mts';

type MarkingDisjunction = PropertyMarkingSummary[];
type CellMarkings = { disjunction: MarkingDisjunction } | { elements: (MarkingDisjunction | null)[] };
export type RowMarkings = ReadonlyMap<string, CellMarkings>;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid property marking');
  return value as Record<string, unknown>;
}

function markingIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('Invalid marking ID list');
  }
  return value;
}

function markingGroups(value: unknown): string[][] {
  if (!Array.isArray(value)) throw new Error('Invalid marking groups');
  return value.map(group => {
    const ids = markingIds(group);
    if (!ids.length) throw new Error('Empty marking group');
    return ids;
  });
}

function disjunction(value: unknown): MarkingDisjunction {
  if (!Array.isArray(value) || !value.length) throw new Error('Invalid property marking disjunction');
  return value.map(summary => {
    const result: PropertyMarkingSummary = {};
    for (const [key, groups] of Object.entries(object(summary))) {
      switch (key) {
        case 'conjunctive': case 'containerConjunctive':
          result[key] = markingIds(groups);
          break;
        case 'disjunctive': case 'containerDisjunctive':
          result[key] = markingGroups(groups);
          break;
        default:
          throw new Error('Unknown property marking field');
      }
    }
    return result;
  });
}

function cellDisjunction(value: unknown): MarkingDisjunction {
  const cell = object(value);
  if (Object.keys(cell).length !== 1 || !Object.hasOwn(cell, 'disjunction')) {
    throw new Error('Invalid property marking value');
  }
  return disjunction(cell.disjunction);
}

export function parseRowMarkings(value: unknown): RowMarkings {
  return new Map(Object.entries(object(value)).map<[string, CellMarkings]>(([property, input]) => {
    const cell = object(input);
    if (Object.keys(cell).length === 1 && Array.isArray(cell.elements)) {
      return [property, { elements: cell.elements.map(element => element === null ? null : cellDisjunction(element)) }];
    }
    return [property, { disjunction: cellDisjunction(cell) }];
  }));
}

export function validateRowMarkings(markings: RowMarkings, visible: ReadonlySet<string>, fact: Record<string, unknown>): void {
  for (const [property, marking] of markings) {
    if (!visible.has(property)) throw new Error('Property marking requires read permission');
    if ('elements' in marking) {
      const value = fact[property];
      if (!Array.isArray(value) || value.length !== marking.elements.length) {
        throw new Error('Property markings do not match the array');
      }
    }
  }
}

export function lookupCellMarkings(markings: RowMarkings | undefined, property: string, element?: number): MarkingDisjunction | undefined {
  const cell = markings?.get(property);
  if (!cell) return undefined;
  if ('disjunction' in cell) return cell.disjunction;
  return element === undefined ? undefined : cell.elements[element] ?? undefined;
}
