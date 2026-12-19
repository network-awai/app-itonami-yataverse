import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import Stripe from 'stripe';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { createCheckout, ledgerRows, makeQuote, openLedger, reconcile } from './commerce.mts';

process.umask(0o077);

const [command, ...args] = process.argv.slice(2);
const file = process.env.YATAVERSE_COMMERCE_DB;
if (!file) throw new Error('Set YATAVERSE_COMMERCE_DB to a private durable SQLite file');
const ledger = openLedger(file);
let serving = false;
try {
  if (command === 'quote') {
    const [accountRef, subjectCommitment, reservedBytes, termDays] = args;
    const order = makeQuote({ accountRef, subjectCommitment, reservedBytes, termDays: Number(termDays) });
    ledger.add(order);
    console.log(JSON.stringify(order));
  } else if (command === 'osdk') {
    const token = process.env.YATAVERSE_COMMERCE_OSDK_TOKEN;
    const directory = args[0];
    if (!token || !directory) throw new Error('Set YATAVERSE_COMMERCE_OSDK_TOKEN and provide a private export directory');
    const model: OntologyModel = JSON.parse(await readFile(new URL('./model.json', import.meta.url), 'utf8'));
    const store = new OntologyStore(model, directory);
    store.replaceAll(ledgerRows(ledger));
    const server = await startOsdkServer({ models: [model], dataDir: directory, token, seed: false });
    console.log(server.url);
  } else if (command === 'checkout' || command === 'webhook') {
    const key = process.env.YATAVERSE_STRIPE_TEST_KEY;
    const expectedAccount = process.env.YATAVERSE_STRIPE_TEST_ACCOUNT;
    if (!key || !/^(sk|rk)_test_/.test(key) || !expectedAccount) throw new Error('Expected a Stripe test key and account ID');
    const stripe = new Stripe(key);
    const account = await stripe.accounts.retrieve(null);
    if (account.id !== expectedAccount) throw new Error('Stripe account does not match the configured test account');
    if (command === 'checkout') {
      const order = ledger.get(args[0]);
      if (!order) throw new Error('Unknown order');
      const origin = process.env.YATAVERSE_CHECKOUT_RETURN_ORIGIN;
      if (!origin) throw new Error('Set YATAVERSE_CHECKOUT_RETURN_ORIGIN');
      console.log(JSON.stringify(await createCheckout(stripe, ledger, order, origin)));
    } else {
      const secret = process.env.YATAVERSE_STRIPE_WEBHOOK_SECRET;
      if (!secret?.startsWith('whsec_')) throw new Error('Expected a test webhook signing secret');
      let pending = Promise.resolve();
      const server = createServer(async (request, response) => {
        if (request.method !== 'POST' || request.url !== '/stripe/webhook') {
          response.writeHead(404).end();
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        try {
          for await (const chunk of request) {
            bytes += chunk.length;
            if (bytes > 262144) {
              response.writeHead(413).end();
              return;
            }
            chunks.push(chunk);
          }
        } catch {
          response.writeHead(400).end();
          return;
        }
        const signature = request.headers['stripe-signature'];
        let event: Stripe.Event;
        try {
          if (typeof signature !== 'string') throw new Error('Missing signature');
          event = stripe.webhooks.constructEvent(Buffer.concat(chunks), signature, secret);
          if (event.livemode || event.account && event.account !== expectedAccount) throw new Error('Unexpected account or mode');
        } catch {
          response.writeHead(400).end();
          return;
        }
        const result = pending.then(() => reconcile(stripe, ledger, event));
        pending = result.then(() => undefined, () => undefined);
        try {
          await result;
          response.writeHead(204).end();
        } catch {
          response.writeHead(503).end();
        }
      });
      server.listen(Number(args[0] || 8786), '127.0.0.1');
      serving = true;
    }
  } else {
    throw new Error('Expected quote, checkout, webhook, or osdk');
  }
} finally {
  if (!serving) ledger.close();
}
