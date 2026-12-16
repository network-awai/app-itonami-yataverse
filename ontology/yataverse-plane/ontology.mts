import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (...values: string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

export const kirokuDanmen = defineObject({
  apiName: "KirokuDanmen",
  displayName: "Kiroku Danmen",
  pluralDisplayName: "Kiroku Danmen",
  description: "Verified Yataverse ontology snapshot or snapshot/v2 pack record.",
  primaryKeyPropertyApiName: "danmenId",
  titlePropertyApiName: "hyodai",
  properties: {
    danmenId: str(),
    basisCid: str(),
    hyodai: str(),
    sobaKind: str(),
    jijitsuSu: int(),
    quadSu: int(),
    kakoShoyusha: str(),
    hokankoStatus: str(),
    shomeiKensho: bool(),
    torokuJikoku: ts(),
  },
});

export const kirokuShomei = defineObject({
  apiName: "KirokuShomei",
  displayName: "Kiroku Shomei",
  pluralDisplayName: "Kiroku Shomei",
  description: "Ed25519 storage receipt linked to a KirokuDanmen snapshot.",
  primaryKeyPropertyApiName: "shomeiId",
  titlePropertyApiName: "receiptCid",
  properties: {
    shomeiId: str(),
    danmenId: str(),
    receiptCid: str(),
    kagiEpoch: int(),
    shomeiSha: str(),
    kenshoKekka: str(),
    hakkoJikoku: ts(),
  },
});

export const kensakuBun = defineObject({
  apiName: "KensakuBun",
  displayName: "Kensaku Bun",
  pluralDisplayName: "Kensaku Bun",
  description: "Saved read-only Yataverse Ontology SQL query specification.",
  primaryKeyPropertyApiName: "bunId",
  titlePropertyApiName: "hyodai",
  properties: {
    bunId: str(),
    danmenId: str(),
    hyodai: str(),
    sqlBun: str(),
    keiroKind: str(),
    saigoGyoSu: int(),
    jikkoJikoku: ts(),
  },
});

export const hozenKisei = defineObject({
  apiName: "HozenKisei",
  displayName: "Hozen Kisei",
  pluralDisplayName: "Hozen Kisei",
  description: "Retention and read-deny guard policy attached to a KirokuDanmen.",
  primaryKeyPropertyApiName: "kiseiId",
  titlePropertyApiName: "kiseiKind",
  properties: {
    kiseiId: str(),
    danmenId: str(),
    kiseiKind: str(),
    kanryoJikoku: ts(),
    kagiMode: str(),
    kokaStatus: str(),
  },
});

export const kakuninHoshin = defineObject({
  apiName: "KakuninHoshin",
  displayName: "Kakunin Hoshin",
  pluralDisplayName: "Kakunin Hoshin",
  description: "Deterministic fail-closed confirmation policy evaluation ledger entry.",
  primaryKeyPropertyApiName: "hoshinId",
  titlePropertyApiName: "sosaApiName",
  properties: {
    hoshinId: str(),
    sosaApiName: str(),
    kakuninTier: str(),
    kagyakuSei: bool(),
    eikyoHani: str(),
    gaibuSoshin: bool(),
    kojinJoho: bool(),
    handanRiyu: str(),
  },
});

export const danmenToShomei = defineLink({
  apiName: "danmen-shomei",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "shomeiIchiran" },
  },
  toMany: {
    object: kirokuShomei,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const danmenToKensaku = defineLink({
  apiName: "danmen-kensaku",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "kensakuIchiran" },
  },
  toMany: {
    object: kensakuBun,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const danmenToKisei = defineLink({
  apiName: "danmen-kisei",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "kiseiIchiran" },
  },
  toMany: {
    object: hozenKisei,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const torokuKirokuDanmen = defineCreateObjectAction({
  objectType: kirokuDanmen,
  apiName: "toroku-kiroku-danmen",
  displayName: "Toroku Kiroku Danmen",
  description: "Register a verified snapshot or snapshot/v2 pack in the KirokuDanmen ledger.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    sobaKind: {
      required: true,
      allowedValues: oneOf("snapshot-v1", "snapshot-v2", "foundry-v2"),
    },
    hokankoStatus: {
      required: true,
      allowedValues: oneOf("verified", "pinned", "archived", "denied"),
    },
  },
});

export const torokuKensakuBun = defineCreateObjectAction({
  objectType: kensakuBun,
  apiName: "toroku-kensaku-bun",
  displayName: "Toroku Kensaku Bun",
  description: "Save a read-only allowlisted Yataverse Ontology SQL query to KensakuBun.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    keiroKind: {
      required: true,
      allowedValues: oneOf("executeOntology", "ontologySql", "snapshotV2Sql"),
    },
  },
});

export const koushinHozenKisei = defineModifyObjectAction({
  objectType: hozenKisei,
  apiName: "koushin-hozen-kisei",
  displayName: "Koushin Hozen Kisei",
  description: "Update the lifecycle status or mode on an existing HozenKisei policy record.",
  parameterConfiguration: {
    kokaStatus: {
      required: true,
      allowedValues: oneOf("active", "expiring", "revoked"),
    },
  },
});

export const kakuninHoshinKiroku = defineCreateObjectAction({
  objectType: kakuninHoshin,
  apiName: "kakunin-hoshin-kiroku",
  displayName: "Kakunin Hoshin Kiroku",
  description: "Record an evaluated deterministic ConfirmationPolicy decision.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    kakuninTier: {
      required: true,
      allowedValues: oneOf("1-click", "modal", "host-confirm", "blocked"),
    },
  },
});
