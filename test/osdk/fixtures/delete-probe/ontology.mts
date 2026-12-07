// Minimal @osdk/maker ontology for the delete-edit conformance case. None of
// the three pinned ontologies defines a delete action, so this probe keeps
// the server's deleteObject path under the same official-client test.
import { defineCreateObjectAction, defineDeleteObjectAction, defineLink, defineObject } from "@osdk/maker";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;

export const probeParent = defineObject({
  apiName: "ProbeParent",
  displayName: "Probe Parent",
  pluralDisplayName: "Probe Parents",
  primaryKeyPropertyApiName: "parentId",
  titlePropertyApiName: "label",
  properties: { parentId: string, label: string },
});

export const probeItem = defineObject({
  apiName: "ProbeItem",
  displayName: "Probe Item",
  pluralDisplayName: "Probe Items",
  primaryKeyPropertyApiName: "itemId",
  titlePropertyApiName: "label",
  properties: { itemId: string, parentId: string, label: string, weight: integer },
});

export const parentItems = defineLink({
  apiName: "parent-items",
  one: { object: probeParent, metadata: { apiName: "items" } },
  toMany: { object: probeItem, metadata: { apiName: "parent" } },
  manyForeignKeyProperty: "parentId",
});

export const createProbeItem = defineCreateObjectAction({
  objectType: probeItem,
  apiName: "create-probe-item",
  displayName: "Create Probe Item",
});

export const deleteProbeItem = defineDeleteObjectAction({
  objectType: probeItem,
  apiName: "delete-probe-item",
  displayName: "Delete Probe Item",
});
