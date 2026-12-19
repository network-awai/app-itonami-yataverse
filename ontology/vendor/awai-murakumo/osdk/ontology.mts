import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const ts = () => ({ type: "timestamp" as const });

export const computeOffer = defineObject({
  apiName: "ComputeOffer",
  displayName: "Compute Offer",
  pluralDisplayName: "Compute Offers",
  description: "DID-addressed Murakumo compute supply offer (live readiness requires executable proof CID).",
  primaryKeyPropertyApiName: "offerId",
  titlePropertyApiName: "adapterKind",
  properties: {
    offerId: str(),
    supplierDid: str(),
    modelRevisionCid: str(),
    adapterKind: str(),
    readinessStatus: str(),
    executionProofCid: str(),
    priceUsdcMicros: int(),
    updatedAt: ts(),
  },
});

export const computeQuote = defineObject({
  apiName: "ComputeQuote",
  displayName: "Compute Quote",
  pluralDisplayName: "Compute Quotes",
  description: "Bounded compute market quote with Idempotency-Key and x402 Base USDC price ceiling.",
  primaryKeyPropertyApiName: "quoteId",
  titlePropertyApiName: "paymentRail",
  properties: {
    quoteId: str(),
    offerId: str(),
    callerDid: str(),
    idempotencyKey: str(),
    maxUsdcMicros: int(),
    paymentRail: str(),
    expiresAt: ts(),
  },
});

export const executionReceipt = defineObject({
  apiName: "ExecutionReceipt",
  displayName: "Execution Receipt",
  pluralDisplayName: "Execution Receipts",
  description: "Content-addressed compute execution receipt without custodying caller wallet keys.",
  primaryKeyPropertyApiName: "receiptId",
  titlePropertyApiName: "outputCid",
  properties: {
    receiptId: str(),
    quoteId: str(),
    offerId: str(),
    modelRevisionCid: str(),
    outputCid: str(),
    settledUsdcMicros: int(),
    actorKind: str(),
    settledAt: ts(),
  },
});

export const offerQuotes = defineLink({
  apiName: "offer-quotes",
  one: { object: computeOffer, metadata: { apiName: "quotes" } },
  toMany: { object: computeQuote, metadata: { apiName: "offer" } },
  manyForeignKeyProperty: "offerId",
});

export const quoteReceipts = defineLink({
  apiName: "quote-receipts",
  one: { object: computeQuote, metadata: { apiName: "receipts" } },
  toMany: { object: executionReceipt, metadata: { apiName: "quote" } },
  manyForeignKeyProperty: "quoteId",
});

export const registerComputeOffer = defineCreateObjectAction({
  objectType: computeOffer,
  apiName: "register-compute-offer",
  displayName: "Register Compute Offer",
  description: "Register a compute supply offer with DID identity and execution proof when live.",
  primaryKeyOption: "userInput",
});

export const requestComputeQuote = defineCreateObjectAction({
  objectType: computeQuote,
  apiName: "request-compute-quote",
  displayName: "Request Compute Quote",
  description: "Request a bounded compute quote keyed by DID and Idempotency-Key.",
  primaryKeyOption: "userInput",
});

export const recordExecutionReceipt = defineCreateObjectAction({
  objectType: executionReceipt,
  apiName: "record-execution-receipt",
  displayName: "Record Execution Receipt",
  description: "Record a content-addressed compute execution receipt within quoted USDC bounds.",
  primaryKeyOption: "userInput",
});
