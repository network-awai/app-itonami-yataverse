import {defineCreateObjectAction, defineObject} from "@osdk/maker";

export const orderDraft = defineObject({
  apiName: "OrderDraft", displayName: "Order Draft", pluralDisplayName: "Order Drafts",
  primaryKeyPropertyApiName: "draftId", titlePropertyApiName: "draftId",
  properties: {draftId: {type:"string"}, side: {type:"string"}, quantity: {type:"integer"}},
});

export const position = defineObject({
  apiName: "Position", displayName: "Position", pluralDisplayName: "Positions",
  primaryKeyPropertyApiName: "positionId", titlePropertyApiName: "positionId",
  properties: {positionId: {type:"string"}, market: {type:"string"}, quantity: {type:"integer"}},
});

export const previewOrderDraft = defineCreateObjectAction({
  objectType: orderDraft, apiName: "preview-order-draft", displayName: "Preview Order Draft",
  description: "Synthetic preview. The host adapter permits only VALIDATE_ONLY.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    draftId: {required: true, allowedValues: {type: "text", regex: "^fixture-[a-z0-9-]{1,32}$"}},
    side: {
      required: true,
      allowedValues: {
        type: "oneOf",
        oneOf: [
          {label: "Buy", value: {type: "string", string: "buy"}},
          {label: "Sell", value: {type: "string", string: "sell"}},
        ],
        otherValueAllowed: false,
      },
    },
    quantity: {
      required: true,
      allowedValues: {
        type: "range",
        min: {type: "staticValue", staticValue: {type: "integer", integer: 1}},
        max: {type: "staticValue", staticValue: {type: "integer", integer: 1000}},
      },
    },
  },
});
