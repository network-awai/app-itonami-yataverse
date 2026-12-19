import type { PublicMediaReference } from '../../src/osdk/media-references.mts';
import { mediaNotFound, typedMediaReferences, validateStagedMedia } from './foundry-media-uploads.mts';
import { actionEdits, editsResponse, relationDirections, validateAction } from '../../src/osdk/actions.mts';
import { attachmentCardinality, isAttachmentRid, rowAttachmentRids } from '../../src/osdk/attachment-values.mts';
import { isPrivateAttachmentRid } from './foundry-private-attachments.mts';
import { isInterfaceLinkRule, type ResolvedLink } from '../../src/osdk/interface-link-actions.mts';
import { isLinkActionRule } from '../../src/osdk/model.mts';
import { planDirectedLink, type LinkEdit } from '../../src/osdk/staged-transaction.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { mergeScenarioChanges } from '../../src/osdk/scenario-merge.mts';
import { OntologyStore, pkKey, StoreError, type Change, type Edit, type PrimaryKey, type Row } from '../../src/osdk/store.mts';
import { isCarLinkEdit, linkEditKey, readCarLink, wireCarLink, type CarLinkEdit } from './foundry-car-link-edits.mts';

type ActionContext = EvalContext['store'];
type Json = Record<string, any>;
type ScenarioChanges = { changes: Change[]; links: CarLinkEdit[] };
type ScenarioMerge = ScenarioChanges & { type: 'applyScenario'; rid: string };
export type PlannedLink = CarLinkEdit & { requestedLink?: { objectType: string; linkType: string } };
type PlannedEdit = Edit | PlannedLink | ScenarioMerge;
const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const MAX_SCENARIO_SOURCES = 20;

export function findCarAction(store: Pick<ActionContext, 'model'>, name: string) {
  if (!Object.hasOwn(store.model.actionTypes, name)) {
    throw new StoreError(404, 'NOT_FOUND', 'ActionTypeNotFound', { actionType: name });
  }
  return store.model.actionTypes[name];
}

