export const FOUNDRY_SQL_BINARY_MIME = 'application/octet-stream';

type NegotiationRank = { quality: number; specificity: number; parameters: number };

function splitHeader(value: string, separator: string): string[] {
  const parts: string[] = [];
  let quoted = false;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quoted && char === '\\') i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === separator) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

function parameter(value: string): [string, string] | null {
  const equals = value.indexOf('=');
  if (equals < 1) return null;
  const name = value.slice(0, equals).trim().toLowerCase();
  let text = value.slice(equals + 1).trim();
  if (text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1).replace(/\\(.)/g, '$1');
  return [name, name === 'charset' ? text.toLowerCase() : text];
}

function qualify(ranges: string[], contentType: string): NegotiationRank {
  const [mediaType, ...params] = splitHeader(contentType, ';');
  const mime = mediaType.toLowerCase();
  const family = mime.slice(0, mime.indexOf('/')) + '/*';
  const provided = new Map(params.map(parameter).filter(item => item !== null));
  let best = { quality: 0, specificity: -1, parameters: 0 };
  for (const range of ranges) {
    const [mediaRange, ...fields] = splitHeader(range, ';');
    const accepted = mediaRange.toLowerCase();
    const specificity = accepted === mime ? 2 : accepted === family ? 1 : accepted === '*/*' ? 0 : -1;
    if (specificity < 0 || specificity < best.specificity) continue;
    let quality = 1;
    let parameters = 0;
    let matches = true;
    for (const field of fields) {
      const parsed = parameter(field);
      if (!parsed) { matches = false; break; }
      const [name, value] = parsed;
      if (name === 'q') {
        quality = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value) ? Number(value) : 0;
        break;
      }
      if (provided.get(name) !== value) { matches = false; break; }
      parameters++;
    }
    if (matches && (specificity > best.specificity || parameters > best.parameters
      || (parameters === best.parameters && quality > best.quality))) {
      best = { quality, specificity, parameters };
    }
  }
  return best;
}

/** SQL bytes retain their selected serialization. Accept can select its media type or the SDK's binary type. */
export function foundrySqlContentType(accept: string | null | undefined, nativeType: string): string {
  if (!accept) return nativeType;
  const ranges = splitHeader(accept, ',');
  const native = qualify(ranges, nativeType);
  const binary = qualify(ranges, FOUNDRY_SQL_BINARY_MIME);
  // Keep the route's native representation for ties and for clients that supply no matching range.
  if (binary.quality === 0) return nativeType;
  if (binary.quality === native.quality) {
    return binary.specificity > native.specificity ? FOUNDRY_SQL_BINARY_MIME : nativeType;
  }
  return binary.quality > native.quality ? FOUNDRY_SQL_BINARY_MIME : nativeType;
}
