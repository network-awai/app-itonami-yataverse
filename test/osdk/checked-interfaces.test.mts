import assert from 'node:assert/strict';
import test from 'node:test';
import { withCheckedInterfaces } from '../../src/osdk/interface-subscriptions.mts';

const part = { type: 'interface', apiName: 'ops.test.Part' };
const key = 'ops.test.quantity';
const schema = (second: string) => ({
  interfaceTypes: {
    [part.apiName]: {
      apiName: part.apiName, rid: 'part', allPropertiesV2: {
        ['ops.test.' + key]: {}, [second]: {}, 'other.quantity': {},
      },
    },
  },
});
const ambiguous = { name: 'AmbiguousInterfaceProperty', property: key };

for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
  test(pkg + ' checks existing generated keys before an interface request', async () => {
    const sdk = await import(pkg);
    let auth = 0;
    const raw = sdk.createClient('https://example.invalid', 'ri.ontology.main.ontology.test', async () => {
      auth++;
      throw new Error('Unexpected authentication');
    });
    const client = withCheckedInterfaces(raw, schema(key));
    const base = client(part);
    const set = base.union(base.where({ quantity: 'valid' }));
    assert.ok(sdk.isObjectSet(set));
    assert.equal(sdk.getWireObjectSet(set).type, 'union');
    assert.ok(sdk.isObjectSet(raw(part).where({ [key]: 1 })));
    assert.ok(sdk.isObjectSet(client({ type: 'object', apiName: 'Part' }).where({ [key]: 1 })));
    assert.throws(() => set.where({ $and: [{ $not: { $or: [{ [key]: 1 }] } }] }), ambiguous);
    assert.throws(() => set.nearestNeighbors([1], 1, key), ambiguous);
    assert.throws(() => withCheckedInterfaces(raw, schema('quantity'))(part).where({ quantity: 1 }),
      { name: ambiguous.name, property: 'quantity' });
    assert.throws(() => withCheckedInterfaces(raw, { interfaceTypes: {} })(part), { name: 'InterfaceMetadataMissing' });
    assert.throws(() => client({ ...part, internalDoNotUseMetadata: { rid: 'different' } }),
      { name: 'InterfaceMetadataMissing' });
    for (const fields of [undefined, [], [key], ['other.quantity', key]]) {
      await assert.rejects(set.fetchPage({ $select: fields }), ambiguous);
    }
    await assert.rejects(set.fetchPage({ $select: ['quantity'], $orderBy: { [key]: 'asc' } }), ambiguous);
    assert.equal((await set.fetchPageWithErrors()).error.name, ambiguous.name);
    await assert.rejects(set.asyncIter({ $select: [key] }).next(), ambiguous);
    await assert.rejects(set.aggregate({ $groupBy: { [key]: 'exact' }, $select: { $count: 'unordered' } }), ambiguous);
    await assert.rejects(set.aggregate({ $select: { [key + ':avg']: 'unordered' } }), ambiguous);
    const errors: unknown[] = [];
    const listener = { onError: (event: unknown) => errors.push(event) };
    const cancelled = set.subscribe(listener, { properties: [key] });
    await Promise.all([cancelled.unsubscribe(), cancelled.unsubscribe()]);
    assert.deepEqual(errors, []);
    for (const properties of [undefined, [], [key]]) {
      const sub = set.subscribe(listener, { properties });
      await Promise.resolve();
      assert.deepEqual(errors.splice(0), [{ subscriptionClosed: true, error: [{ error: ambiguous.name, args: [] }] }]);
      await sub.unsubscribe();
    }
    assert.equal(auth, 0);
  });
}