/** Stage edits atomically against the verified rows addressed by this request. */
export function stageCarScenarioEdits(
  base: ActionContext, requested: PlannedEdit[], linkContext?: EvalContext, strictLinkDeletes = false,
) {
  const store = new OntologyStore(base.model);
  const initialRows = new Map<string, Map<string, Row>>();
  const loaded = new Set<string>();

  function loadRow(objectType: string, primaryKey: unknown) {
    const type = base.type(objectType);
    const pk = store.primaryKey(objectType, primaryKey);
    const key = pkKey(pk);
    const locator = `${objectType}\0${key}`;
    if (loaded.has(locator)) return;
    loaded.add(locator);
    const row = base.get(objectType, pk);
    if (!row) return;
    let rows = initialRows.get(objectType);
    if (!rows) {
      rows = new Map();
      initialRows.set(objectType, rows);
    }
    // Derived values belong to the CAR projection and are recomputed from the edits.
    rows.set(key, Object.fromEntries(Object.entries(row).filter(([name]) => type.properties[name].dataType.type !== 'any')));
  }

  function normalize(edit: Edit): Edit {
    const objectType = edit.objectType;
    if (edit.type === 'addObject') return { ...edit, row: store.normalizeRow(objectType, edit.row) };
    const primaryKey = store.primaryKey(objectType, edit.primaryKey);
    if (edit.type === 'deleteObject') return { ...edit, primaryKey };
    return { ...edit, primaryKey, values: store.normalizeRow(objectType, edit.values, { partial: true }) };
  }

  function prepareLink(edit: PlannedLink): PlannedLink {
    const { forward } = relationDirections(base.model, edit.relationRid);
    const sourceKey = store.primaryKey(forward.sourceType, edit.sourceKey);
    const targetKey = store.primaryKey(forward.targetType, edit.targetKey);
    loadRow(forward.sourceType, sourceKey);
    loadRow(forward.targetType, targetKey);
    return { ...edit, sourceKey, targetKey };
  }

  const prepared = requested.map(edit => {
    if (edit.type === 'applyScenario') {
      for (const change of edit.changes) loadRow(change.objectType, change.primaryKey);
      return { ...edit, links: edit.links.map(prepareLink) };
    }
    if (isCarLinkEdit(edit)) return prepareLink(edit);
    const pk = edit.type === 'addObject' ? edit.row[base.type(edit.objectType).primaryKey] : edit.primaryKey;
    loadRow(edit.objectType, pk);
    return normalize(edit);
  });
  store.replaceAll(Object.fromEntries([...initialRows].map(([type, rows]) => [type, [...rows.values()]])));
  const edits: Edit[] = [];
  const links = new Map<string, { before: boolean; edit: CarLinkEdit }>();
  const projected: CarLinkEdit[] = [];
  const changes = store.commit(function* (read) {
    const readTarget = (type: string, pk: PrimaryKey) => read(type, store.primaryKey(type, pk));

    function stageLink(input: PlannedLink, requireEndpoints: boolean, merge = false) {
      // Keep request direction for error responses only, never in the stored edit.
      const { requestedLink, ...edit } = input;
      if (!linkContext) throw new Error('Missing CAR link view');
      if (requireEndpoints || edit.type === 'addLink') {
        const { forward } = relationDirections(base.model, edit.relationRid);
        for (const [objectType, primaryKey] of [[forward.sourceType, edit.sourceKey], [forward.targetType, edit.targetKey]] as const) {
          if (!readTarget(objectType, primaryKey)) {
            if (requestedLink) throw new StoreError(404, 'NOT_FOUND', 'LinkedObjectNotFound', requestedLink);
            throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType, primaryKey });
          }
        }
      }
      const key = linkEditKey(edit);
      const pending = links.get(key);
      const before = pending?.before ?? readCarLink(linkContext, edit);
      const present = pending ? pending.edit.type === 'addLink' : before;
      if (merge && present === (edit.type === 'addLink')) return;
      links.set(key, { before, edit });
    }

    // Reprojection reads the FK from the overlaid object. Report the logical
    // edges, but never persist an independent override for the same relation.
    function* stageEdge(input: PlannedLink, strict: boolean, merge = false): Iterable<Edit> {
      const { forward } = relationDirections(base.model, input.relationRid);
      if (!forward.foreignKeyProperty) {
        stageLink(input, strict, merge);
        return;
      }
      const reported: LinkEdit[] = [];
      for (const edit of planDirectedLink(store, read, forward, input.sourceKey, input.targetKey,
        input.type === 'addLink', reported)) {
        if (edit.type !== 'modifyObject') throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkType');
        edits.push(edit);
        yield edit;
      }
      // planDirectedLink reports MANY -> ONE. CAR stores registry A -> B.
      for (const edge of reported) {
        const [a, b] = forward.cardinality === 'ONE'
          ? [edge.bSideObject, edge.aSideObject] : [edge.aSideObject, edge.bSideObject];
        projected.push({ type: edge.type, relationRid: input.relationRid, sourceKey: a.primaryKey, targetKey: b.primaryKey });
      }
    }

    function removeIncidentLinks(objectType: string, key: PrimaryKey) {
      if (!linkContext?.followLink) return;
      const source = base.get(objectType, key);
      for (const link of base.model.links) {
        if (link.sourceType !== objectType || link.foreignKeyProperty) continue;
        const { forward } = relationDirections(base.model, link.linkTypeId);
        if (source) {
          for (const target of linkContext.followLink(link, source)) {
            const peer = target[link.targetKey] as PrimaryKey;
            const [sourceKey, targetKey] = link === forward ? [key, peer] : [peer, key];
            stageLink({ type: 'deleteLink', relationRid: link.linkTypeId, sourceKey, targetKey }, false);
          }
        }
        for (const item of links.values()) {
          const edit = item.edit;
          const endpoint = link === forward ? edit.sourceKey : edit.targetKey;
          if (edit.relationRid === link.linkTypeId && endpoint === key && edit.type === 'addLink') {
            item.edit = { ...edit, type: 'deleteLink' };
          }
        }
      }
    }

    for (const entry of prepared) {
      if (entry.type !== 'applyScenario' && isCarLinkEdit(entry)) {
        yield* stageEdge(entry, strictLinkDeletes);
        continue;
      }
      const planned = entry.type === 'applyScenario' ? mergeScenarioChanges(entry.rid, entry.changes, readTarget) : [entry];
      for (const edit of planned) {
        const next = entry.type === 'applyScenario' ? normalize(edit) : edit;
        if (next.type === 'deleteObject') removeIncidentLinks(next.objectType, next.primaryKey);
        edits.push(next);
        yield next;
      }
      if (entry.type === 'applyScenario') {
        for (const edit of entry.links) yield* stageEdge(edit, false, true);
      }
    }
  }, { persist: false });
  const linkResults = [...links.values()];
  return {
    changes, edits,
    linkEdits: linkResults.map(({ edit }) => edit),
    linkChanges: projected.concat(linkResults.filter(({ before, edit }) => before !== (edit.type === 'addLink')).map(({ edit }) => edit)),
  };
}

