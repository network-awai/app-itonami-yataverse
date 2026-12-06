# Yataverse Storage Commerce

AWAI Network, L.L.C. is the direct merchant for the managed storage offer. The initial product is a prepaid fixed-term retention reservation. A quote freezes reserved capacity, term, retention grade, currency and price version. The pricing unit is one GiB for 30 days. The test formula is the larger of a minimum and the rounded-up amount proportional to bytes × days. The example rate is USD 0.25 per GiB per 30 days, with a USD 1.00 floor. These amounts are test fixtures.

The customer sees the capacity, term, single operator retention, verification status and price. The hosting and storage provider names are confined to operational records. Quotes sell reserved logical capacity. Internal costs use physical stored bytes, retention time, write and read requests, egress, verification traffic, Stripe fees, refunds and support. Record actual costs by currency before calculating a contribution margin. The paid product is for a time-bound retention commitment with evidence. Later offers can add independently verified copies and separately metered transfer. The Awai EN settlement and YATA collateral design remains a separate provider-payment rail.

## Test integration

Use Node.js 22.18 or later. Run commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm osdk:compile:check yataverse-commerce
node --test test/osdk/yataverse-commerce.test.mts
```

Set `YATAVERSE_COMMERCE_DB` to a SQLite file in a private persistent directory. The operator runner offers these commands.

- `node examples/yataverse-commerce/run.mts quote ACCOUNT_REF SUBJECT_SHA256 BYTES TERM_DAYS` writes an immutable input and amount into the ledger. Use an opaque account reference and a subject commitment.
- `node examples/yataverse-commerce/run.mts checkout ORDER_ID` creates an expiring Stripe Checkout Session with a stable idempotency key and a locally recorded session ID. Configure `YATAVERSE_STRIPE_TEST_KEY`, `YATAVERSE_STRIPE_TEST_ACCOUNT`, and `YATAVERSE_CHECKOUT_RETURN_ORIGIN` in the process environment. The server verifies the Stripe account identity.
- `node examples/yataverse-commerce/run.mts webhook 8786` accepts Stripe events on loopback. Set the same Stripe credentials and `YATAVERSE_STRIPE_WEBHOOK_SECRET` from the test event forwarder. Forward only `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, and `charge.dispute.closed`. The handler verifies the raw request signature, retrieves Stripe's current state and commits event deduplication and order reconciliation in one transaction. Run one webhook consumer per ledger.
- `node examples/yataverse-commerce/run.mts osdk PRIVATE_EXPORT_DIR` projects the current ledger into a local read-only OSDK server at an ephemeral loopback URL. Set a strong `YATAVERSE_COMMERCE_OSDK_TOKEN` of at least 32 characters. Restart the export to take a new snapshot. Treat the ledger and the export as private.

The OSDK model connects plan → price version → lease → invoice → settlement. Evidence, usage and cost are linked to the lease and remain empty until there are corresponding inputs. `StorageInvoice` is an internal billing record for the quote and settlement, not a Stripe Invoice. Stripe's payment and refund state is projected without exporting card details, email addresses, Checkout URLs, API keys, raw events or webhook secrets.

## Production handoff

The test runner refuses live keys. Before customer traffic, verify that the retention service can issue and validate the promised R1 lease for a real inventory and monitor expiry or degradation. A paid order enters `paid_pending_retention`. A future fulfillment worker can activate it only after a matching signed, current verifier result covers the full paid term. Define the recovery and refund policy for failed fulfillment and run that case end to end.

Approve the commercial price schedule, customer terms, launch currency, and required tax settings before enabling live Checkout. Production also needs an authenticated quote origin, a private persistent ledger with tested restore, and a publicly reachable signed webhook endpoint on the payment service. Keep the customer UI and credentials separate. No live product, price, secret, route or webhook deployment is needed for the test runner.

[Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment) · [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests)
