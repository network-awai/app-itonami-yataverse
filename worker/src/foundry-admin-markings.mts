import { page } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { nonempty, readAdminView, record, strings, type AdminPrincipal } from './foundry-admin-view.mts';

const routes = {
  '/api/v2/admin/markings': 'markings',
  '/api/v2/admin/markingCategories': 'categories',
  '/api/v2/admin/cbacBanner': 'banner',
  '/api/v2/admin/cbacMarkingRestrictions': 'restrictions',
} as const;
type MarkingRoute = (typeof routes)[keyof typeof routes];
type DisplayType = 'BANNER_LINE' | 'PORTION_MARKING';

export function adminMarkingRoute(path: string): MarkingRoute | undefined {
  return Object.hasOwn(routes, path) ? routes[path as keyof typeof routes] : undefined;
}

export function adminMarkingPermissionError(route: MarkingRoute) {
  if (route === 'banner') return 'GetCbacBannerPermissionDenied';
  if (route === 'restrictions') return 'GetCbacMarkingRestrictionInfoPermissionDenied';
  return 'PermissionDenied';
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Invalid marking directory list');
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid marking directory string');
  return value;
}

function fields<T extends string>(row: Record<string, unknown>, names: readonly T[]) {
  return Object.fromEntries(names.filter(name => row[name] !== undefined).map(name => [name, text(row[name])])) as Partial<Record<T, string>>;
}

function enumValue<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) throw new Error('Invalid marking directory enum');
  return value as T;
}

function metadata(row: Record<string, unknown>) {
  if (typeof row.deleted !== 'boolean') throw new Error('Invalid marking status');
  return { id: nonempty(row.id), name: nonempty(row.name), deleted: row.deleted, createdTime: nonempty(row.createdTime) };
}

function category(value: unknown) {
  const row = record(value);
  return {
    ...metadata(row), ...fields(row, ['priority', 'createdBy']), description: text(row.description),
    categoryType: enumValue(row.categoryType, ['CONJUNCTIVE', 'DISJUNCTIVE']),
    markingType: enumValue(row.markingType, ['MANDATORY', 'CBAC']),
    markings: strings(row.markings).map(nonempty),
  };
}

function marking(value: unknown) {
  const row = record(value);
  const prominence = row.prominence === undefined ? {} : { prominence: enumValue(row.prominence, ['COMMON', 'UNCOMMON']) };
  return {
    ...metadata(row), ...fields(row, ['description', 'organization', 'priority', 'createdBy']), ...prominence,
    categoryId: nonempty(row.categoryId),
  };
}

function byId<T extends { id: string }>(items: T[]): Map<string, T> {
  const map = new Map(items.map(item => [item.id, item]));
  if (map.size !== items.length) throw new Error('Duplicate marking directory identifier');
  return map;
}

function color(value: unknown): string {
  const result = text(value);
  if (!/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(result)) throw new Error('Invalid classification color');
  return result;
}

function classificationPolicy(value: unknown, known: ReadonlyMap<string, string>) {
  const policy = record(value);
  const ids = (read: unknown) => {
    const result = strings(read);
    if (result.some(id => !known.has(id))) throw new Error('Unknown classification marking in policy');
    return [...new Set(result)].sort();
  };
  const implications = new Map(Object.entries(record(policy.implications)).map(([from, targets]) => {
    if (!known.has(from)) throw new Error('Unknown classification implication');
    return [from, ids(targets)];
  }));
  const restrictions = list(policy.restrictions).map(input => {
    const rule = record(input);
    const requireAny = list(rule.requireAny).map(ids);
    if (requireAny.some(group => !group.length)) throw new Error('Empty classification requirement');
    return { whenAll: ids(rule.whenAll), disallow: ids(rule.disallow), requireAny };
  });
  const banners = new Map(Object.entries(record(policy.banners)).map(([mode, input]) => {
    const displayType = enumValue(mode, ['BANNER_LINE', 'PORTION_MARKING']);
    const layout = record(input);
    const declared = new Set<string>();
    const groups = list(layout.groups).map(entry => {
      const group = record(entry);
      const categoryId = nonempty(group.categoryId);
      const labels = Object.entries(record(group.labels)).map(([id, label]) => {
        if (known.get(id) !== categoryId || declared.has(id)) throw new Error('Invalid classification banner label');
        declared.add(id);
        return { id, label: nonempty(label) };
      });
      return { labels, join: text(group.join), prefix: text(group.prefix ?? ''), suffix: text(group.suffix ?? '') };
    });
    const styles = list(layout.styles).map(entry => {
      const style = record(entry);
      return { whenAll: ids(style.whenAll), textColor: color(style.textColor), backgroundColors: list(style.backgroundColors).map(color) };
    });
    if (styles.some(style => !style.backgroundColors.length)) throw new Error('Missing classification background color');
    return [displayType, { groups, styles, join: text(layout.join), emptyLabel: text(layout.emptyLabel), declared }] as const;
  }));
  return { implications, restrictions, banners };
}

