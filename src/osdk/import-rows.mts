import type { Row } from './store.mts';

/**
 * Parse an osdk:import input file into { objectType, row } pairs.
 *
 * Accepted shapes:
 * - one JSON object { "<ObjectType>": [row, ...], ... };
 * - JSON lines of { "objectType": "<ObjectType>", "row": { ... } };
 * - JSON lines of { "objectType": "<ObjectType>", "properties": { ... } },
 *   the shape Kanji's EDN-to-OSDK catalog export writes (Yataverse item 880).
 *
 * A line with both "row" and "properties", or with neither, is rejected
 * rather than guessed. Error messages name the line number, never values.
 */
export function parseImportRows(text: string): Array<{ objectType: string; row: Row }> {
  const incoming: Array<{ objectType: string; row: Row }> = [];
  let whole: unknown;
  try { whole = JSON.parse(text); } catch { whole = undefined; } // not one document: JSON lines
  if (whole && typeof whole === 'object' && !Array.isArray(whole) && !('objectType' in whole)) {
    for (const [objectType, rows] of Object.entries(whole as Record<string, Row[]>)) {
      if (!Array.isArray(rows)) throw new Error(`${objectType}: expected an array of rows`);
      for (const row of rows) incoming.push({ objectType, row });
    }
    return incoming;
  }
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trim()) continue;
    const entry = JSON.parse(lines[index]);
    const where = `line ${index + 1}`;
    if (!entry || typeof entry !== 'object' || typeof entry.objectType !== 'string') throw new Error(`${where}: expected { "objectType": "<ObjectType>", "row" | "properties": { ... } }`);
    const hasRow = 'row' in entry;
    const hasProperties = 'properties' in entry;
    if (hasRow === hasProperties) throw new Error(`${where}: give exactly one of "row" or "properties"`);
    const row = hasRow ? entry.row : entry.properties;
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${where}: "${hasRow ? 'row' : 'properties'}" must be an object`);
    incoming.push({ objectType: entry.objectType, row });
  }
  return incoming;
}
