import { cleanAndValidateLinkTypeId, getOntologyDefinition } from '@osdk/maker';

type Json = Record<string, any>;

// Maker 0.94 retains linkImplementations on the source definitions but emits
// empty linksV2 maps. Recover only the explicit references in this same CLI
// invocation. Keep the result replayable without Maker or module-global state.
export function preserveMakerLinks(ontology: Json): boolean {
  const source = getOntologyDefinition();
  let changed = false;
  for (const [type, object] of Object.entries(source.OBJECT_TYPE)) {
    for (const impl of object.implementsInterfaces ?? []) {
      const id = impl.implements.apiName;
      const mappings = impl.linkImplementations;
      if (mappings === undefined) continue;
      if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) {
        throw new Error(`invalid link implementations on ${type}.${id}`);
      }
      const targets = ontology.objectTypes[type]?.objectType.implementsInterfaces2
        ?.filter((item: Json) => item.interfaceTypeApiName === id);
      if (targets?.length !== 1 || Object.keys(targets[0].linksV2).length) {
        throw new Error(`cannot safely restore link implementations on ${type}.${id}`);
      }
      targets[0].linksV2 = Object.fromEntries(Object.entries(mappings).map(([name, refs]) => {
        if (!Array.isArray(refs) || !refs.length) throw new Error(`invalid link implementation ${type}.${name}`);
        return [name, refs.map(ref => {
          const link = ref?.linkTypeApiName;
          const side = ref?.sideApiName;
          if (typeof link !== 'string' || typeof side !== 'string' || !side || !Object.hasOwn(source.LINK_TYPE, link)) {
            throw new Error(`unknown implementing link on ${type}.${name}`);
          }
          const linkTypeRid = cleanAndValidateLinkTypeId(link);
          const def = ontology.linkTypes[linkTypeRid]?.linkType.definition;
          const fk = def?.oneToMany;
          const pair = def?.manyToMany;
          const sides = fk ? [
            [fk.objectTypeRidOneSide, fk.oneToManyLinkMetadata.apiName, 'ONE_SIDE'],
            [fk.objectTypeRidManySide, fk.manyToOneLinkMetadata.apiName, 'MANY_SIDE'],
          ] : pair ? [
            [pair.objectTypeRidA, pair.objectTypeAToBLinkMetadata.apiName, 'A_SIDE'],
            [pair.objectTypeRidB, pair.objectTypeBToALinkMetadata.apiName, 'B_SIDE'],
          ] : [];
          const matches = sides.filter(([from, apiName]) => from === type && apiName === side);
          if (matches.length !== 1) throw new Error(`invalid implementing side ${type}.${side} on ${link}`);
          const kind = fk ? 'oneToManyLinkTypeSide' : 'manyToManyLinkTypeSide';
          return { linkTypeRid, startingFromLinkTypeSide: { type: kind, [kind]: matches[0][2] } };
        })];
      }));
      changed ||= Object.keys(mappings).length > 0;
    }
  }
  return changed;
}