function markingDirectory(value: unknown) {
  const data = record(value);
  const categories = byId(list(data.categories).map(category));
  const markings = byId(list(data.markings).map(marking));
  const known = new Map<string, string>();
  for (const entry of markings.values()) {
    const parent = categories.get(entry.categoryId);
    if (!parent?.markings.includes(entry.id)) throw new Error('Unknown marking category or missing category member');
    if (!entry.deleted && !parent.deleted && parent.markingType === 'CBAC') known.set(entry.id, parent.id);
  }
  for (const entry of categories.values()) {
    if (entry.markings.some(id => markings.get(id)?.categoryId !== entry.id)) throw new Error('Invalid category member');
  }
  const policy = data.cbac === undefined ? undefined : classificationPolicy(data.cbac, known);
  return { categories, markings, known, policy };
}

function argumentError(name: string, parameters: Record<string, unknown> = {}): StoreError {
  return new StoreError(400, 'INVALID_ARGUMENT', name, parameters);
}

function catalogOptions(search: URLSearchParams) {
  const includeDeleted = search.get('includeDeleted');
  if (includeDeleted !== null && includeDeleted !== 'true' && includeDeleted !== 'false') {
    throw argumentError('InvalidIncludeDeleted', { includeDeleted });
  }
  const markingType = search.get('markingType');
  if (markingType !== null && markingType !== 'MANDATORY' && markingType !== 'CBAC') {
    throw argumentError('UnknownMarkingType', { markingType });
  }
  const pageSize = search.has('pageSize') ? Number(search.get('pageSize')) : 100;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw argumentError('InvalidPageSize', { pageSize });
  return { includeDeleted: includeDeleted !== 'false', markingType, pageSize };
}

function reachable(marks: string[], implications: ReadonlyMap<string, string[]>): Set<string> {
  const result = new Set(marks);
  // Set iteration includes newly added entries and terminates even with cyclic implications.
  for (const id of result) for (const target of implications.get(id) ?? []) result.add(target);
  return result;
}

function hasAll(set: ReadonlySet<string>, values: string[]): boolean {
  return values.every(id => set.has(id));
}

function denied(route: MarkingRoute, ids?: string[]): StoreError {
  return new StoreError(403, 'PERMISSION_DENIED', adminMarkingPermissionError(route), ids && { markingIds: ids });
}

function findMissing(route: 'banner' | 'restrictions') {
  return new StoreError(404, 'NOT_FOUND', route === 'banner' ? 'CbacBannerNotFound' : 'CbacMarkingRestrictionsNotFound');
}

function renderBanner(marks: Set<string>, policy: ReturnType<typeof classificationPolicy>, mode: DisplayType) {
  const layout = policy.banners.get(mode);
  const style = layout?.styles.find(item => hasAll(marks, item.whenAll));
  if (!layout || !style || !hasAll(layout.declared, [...marks])) throw findMissing('banner');
  const components = [];
  for (const group of layout.groups) {
    const labels = group.labels.filter(item => marks.has(item.id)).map(item => item.label);
    if (labels.length) components.push(group.prefix + labels.join(group.join) + group.suffix);
  }
  return {
    classificationString: components.length ? components.join(layout.join) : layout.emptyLabel,
    markings: [...marks],
    textColor: style.textColor,
    backgroundColors: style.backgroundColors,
  };
}

