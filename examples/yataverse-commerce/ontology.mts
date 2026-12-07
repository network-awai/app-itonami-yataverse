import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;
const integer = { type: 'integer' } as const;

const plan = defineObject({
  apiName: 'StoragePlan', displayName: 'Storage plan', pluralDisplayName: 'Storage plans',
  primaryKeyPropertyApiName: 'planId', titlePropertyApiName: 'label',
  properties: { planId: string, label: string, retentionGrade: string, independentCopies: integer, description: string, availability: string },
});
const price = defineObject({
  apiName: 'StoragePriceVersion', displayName: 'Storage price version', pluralDisplayName: 'Storage price versions',
  primaryKeyPropertyApiName: 'priceVersionId', titlePropertyApiName: 'priceVersionId',
  properties: {
    priceVersionId: string, planId: string, currency: string, capacityUnitBytes: string,
    termUnitDays: integer, unitAmountMinor: integer, minimumMinor: integer, status: string, effectiveFrom: string,
  },
});
const lease = defineObject({
  apiName: 'StorageLease', displayName: 'Storage lease', pluralDisplayName: 'Storage leases',
  primaryKeyPropertyApiName: 'leaseId', titlePropertyApiName: 'leaseId',
  properties: { leaseId: string, priceVersionId: string, accountRef: string, subjectCommitment: string,
    reservedBytes: string, termDays: integer, startsAt: string, endsAt: string, status: string },
});
const evidence = defineObject({
  apiName: 'StorageRetentionEvidence', displayName: 'Storage retention evidence', pluralDisplayName: 'Storage retention evidence records',
  primaryKeyPropertyApiName: 'evidenceId', titlePropertyApiName: 'evidenceId',
  properties: { evidenceId: string, leaseId: string, observedAt: string, validUntil: string,
    independentCopies: integer, status: string, evidenceRoot: string },
});
const usage = defineObject({
  apiName: 'StorageUsage', displayName: 'Storage usage', pluralDisplayName: 'Storage usage records',
  primaryKeyPropertyApiName: 'usageId', titlePropertyApiName: 'usageId',
  properties: { usageId: string, leaseId: string, meter: string, quantity: string, unit: string, windowStart: string, windowEnd: string },
});
const cost = defineObject({
  apiName: 'StorageCost', displayName: 'Storage cost', pluralDisplayName: 'Storage cost records',
  primaryKeyPropertyApiName: 'costId', titlePropertyApiName: 'costId',
  properties: { costId: string, leaseId: string, category: string, currency: string, amountMinor: integer, accountingPeriod: string, sourceRef: string },
});
const invoice = defineObject({
  apiName: 'StorageInvoice', displayName: 'Storage invoice', pluralDisplayName: 'Storage invoices',
  primaryKeyPropertyApiName: 'invoiceId', titlePropertyApiName: 'invoiceId',
  properties: { invoiceId: string, leaseId: string, currency: string, amountMinor: integer, status: string, issuedAt: string },
});
const settlement = defineObject({
  apiName: 'StoragePaymentSettlement', displayName: 'Storage payment settlement', pluralDisplayName: 'Storage payment settlements',
  primaryKeyPropertyApiName: 'settlementId', titlePropertyApiName: 'settlementId',
  properties: { settlementId: string, invoiceId: string, rail: string, externalRef: string, kind: string,
    currency: string, amountMinor: integer, status: string, observedAt: string },
});

defineLink({ apiName: 'plan-prices', one: { object: plan, metadata: { apiName: 'prices' } },
  toMany: { object: price, metadata: { apiName: 'plan' } }, manyForeignKeyProperty: 'planId' });
defineLink({ apiName: 'price-leases', one: { object: price, metadata: { apiName: 'leases' } },
  toMany: { object: lease, metadata: { apiName: 'price' } }, manyForeignKeyProperty: 'priceVersionId' });
defineLink({ apiName: 'lease-evidence', one: { object: lease, metadata: { apiName: 'evidence' } },
  toMany: { object: evidence, metadata: { apiName: 'lease' } }, manyForeignKeyProperty: 'leaseId' });
defineLink({ apiName: 'lease-usage', one: { object: lease, metadata: { apiName: 'usage' } },
  toMany: { object: usage, metadata: { apiName: 'lease' } }, manyForeignKeyProperty: 'leaseId' });
defineLink({ apiName: 'lease-costs', one: { object: lease, metadata: { apiName: 'costs' } },
  toMany: { object: cost, metadata: { apiName: 'lease' } }, manyForeignKeyProperty: 'leaseId' });
defineLink({ apiName: 'lease-invoices', one: { object: lease, metadata: { apiName: 'invoices' } },
  toMany: { object: invoice, metadata: { apiName: 'lease' } }, manyForeignKeyProperty: 'leaseId' });
defineLink({ apiName: 'invoice-settlements', one: { object: invoice, metadata: { apiName: 'settlements' } },
  toMany: { object: settlement, metadata: { apiName: 'invoice' } }, manyForeignKeyProperty: 'invoiceId' });
