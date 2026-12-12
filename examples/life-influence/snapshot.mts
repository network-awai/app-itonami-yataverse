import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  buildOntologySnapshot,
  verifyOntologySnapshot,
} from "../../src/ontology.mts";
import { executeSql } from "../../src/ontology-sql.mts";
import { revision as version, families } from "./influence.mts";
import { values, joins, markdown } from "./base.mts";
import { rawCid } from "../../src/cid.mts";
const tables = Object.entries(values);
const type = (name: string) => "influence_" + name;
const connector = (name: string) => "spirit.influence." + name;
export const spec = {
  id: version,
  createdAt: "2026-12-12T00:00:00Z",
  includeDefaults: false,
  baseIri: "urn:sip:life:",
  objectTypes: tables.map(([name, rows]) => ({
    id: type(name),
    name: "Life ToC · " + name,
    key: ["code"],
    attributes: Object.fromEntries(
      Object.keys(rows[0]).map((k) => [k, "string"]),
    ),
  })),
  connectors: tables.map(([name]) => ({
    id: connector(name),
    name: "Life ToC " + name,
    objectType: type(name),
    status: "implemented",
  })),
  joinMappings: joins.map(([l, k, r]) => ({
    name: l + "_" + k + "_" + r,
    leftType: type(l),
    rightType: type(r),
    leftKey: k,
    rightKey: "code",
    kind: "inner",
  })),
  facts: tables.flatMap(([name, rows]) =>
    rows.map((row) => ({
      ...row,
      id: name + "-" + row.code,
      connectorId: connector(name),
    })),
  ),
};
export function build() {
  const snap = buildOntologySnapshot(spec);
  verifyOntologySnapshot(snap.carBytes, { expectedBasisCid: snap.basisCid });
  const rows = executeSql(
    snap,
    "SELECT code, title, source FROM influence_group ORDER BY code",
    { basisCid: snap.basisCid },
  ).rows;
  if (rows.length !== families.length) throw Error("group count mismatch");
  return snap;
}
if (import.meta.main) {
  const snap = build();
  if (build().rootCid !== snap.rootCid) throw Error("nondeterministic");
  if (snap.carBytes.length > 1024 * 1024)
    throw Error("exceeds public viewer size limit");
  const file = Buffer.from(JSON.stringify(spec, null, 2) + "\n");
  const hash = (x: Uint8Array) => createHash("sha256").update(x).digest("hex");
  const manifest = {
    version,
    root: snap.rootCid,
    sha256: hash(snap.carBytes),
    json: rawCid(file),
    jsonSha256: hash(file),
    blocks: snap.blockList.length,
    types: tables.length,
    facts: spec.facts.length,
    joins: joins.length,
  };
  writeFileSync(new URL("./README.md", import.meta.url), markdown(manifest));
  writeFileSync(new URL("./spec.json", import.meta.url), file);
  writeFileSync(
    new URL("./manifest.json", import.meta.url),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  writeFileSync("life-influence.car", snap.carBytes);
  console.log(JSON.stringify(manifest));
}
