// OSDK may qualify selects and sort keys while leaving aggregate fields short.
// Keep explicit keys (including foreign fields) and alias only a direct member
// of the interface's own namespace. Never match by the last segment alone.
export function interfaceFieldName(name: string, type: { apiName: string; properties: object }): string {
  if (Object.hasOwn(type.properties, name)) return name;
  const prefix = type.apiName.slice(0, type.apiName.lastIndexOf('.') + 1);
  if (!prefix) return name;
  const end = name.lastIndexOf('.');
  if (end >= 0 && name.slice(0, end + 1) !== prefix) return name;
  const alias = end < 0 ? prefix + name : name.slice(end + 1);
  return alias && Object.hasOwn(type.properties, alias) ? alias : name;
}
