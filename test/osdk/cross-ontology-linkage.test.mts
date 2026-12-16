import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  OntologyEntityTypeEnum,
  defineInterface,
  defineLink,
  defineObject,
  defineOntology,
  defineSharedPropertyType,
  dumpOntologyFullMetadata,
  importOntologyEntity,
  importSharedPropertyType,
} from '@osdk/maker';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { computeCrossOntologyCoverage, fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';

async function compileFixtureOntologies() {
  let coreIr: Record<string, any> | undefined;
  await defineOntology('core.', async () => {
    const extTag = defineSharedPropertyType({
      apiName: 'extTag',
      displayName: 'External Tag',
      type: 'string',
    });
    const coreEntity = defineInterface({
      apiName: 'CoreEntity',
      displayName: 'Core Entity',
      properties: { extTag: { required: true, sharedPropertyType: extTag } },
    });
    defineObject({
      apiName: 'CoreNode',
      displayName: 'Core Node',
      pluralDisplayName: 'Core Nodes',
      primaryKeyPropertyApiName: 'id',
      titlePropertyApiName: 'title',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        extTag: { type: 'string', sharedPropertyType: extTag },
      },
      implementsInterfaces: [
        {
          implements: coreEntity,
          propertyMapping: [{ interfaceProperty: 'core.extTag', mapsTo: 'extTag' }],
        },
      ],
    });
    coreIr = dumpOntologyFullMetadata();
  }, undefined);

  let childIr: Record<string, any> | undefined;
  await defineOntology('child.', async () => {
    const extTag = importSharedPropertyType({
      apiName: 'extTag',
      packageName: 'core',
      typeHint: 'string',
    });
    const extCoreEntity = {
      __type: OntologyEntityTypeEnum.INTERFACE_TYPE,
      apiName: 'core.CoreEntity',
      displayMetadata: { displayName: 'Core Entity' },
      status: { type: 'active' as const },
      extendsInterfaces: [],
      propertiesV2: { 'core.extTag': { required: true, sharedPropertyType: extTag } },
      propertiesV3: { 'core.extTag': { required: true, sharedPropertyType: extTag } },
    };
    importOntologyEntity(extCoreEntity);

    const extCoreNode = {
      __type: OntologyEntityTypeEnum.OBJECT_TYPE,
      apiName: 'core.CoreNode',
      displayName: 'Core Node',
      pluralDisplayName: 'Core Nodes',
      primaryKeyPropertyApiName: 'id',
      titlePropertyApiName: 'id',
      properties: [
        { apiName: 'id', type: 'string', displayName: 'ID' },
        { apiName: 'title', type: 'string', displayName: 'Title' },
      ],
    };
    importOntologyEntity(extCoreNode as any);

    const childIface = defineInterface({
      apiName: 'ChildIface',
      displayName: 'Child Interface',
      extends: [extCoreEntity as any],
      properties: { localLabel: { type: 'string' } },
    });

    const childNode = defineObject({
      apiName: 'ChildNode',
      displayName: 'Child Node',
      pluralDisplayName: 'Child Nodes',
      primaryKeyPropertyApiName: 'id',
      titlePropertyApiName: 'localLabel',
      properties: {
        id: { type: 'string' },
        localLabel: { type: 'string' },
        extTag: { type: 'string', sharedPropertyType: extTag },
        coreId: { type: 'string' },
      },
      implementsInterfaces: [
        {
          implements: childIface,
          propertyMapping: [
            { interfaceProperty: 'child.localLabel', mapsTo: 'localLabel' },
            { interfaceProperty: 'core.extTag', mapsTo: 'extTag' },
          ],
        },
      ],
    });

    defineLink({
      apiName: 'child-to-core',
      one: {
        object: extCoreNode as any,
        metadata: { apiName: 'children', displayName: 'Children', pluralDisplayName: 'Children', visibility: 'NORMAL' },
      },
      toMany: {
        object: childNode,
        metadata: { apiName: 'coreNode', displayName: 'Core Node', pluralDisplayName: 'Core Nodes', visibility: 'NORMAL' },
      },
      manyForeignKeyProperty: 'coreId',
    });

    childIr = dumpOntologyFullMetadata();
  }, undefined);

  return { coreIr: coreIr!, childIr: childIr! };
}

