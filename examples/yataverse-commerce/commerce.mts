import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type Stripe from 'stripe';

export const terms = {
  planId: 'retention-r1', label: 'Yataverse Retention',
  retentionGrade: 'R1', independentCopies: 0, availability: 'test',
  description: 'Fixed-term operator retention. The quote states the reserved capacity and retention period.',
};

export const testPrice = {
  priceVersionId: 'r1-usd-test-v1', planId: terms.planId, currency: 'usd',
  capacityUnitBytes: '1073741824', termUnitDays: 30, unitAmountMinor: 25,
  minimumMinor: 100, status: 'test', effectiveFrom: '2026-12-03T00:00:00Z',
};

type QuoteInput = {
  accountRef: string;
  subjectCommitment: string;
  reservedBytes: string;
  termDays: number;
};

type Order = QuoteInput & {
  orderId: string;
  priceVersionId: string;
  amountMinor: number;
  currency: string;
  createdAt: string;
  expiresAt: number;
  sessionId?: string;
  checkoutUrl?: string;
  paymentRef?: string;
  refundedMinor?: number;
  reconciledAt?: string;
  status: 'quoted' | 'checkout_open' | 'paid_pending_retention' | 'payment_failed' | 'expired' | 'partially_refunded' | 'refunded' | 'disputed' | 'chargeback';
};

export function makeQuote(input: QuoteInput, now = new Date()): Order {
  const { accountRef, subjectCommitment, reservedBytes, termDays } = input;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(accountRef) || !/^[a-f0-9]{64}$/.test(subjectCommitment)
      || !/^[1-9][0-9]{0,15}$/.test(reservedBytes) || !Number.isInteger(termDays) || termDays < 1 || termDays > 365) {
    throw new Error('Invalid quote inputs');
  }
  const numerator = BigInt(reservedBytes) * BigInt(termDays) * BigInt(testPrice.unitAmountMinor);
  const denominator = BigInt(testPrice.capacityUnitBytes) * BigInt(testPrice.termUnitDays);
  const amountMinor = Math.max(testPrice.minimumMinor, Number((numerator + denominator - 1n) / denominator));
  if (amountMinor > 99_999_999) throw new Error('Quote exceeds Stripe amount limit');
  return {
    accountRef, subjectCommitment, reservedBytes, termDays, orderId: randomUUID(), priceVersionId: testPrice.priceVersionId,
    amountMinor, currency: testPrice.currency, createdAt: now.toISOString(),
    expiresAt: Math.floor(now.getTime() / 1000) + 3600, status: 'quoted',
  };
}