export function carScenarioChanges(base: EvalContext, scenarioEdits: Edit[], links: CarLinkEdit[]): ScenarioChanges {
  const { changes, linkChanges } = stageCarScenarioEdits(base.store, [...scenarioEdits, ...links], base);
  const objects = new Map<string, Change>();
  for (const change of changes) {
    const key = `${change.objectType}\0${pkKey(change.primaryKey)}`;
    const earlier = objects.get(key);
    objects.set(key, earlier ? { ...earlier, after: change.after } : change);
  }
  return { changes: [...objects.values()], links: linkChanges };
}

// CAR relations are stored in the registry's A-to-B direction. A single
// interface end acts like a foreign key: replace its previous edge, including
// one added earlier in this same batch, before adding the new edge.
function* planInterfaceEdge(context: EvalContext, edge: ResolvedLink, pending: PlannedEdit[]): Iterable<CarLinkEdit> {
  const { link, type } = edge;
  const relationRid = link.linkTypeId;
  const { forward, reverse } = relationDirections(context.store.model, relationRid);
  if (link !== forward && link !== reverse) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkType');
  const sourceKey = link === forward ? edge.sourceKey : edge.targetKey;
  const targetKey = link === forward ? edge.targetKey : edge.sourceKey;
  if (type === 'addLink' && !forward.foreignKeyProperty) {
    for (const side of [forward, reverse]) {
      const single = context.interfaces?.some(scope => [...scope.links].some(([name, def]) =>
        def.cardinality === 'ONE' && scope.linkMappings.get(name)?.get(side.sourceType)?.includes(side)));
      if (!single) continue;
      const from = side === forward ? sourceKey : targetKey;
      const to = side === forward ? targetKey : sourceKey;
      const row = context.store.get(side.sourceType, from);
      if (!row || !context.followLink) throw new StoreError(404, 'NOT_FOUND', 'LinkedObjectNotFound');
      const previous = new Set(context.followLink(side, row).map(peer => peer[side.targetKey] as PrimaryKey));
      for (const edit of pending) {
        if (edit.type === 'applyScenario' || !isCarLinkEdit(edit) || edit.relationRid !== relationRid) continue;
        if ((side === forward ? edit.sourceKey : edit.targetKey) !== from) continue;
        const key = side === forward ? edit.targetKey : edit.sourceKey;
        if (edit.type === 'addLink') previous.add(key);
        else previous.delete(key);
      }
      for (const key of previous) {
        if (key !== to) yield { type: 'deleteLink', relationRid,
          sourceKey: side === forward ? from : key, targetKey: side === forward ? key : from };
      }
    }
  }
  yield { type, relationRid, sourceKey, targetKey };
}