test('cross-ontology schema inheritance, defineLink traversal, Multi-Ontology SQL JOIN, and coverage metrics', async (t) => {
  const { coreIr, childIr } = await compileFixtureOntologies();

  // 1. Validation & Model Compilation
  const validation = validateIr(childIr, 'child', 'child.');
  assert.deepEqual(validation.findings.filter((f) => f.level === 'error'), []);
  assert.deepEqual(
    validation.findings.filter((f) => f.code === 'ir-unsupported'),
    [],
    'importedOntology must not emit ir-unsupported warnings',
  );

  const coreModel = fromMakerIr(coreIr, { id: 'core', displayName: 'Core Ontology', description: 'Core' });
  const childModel = fromMakerIr(childIr, { id: 'child', displayName: 'Child Ontology', description: 'Child' });

  // Local objectTypes stay strictly local while imported metadata is preserved separately
  assert.deepEqual(Object.keys(coreModel.objectTypes), ['core.CoreNode']);
  assert.deepEqual(Object.keys(childModel.objectTypes), ['child.ChildNode']);
  assert.ok(childModel.importedEntities?.sharedPropertyTypes['core.extTag']);
  assert.ok(childModel.importedEntities?.interfaceTypes['core.CoreEntity']);
  assert.ok(childModel.importedEntities?.objectTypes['core.CoreNode']);
  assert.ok(childModel.crossOntologyLinks?.some((l) => l.apiName === 'coreNode' && l.targetType === 'core.CoreNode' && l.direction === 'outbound'));

  // Inherited interface hierarchy propagates child.ChildNode to core.CoreEntity
  const inheritedParentIface = childModel.interfaces?.find((i) => i.id === 'core.CoreEntity');
  assert.ok(inheritedParentIface, 'imported parent interface should exist in child model');
  assert.ok(inheritedParentIface.implementingTypes?.includes('child.ChildNode'));

  // 2. Mount both stores + seed distinct rows per ontology
  const token = 'cross-ontology-test-token-32-chars-ok';
  const dir = mkdtempSync(path.join(os.tmpdir(), 'osdk-cross-ontology-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  new OntologyStore(coreModel, dir).replaceAll({
    'core.CoreNode': [
      { id: 'k1', title: 'Core Alpha', extTag: 'alpha-tag' },
      { id: 'k2', title: 'Core Beta', extTag: 'beta-tag' },
    ],
  });
  new OntologyStore(childModel, dir).replaceAll({
    'child.ChildNode': [
      { id: 'c1', localLabel: 'Child One', extTag: 'alpha-tag', coreId: 'k1' },
      { id: 'c2', localLabel: 'Child Two', extTag: 'beta-tag', coreId: 'k2' },
    ],
  });

  const server = await startOsdkServer({ models: [coreModel, childModel], dataDir: dir, token, seed: false });
  t.after(() => server.close());

  const api = async (pathname: string, init?: RequestInit) => {
    const res = await fetch(new URL(pathname, server.url), {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...init?.headers,
      },
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : undefined };
  };

  // Inherited interface & SPT fullMetadata + interface object listing
  const fullMeta = await api('/api/v2/ontologies/child/objectTypes/child.ChildNode/fullMetadata');
  assert.equal(fullMeta.status, 200);
  assert.ok(fullMeta.json.implementsInterfaces.includes('child.ChildIface'));
  assert.ok(fullMeta.json.implementsInterfaces.includes('core.CoreEntity'));
  assert.equal(fullMeta.json.sharedPropertyTypeMapping['core.extTag'], 'extTag');

  const ifaceObjects = await api('/api/v2/ontologies/child/interfaces/core.CoreEntity');
  assert.equal(ifaceObjects.status, 200);
  assert.equal(ifaceObjects.json.data.length, 2);

  // 3. REST cross-ontology link traversal (list & get)
  const listed = await api('/api/v2/ontologies/child/objects/child.ChildNode/c1/links/coreNode');
  assert.equal(listed.status, 200);
  assert.equal(listed.json.data.length, 1);
  assert.equal(listed.json.data[0].__apiName, 'core.CoreNode');
  assert.equal(listed.json.data[0].__primaryKey, 'k1');
  assert.equal(listed.json.data[0].title, 'Core Alpha');
  assert.match(listed.json.data[0].__rid, /^ri\.phonograph2-objects\.yataverse\.object\.core\.core\.CoreNode\./);

  const single = await api('/api/v2/ontologies/child/objects/child.ChildNode/c2/links/coreNode/k2');
  assert.equal(single.status, 200);
  assert.equal(single.json.id, 'k2');
  assert.equal(single.json.title, 'Core Beta');

  // 4. ObjectSet searchAround + filter across stores
  const searchAround = await api('/api/v2/ontologies/child/objectSets/loadObjects', {
    method: 'POST',
    body: JSON.stringify({
      objectSet: {
        type: 'filter',
        objectSet: {
          type: 'searchAround',
          objectSet: {
            type: 'filter',
            objectSet: { type: 'base', objectType: 'child.ChildNode' },
            where: { type: 'eq', field: 'id', value: 'c1' },
          },
          link: 'coreNode',
        },
        where: { type: 'eq', field: 'title', value: 'Core Alpha' },
      },
    }),
  });
  assert.equal(searchAround.status, 200);
  assert.equal(searchAround.json.data.length, 1);
  assert.equal(searchAround.json.data[0].id, 'k1');
  assert.equal(searchAround.json.data[0].extTag, 'alpha-tag');

  // 5. Multi-Ontology SQL JOIN + cross-ontology link relation table
  const runOntologySql = async (query: string) => {
    const res = await fetch(new URL('/api/v2/sqlQueries/executeOntology?preview=true', server.url), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query }),
    });
    assert.equal(res.status, 200);
    return decodeArrowIpcStream(new Uint8Array(await res.arrayBuffer())).rows;
  };
  const joinedRows = await runOntologySql(
    `SELECT c.id AS child_id, k.id AS core_id, k.title AS core_title
     FROM "child.ChildNode" c
     JOIN "core.CoreNode" k ON c.coreId = k.id
     ORDER BY c.id`,
  );
  assert.deepEqual(joinedRows, [
    { child_id: 'c1', core_id: 'k1', core_title: 'Core Alpha' },
    { child_id: 'c2', core_id: 'k2', core_title: 'Core Beta' },
  ]);

  const relRows = await runOntologySql(
    `SELECT * FROM "ri.ontology.yataverse.link-type.child.child-to-core" ORDER BY "core.CoreNode_source"`,
  );
  assert.equal(relRows.length, 2);

  // 6. Opt-in Cross-Ontology Coverage on /api/v2/ontologies
  const defaultList = await api('/api/v2/ontologies');
  assert.equal(defaultList.status, 200);
  assert.equal(defaultList.json.crossOntologyCoverage, undefined);

  const covList = await api('/api/v2/ontologies?includeCrossOntologyCoverage=true');
  assert.equal(covList.status, 200);
  assert.equal(covList.json.crossOntologyCoverage.crossOntologyLinksTotal, 1);
  assert.equal(covList.json.crossOntologyCoverage.resolvedCrossOntologyLinks, 1);
  assert.equal(covList.json.crossOntologyCoverage.crossOntologyLinkResolutionRate, 1);
  assert.ok(covList.json.crossOntologyCoverage.crossOntologyInheritanceCount >= 2);
});