export function openLedger(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, session_id TEXT UNIQUE, payload TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY) STRICT;
  `);
  const byId = db.prepare('SELECT payload FROM orders WHERE id = ?');
  const bySession = db.prepare('SELECT payload FROM orders WHERE session_id = ?');
  const insert = db.prepare('INSERT INTO orders (id, payload) VALUES (?, ?)');
  const save = db.prepare('UPDATE orders SET session_id = ?, payload = ? WHERE id = ?');
  const event = db.prepare('INSERT OR IGNORE INTO events VALUES (?)');
  const decode = (row: Record<string, unknown> | undefined): Order | undefined =>
    row ? JSON.parse(String(row.payload)) : undefined;
  function update(order: Order) {
    save.run(order.sessionId ?? null, JSON.stringify(order), order.orderId);
  }
  return {
    close: () => db.close(),
    get: (id: string) => decode(byId.get(id)),
    findSession: (id: string) => decode(bySession.get(id)),
    all: () => db.prepare('SELECT payload FROM orders ORDER BY id').all().map(row => decode(row)!),
    add: (order: Order) => insert.run(order.orderId, JSON.stringify(order)),
    bind(order: Order, session: Stripe.Checkout.Session) {
      // Concurrent retries can return the same session; only the first bind writes.
      const bound = { ...order, sessionId: session.id, checkoutUrl: session.url ?? undefined, status: 'checkout_open' as const };
      db.prepare('UPDATE orders SET session_id = ?, payload = ? WHERE id = ? AND session_id IS NULL')
        .run(session.id, JSON.stringify(bound), order.orderId);
      const current = decode(byId.get(order.orderId));
      if (current?.sessionId !== session.id) throw new Error('Order already linked to a different Checkout Session');
      return current;
    },
    observe(eventId: string, order: Order) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const fresh = event.run(eventId).changes === 1;
        if (fresh) update(order);
        db.exec('COMMIT');
        return fresh;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export function checkoutParams(order: Order, returnOrigin: string): Stripe.Checkout.SessionCreateParams {
  const origin = new URL(returnOrigin);
  if (origin.protocol !== 'https:' || origin.origin !== returnOrigin) throw new Error('Expected an HTTPS return origin');
  return {
    mode: 'payment',
    integration_identifier: 'yataverse-retention-qxmabkfp',
    adaptive_pricing: { enabled: false },
    client_reference_id: order.orderId,
    expires_at: order.expiresAt,
    success_url: origin.href,
    cancel_url: origin.href,
    line_items: [{ quantity: 1, price_data: { currency: order.currency, unit_amount: order.amountMinor,
      product_data: { name: terms.label, description: `Reserved capacity: ${order.reservedBytes} bytes. Term: ${order.termDays} days.` } } }],
  };
}

type Ledger = ReturnType<typeof openLedger>;

export async function createCheckout(stripe: Stripe, ledger: Ledger, order: Order, returnOrigin: string) {
  if (order.sessionId) return order;
  if (order.expiresAt - Date.now() / 1000 < 1800) throw new Error('Quote is too close to expiry; issue a new quote');
  const session = await stripe.checkout.sessions.create(checkoutParams(order, returnOrigin),
    { idempotencyKey: `yataverse-retention:${order.orderId}` });
  if (session.livemode || !session.url) throw new Error('Expected test Checkout');
  return ledger.bind(order, session);
}

const checkoutEvents = new Set([
  'checkout.session.completed', 'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed', 'checkout.session.expired',
]);
const chargeEvents = new Set(['charge.refunded', 'charge.dispute.created', 'charge.dispute.closed']);

export async function reconcile(stripe: Stripe, ledger: Ledger, event: Stripe.Event) {
  if (event.livemode) throw new Error('Live events are disabled');
  let sessionId: string;
  if (checkoutEvents.has(event.type)) {
    sessionId = (event.data.object as Stripe.Checkout.Session).id;
  } else if (chargeEvents.has(event.type)) {
    const intent = (event.data.object as Stripe.Charge | Stripe.Dispute).payment_intent;
    if (typeof intent !== 'string') return 'ignored';
    const sessions = await stripe.checkout.sessions.list({ payment_intent: intent, limit: 2 });
    if (sessions.data.length !== 1) return 'ignored';
    sessionId = sessions.data[0].id;
  } else {
    return 'ignored';
  }

  const order = ledger.findSession(sessionId);
  if (!order && !checkoutEvents.has(event.type)) return 'ignored';
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge'] });
  if (!order) {
    // Stripe can send an event just before the creator commits the session ID.
    const pending = session.client_reference_id && ledger.get(session.client_reference_id);
    if (pending && !pending.sessionId) throw new Error('Checkout binding is pending; retry event');
    return 'ignored';
  }
  if (session.livemode || session.mode !== 'payment' || session.client_reference_id !== order.orderId
      || session.amount_total !== order.amountMinor || session.currency !== order.currency) {
    throw new Error('Checkout does not match the recorded quote');
  }
  const payment = typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const charge = payment && typeof payment.latest_charge === 'object' ? payment.latest_charge : null;
  const refundedMinor = charge?.amount_refunded ?? 0;
  const disputes = payment && (charge?.disputed || event.type.startsWith('charge.dispute.'))
    ? await stripe.disputes.list({ payment_intent: payment.id, limit: 100 }) : null;
  let status = order.status;
  if (disputes?.data.some(dispute => dispute.status === 'lost')) status = 'chargeback';
  else if (disputes?.has_more || disputes?.data.some(dispute => !['won', 'warning_closed'].includes(dispute.status))
      || (charge?.disputed && !disputes?.data.length)) status = 'disputed';
  else if (charge?.refunded) status = 'refunded';
  else if (refundedMinor > 0) status = 'partially_refunded';
  else if (session.payment_status === 'paid') status = 'paid_pending_retention';
  else if (session.status === 'expired') status = 'expired';
  else if (event.type === 'checkout.session.async_payment_failed') status = 'payment_failed';

  const observed = {
    ...order, status, refundedMinor, reconciledAt: new Date().toISOString(),
    paymentRef: session.payment_status === 'paid' ? payment?.id : order.paymentRef,
  };
  return ledger.observe(event.id, observed) ? status : 'duplicate';
}

export function ledgerRows(ledger: Ledger) {
  const rows: Record<string, Array<Record<string, string | number>>> = {
    StoragePlan: [terms], StoragePriceVersion: [testPrice], StorageRetentionEvidence: [],
    StorageUsage: [], StorageCost: [], StorageLease: [], StorageInvoice: [], StoragePaymentSettlement: [],
  };
  for (const order of ledger.all()) {
    rows.StorageLease.push({
      leaseId: order.orderId, priceVersionId: order.priceVersionId, accountRef: order.accountRef,
      subjectCommitment: order.subjectCommitment, reservedBytes: order.reservedBytes, termDays: order.termDays,
      status: order.status,
    });
    rows.StorageInvoice.push({
      invoiceId: order.orderId, leaseId: order.orderId, currency: order.currency, amountMinor: order.amountMinor,
      status: order.status, issuedAt: order.createdAt,
    });
    if (order.paymentRef) {
      rows.StoragePaymentSettlement.push({
        settlementId: order.paymentRef, invoiceId: order.orderId, rail: 'stripe-test', externalRef: order.paymentRef,
        kind: 'payment', currency: order.currency, amountMinor: order.amountMinor, status: order.status, observedAt: order.reconciledAt!,
      });
      if (order.refundedMinor) rows.StoragePaymentSettlement.push({
        settlementId: order.paymentRef + '-refund-total', invoiceId: order.orderId, rail: 'stripe-test',
        externalRef: order.paymentRef, kind: 'refund_total', currency: order.currency, amountMinor: order.refundedMinor,
        status: order.status, observedAt: order.reconciledAt!,
      });
    }
  }
  return rows;
}
