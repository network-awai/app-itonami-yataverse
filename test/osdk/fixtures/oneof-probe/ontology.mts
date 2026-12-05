// Minimal @osdk/maker ontology for Spec Gap #3: closed `allowedValues`
// (`oneOf`) sets on action parameters. The three actions mirror the
// itonami-browser cases (set-site-permission.decision,
// revoke-site-permission.kind, delete-contribution-candidate.scope) with the
// same value sets, so the server's enforcement is tested without that source.
import { defineCreateObjectAction, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });

export const browserActionRequest = defineObject({
  apiName: "BrowserActionRequest",
  displayName: "Browser Action Request",
  pluralDisplayName: "Browser Action Requests",
  primaryKeyPropertyApiName: "operationId",
  titlePropertyApiName: "operationId",
  properties: { operationId: str(), origin: str(), decision: str(), kind: str(), scope: str() },
});

const oneOf = (...values: string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({ label: value, value: { type: "string" as const, string: value } })),
});

defineCreateObjectAction({
  objectType: browserActionRequest,
  apiName: "set-site-permission",
  excludedProperties: ["kind", "scope"],
  parameterConfiguration: { decision: { required: true, allowedValues: oneOf("allow", "deny") } },
});

defineCreateObjectAction({
  objectType: browserActionRequest,
  apiName: "revoke-site-permission",
  excludedProperties: ["decision", "scope"],
  parameterConfiguration: { kind: { required: true, allowedValues: oneOf("camera", "microphone", "location") } },
});

defineCreateObjectAction({
  objectType: browserActionRequest,
  apiName: "delete-contribution-candidate",
  excludedProperties: ["origin", "decision", "kind"],
  parameterConfiguration: { scope: { required: true, allowedValues: oneOf("one", "all") } },
});