function markingRestrictions(
  marks: Set<string>, memberships: string[], directory: ReturnType<typeof markingDirectory>,
  policy: ReturnType<typeof classificationPolicy>, visible: Set<string>,
) {
  const triggered = policy.restrictions.filter(rule => hasAll(marks, rule.whenAll));
  const disallowedMarkings = [...new Set(triggered.flatMap(rule => rule.disallow))].sort();
  const requiredMarkings = [...new Map(triggered.flatMap(rule => rule.requireAny).map(group => [JSON.stringify(group), group])).values()];
  const implied = [...marks].flatMap(id => policy.implications.get(id) ?? []);
  const impliedMarkings = [...reachable(implied, policy.implications)].sort();
  const returned = [...disallowedMarkings, ...requiredMarkings.flat(), ...impliedMarkings];
  if (returned.some(id => !visible.has(directory.known.get(id)!))) throw denied('restrictions', [...marks]);

  const grants = reachable(memberships, policy.implications);
  const disjunctions = new Map<string, boolean>();
  let matchesConjunctive = true;
  for (const id of marks) {
    const categoryId = directory.known.get(id)!;
    if (directory.categories.get(categoryId)?.categoryType === 'DISJUNCTIVE') {
      disjunctions.set(categoryId, Boolean(disjunctions.get(categoryId) || grants.has(id)));
    } else {
      matchesConjunctive &&= grants.has(id);
    }
  }
  return {
    disallowedMarkings, requiredMarkings, impliedMarkings,
    userSatisfiesMarkings: matchesConjunctive && [...disjunctions.values()].every(Boolean),
    isValid: !disallowedMarkings.some(id => marks.has(id)) && requiredMarkings.every(group => group.some(id => marks.has(id))),
  };
}

export function readAdminMarkings(route: MarkingRoute, url: URL, raw: unknown, principal: AdminPrincipal) {
  const { catalog, reader, key } = readAdminView(raw, principal, adminMarkingPermissionError(route));
  const visible = reader.markingCategories;
  if (!visible) throw denied(route);
  let directory: ReturnType<typeof markingDirectory>;
  try {
    directory = markingDirectory(catalog.markingDirectory);
    if ([...visible].some(id => !directory.categories.has(id))) throw new Error('Unknown visible marking category');
  } catch {
    throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
  }

  if (route === 'markings' || route === 'categories') {
    const options = catalogOptions(url.searchParams);
    const matches = (parent: ReturnType<typeof category>) =>
      visible.has(parent.id) && (!options.markingType || options.markingType === parent.markingType);
    const items = route === 'categories'
      ? [...directory.categories.values()].filter(matches)
      : [...directory.markings.values()].filter(entry => matches(directory.categories.get(entry.categoryId)!));
    const result = items.filter(entry => options.includeDeleted || !entry.deleted).sort((a, b) => a.id.localeCompare(b.id));
    return page(result, options.pageSize, url.searchParams.get('pageToken'), ['admin-markings', route, catalog.revision, key, options]);
  }

  const search = url.searchParams;
  const requested = [...new Set(search.getAll('markingIds').flatMap(value => value ? value.split(',') : []))].sort();
  if (!reader.cbac) throw denied(route, requested);
  if (route === 'restrictions' && (search.getAll('preview').length !== 1 || search.get('preview') !== 'true')) {
    throw argumentError('PreviewModeRequired');
  }
  const { policy, known } = directory;
  if (!policy) throw argumentError('CbacUnavailable');
  const marks = new Set(requested.filter(id => known.has(id)));
  if ([...marks].some(id => !visible.has(known.get(id)!))) throw denied(route, requested);
  if (route === 'banner') {
    const displayType = search.get('displayType') ?? 'PORTION_MARKING';
    if (displayType !== 'PORTION_MARKING' && displayType !== 'BANNER_LINE') {
      throw argumentError('UnknownClassificationBannerDisplayType', { displayType });
    }
    return renderBanner(marks, policy, displayType);
  }
  if (marks.size !== requested.length) throw findMissing('restrictions');
  const current = reader.currentUserId && catalog.users.get(reader.currentUserId);
  if (!current || current.user.status !== 'ACTIVE' || !current.markings) throw denied(route, requested);
  return markingRestrictions(marks, current.markings, directory, policy, visible);
}
