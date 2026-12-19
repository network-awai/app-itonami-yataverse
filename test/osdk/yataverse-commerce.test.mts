import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type Stripe from 'stripe';
import { makeQuote, openLedger, createCheckout, ledgerRows, reconcile } from '../../examples/yataverse-commerce/commerce.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

test('Stripe test reconciliation survives retries and is readable through the OSDK API', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'yataverse-commerce-'));
  let orderStatus = 'open';
  let paymentStatus = 'unpaid';
  let refunded = 0;
  let disputed = false;
  let disputeStatus = 'needs_response';
  const order = makeQuote({ accountRef: 'test-customer', subjectCommitment: 'a'.repeat(64),
    reservedBytes: String(5 * 2 ** 30), termDays: 30 });
  assert.equal(order.amountMinor, 125);
  const session = () => ({ id: 'cs_test_example', url: 'https://checkout.stripe.com/test', livemode: false,
    mode: 'payment', status: orderStatus, payment_status: paymentStatus, amount_total: order.amountMinor,
    currency: 'usd', client_reference_id: order.orderId,
    payment_intent: paymentStatus === 'paid' ? { id: 'pi_example',
      latest_charge: { amount_refunded: refunded, refunded: refunded === order.amountMinor, disputed } } : null });
  const stripe = { disputes: { async list() { return { data: [{ status: disputeStatus }] }; } }, checkout: { sessions: {
    async create(params, options) {
      assert.equal(params.line_items[0].price_data.unit_amount, 125);
      assert.equal(params.client_reference_id, order.orderId);
      assert.equal(options.idempotencyKey, 'yataverse-retention:' + order.orderId);
      assert.doesNotMatch(JSON.stringify(params), /backblaze|\bb2\b|aaaaa/i);
      return session();
    },
    async retrieve(id) {
      assert.equal(id, session().id);
      return session();
    },
    async list() { return { data: [session()] }; },
  } } } as unknown as Stripe;
  const file = join(directory, 'ledger.db');
  const ledger = openLedger(file);
  ledger.add(order);
  const bound = await createCheckout(stripe, ledger, order, 'https://yataverse.com');
  assert.equal(bound.sessionId, session().id);
  ledger.close();
  const reopened = openLedger(file);
  t.after(() => reopened.close());
  const event = (id: string, type: string, data = session()) =>
    ({ id, type, livemode: false, data: { object: data } } as unknown as Stripe.Event);
  orderStatus = 'complete';
  assert.equal(await reconcile(stripe, reopened, event('evt_1', 'checkout.session.completed')), 'checkout_open');
  paymentStatus = 'paid';
  assert.equal(await reconcile(stripe, reopened, event('evt_2', 'checkout.session.async_payment_succeeded')), 'paid_pending_retention');
  assert.equal(await reconcile(stripe, reopened, event('evt_2', 'checkout.session.async_payment_succeeded')), 'duplicate');
  refunded = 50;
  assert.equal(await reconcile(stripe, reopened, event('evt_3', 'charge.refunded',
    { ...session(), payment_intent: 'pi_example' })), 'partially_refunded');
  assert.equal(await reconcile(stripe, reopened, event('evt_4', 'checkout.session.completed')), 'partially_refunded');

  disputed = true;
  const dispute = { ...session(), payment_intent: 'pi_example' };
  assert.equal(await reconcile(stripe, reopened, event('evt_5', 'charge.dispute.created', dispute)), 'disputed');
  disputeStatus = 'won';
  assert.equal(await reconcile(stripe, reopened, event('evt_6', 'charge.dispute.closed', dispute)), 'partially_refunded');

  const model = JSON.parse(await readFile(new URL('../../examples/yataverse-commerce/model.json', import.meta.url), 'utf8'));
  const store = new OntologyStore(model, directory);
  store.replaceAll(ledgerRows(reopened));
  const server = await startOsdkServer({ models: [model], dataDir: directory, token: 'test-only-token-of-at-least-32-characters', seed: false });
  t.after(() => server.close());
  const url = new URL(`/api/v2/ontologies/${model.id}/objects/StoragePaymentSettlement`, server.url);
  const response = await fetch(url, { headers: { authorization: 'Bearer test-only-token-of-at-least-32-characters' } });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.deepEqual(data.map(row => row.amountMinor).sort((a, b) => a - b), [50, 125]);
});