test('unmounted target ontology fails closed with 404 on link traversal and searchAround', async (t) => {
  const { childIr } = await compileFixtureOntologies();
  const childModel = fromMakerIr(childIr, { id: 'child', displayName: 'Child', description: 'Child' });

  const unmountedCov = computeCrossOntologyCoverage([childModel]);
  assert.equal(unmountedCov.crossOntologyLinksTotal, 1);
  assert.equal(unmountedCov.resolvedCrossOntologyLinks, 0);
  assert.equal(unmountedCov.crossOntologyLinkResolutionRate, 0);

  const token = 'cross-ontology-fail-closed-32chars';
  const dir = mkdtempSync(path.join(os.tmpdir(), 'osdk-cross-unmounted-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  new OntologyStore(childModel, dir).replaceAll({
    'child.ChildNode': [{ id: 'c1', localLabel: 'Orphan Child', extTag: 't', coreId: 'k1' }],
  });

  const server = await startOsdkServer({ models: [childModel], dataDir: dir, token, seed: false });
  t.after(() => server.close());

  const listed = await fetch(new URL('/api/v2/ontologies/child/objects/child.ChildNode/c1/links/coreNode', server.url), {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(listed.status, 404);

  const sa = await fetch(new URL('/api/v2/ontologies/child/objectSets/loadObjects', server.url), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      objectSet: {
        type: 'searchAround',
        objectSet: {
          type: 'filter',
          objectSet: { type: 'base', objectType: 'child.ChildNode' },
          where: { type: 'eq', field: 'id', value: 'missing-row' },
        },
        link: 'coreNode',
      },
    }),
  });
  assert.equal(sa.status, 404);
});