export async function planCarScenarioAction(
  context: EvalContext, name: string, body: Json, batch: boolean,
  readScenarioChanges: (rid: string) => Promise<ScenarioChanges>,
  canUseAttachment?: (rid: string) => Promise<boolean>,
  registered = false,
  canUseMedia?: (reference: PublicMediaReference) => Promise<boolean>,
  requireEdit?: (edit: Edit | PlannedLink) => void,
) {
  const base = context.store;
  const action = findCarAction(base, name);
  if (action.execution === 'staged' && !registered) {
    throw new StoreError(503, 'UNAVAILABLE', 'StagedActionNotRegistered');
  }
  const options = body.options ?? {};
  if (!record(options) || (options.returnEdits !== undefined && !['NONE', 'ALL', 'ALL_V2_WITH_DELETIONS'].includes(options.returnEdits))
      || (options.mode !== undefined && !['VALIDATE_ONLY', 'VALIDATE_AND_EXECUTE'].includes(options.mode))
      || (batch && options.mode === 'VALIDATE_ONLY')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionOptions');
  }
  if (batch && (!Array.isArray(body.requests) || !body.requests.length || body.requests.length > 20 || !body.requests.every(record))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchSize');
  }
  const requests: Json[] = batch ? body.requests : [body];
  const checked = [];
  const attachments = new Map<string, boolean>();
  for (const [requestIndex, { parameters, overrides }] of requests.entries()) {
    if (parameters !== undefined && !record(parameters)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionParameters');
    for (const [key, { dataType }] of Object.entries(action.parameters)) {
      if (canUseMedia) {
        for (const reference of typedMediaReferences(dataType, parameters?.[key])) {
          if (!await canUseMedia(reference)) throw mediaNotFound();
        }
      }
      const cardinality = attachmentCardinality(dataType);
      if (!cardinality) continue;
      const value = parameters?.[key];
      const values = cardinality === 'multiple' ? (Array.isArray(value) ? value : []) : [value];
      for (const rid of values) {
        if (isAttachmentRid(rid) && !attachments.has(rid)) {
          attachments.set(rid, await canUseAttachment?.(rid) ?? false);
        }
      }
    }
    const item = validateAction(base, action, parameters ?? {}, rid => attachments.get(rid) === true, overrides, context.interfaces);
    const { validation } = item;
    if (validation.result === 'INVALID' && (batch || (options.mode !== 'VALIDATE_ONLY'
        && Object.values(validation.parameters).some(param => param.evaluatedConstraints.some(constraint => constraint.type === 'oneOf'))))) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'ActionValidationFailed', {
        actionType: name, ...(batch ? { requestIndex } : { validation }),
      });
    }
    checked.push(item);
  }
  const validation = checked[0].validation;
  const validationOnly = options.mode === 'VALIDATE_ONLY';
  const mergeRules = action.rules.filter(rule => rule.type === 'applyScenario');
  const validationResult = { output: { validation }, values: checked[0].values, edits: [], changes: [], linkEdits: [] };
  if (validation.result === 'INVALID' || (validationOnly && !mergeRules.length && !action.rules.some(rule => isLinkActionRule(rule) || isInterfaceLinkRule(rule)))) return validationResult;
  const sources = new Map<string, ScenarioChanges>();
  const planned: PlannedEdit[] = [];
  for (const item of checked) {
    const { values } = item;
    for (const rule of mergeRules) {
      const rid = values[rule.scenarioParameter] as string;
      if (sources.has(rid)) continue;
      if (sources.size >= MAX_SCENARIO_SOURCES) throw new StoreError(400, 'INVALID_ARGUMENT', 'TooManyOntologyScenarioSources');
      sources.set(rid, await readScenarioChanges(rid));
    }
    const edits = actionEdits<ScenarioMerge | CarLinkEdit>(action, item, (rule, rid) => [{
      type: 'applyScenario', rid,
      changes: sources.get(rid)!.changes.filter(change => rule.objectTypes.includes(change.objectType)),
      links: sources.get(rid)!.links.filter(edit => rule.linkTypes?.includes(edit.relationRid)),
    }], (rule, params) => ({
      type: rule.type, relationRid: rule.relationRid, sourceKey: params[rule.sourceParameter] as PrimaryKey,
      targetKey: params[rule.targetParameter] as PrimaryKey,
    }), edge => planInterfaceEdge(context, edge, planned));
    for (const edit of edits) planned.push(edit);
  }
  // Inspect every requested rule before staging can collapse edits or discard no-ops.
  if (requireEdit) {
    for (const edit of planned) {
      if (edit.type === 'applyScenario') throw new StoreError(400, 'INVALID_ARGUMENT', 'StagedActionScopeUnsupported');
      requireEdit(edit);
    }
  }
  const { changes, edits, linkEdits, linkChanges } = stageCarScenarioEdits(base, planned, context, true);
  await validateStagedAttachments(base, changes, async rid => attachments.get(rid) ?? await canUseAttachment?.(rid) ?? false);
  if (canUseMedia) await validateStagedMedia(base, changes, canUseMedia);
  if (validationOnly) return validationResult;
  const output = batch ? {} : { validation };
  const details = editsResponse(base.model, changes, options.returnEdits, linkChanges.map(edit => wireCarLink(base.model, edit)));
  return { output: details ? { ...output, edits: details } : output, values: checked[0].values, edits, changes, linkEdits };
}

export async function validateStagedAttachments(base: ActionContext, changes: Change[], canUse?: (rid: string) => Promise<boolean>) {
  for (const change of changes) {
    if (!change.after) continue;
    const type = base.type(change.objectType);
    const previous = new Set(rowAttachmentRids(type, change.before ?? {}));
    for (const rid of rowAttachmentRids(type, change.after)) {
      if (isPrivateAttachmentRid(rid) && !previous.has(rid)
          && !(await canUse?.(rid))) {
        throw new StoreError(404, 'NOT_FOUND', 'AttachmentNotFound', { attachmentRid: rid });
      }
    }
  }
}
