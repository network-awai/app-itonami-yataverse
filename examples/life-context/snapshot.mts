import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  buildOntologySnapshot,
  verifyOntologySnapshot,
} from "../../src/ontology.mts";
import { executeSql } from "../../src/ontology-sql.mts";
import {
  rules,
  conditions,
  sources,
  version,
  metrics,
  assess,
  demo,
} from "./life-context.mts";
import { rawCid } from "../../src/cid.mts";

const example = assess(demo, "demo").find((r) => r.rule.id === "rest")!;
const values = {
  source: Object.entries(sources).map(([code, [title, url]]) => ({
    code,
    title,
    url,
    checked: "2026-12-12",
  })),
  condition: Object.entries(conditions).map(([code, name]) => ({ code, name })),
  norm: rules.map((r) => ({
    code: r.id,
    domain: r.domain,
    authority: r.authority,
    source_key: r.source,
    section: r.section,
    statement: r.statement,
    exception: r.exception,
  })),
  prerequisite: rules.flatMap((r) =>
    r.requires.map((c) => ({
      code: r.id + "-" + c,
      rule_key: r.id,
      condition_key: c,
    })),
  ),
  premise: rules.map((r) => ({
    code: "hyp-" + r.id,
    rule_key: r.id,
    status: "hypothesis",
    assumption: r.hypothesis,
    question: r.question,
  })),
  topic: rules.flatMap((r) =>
    r.topics.map((name, i) => ({ code: r.id + "-" + i, rule_key: r.id, name })),
  ),
  method: Object.entries(metrics).map(([code, description]) => ({
    code,
    description,
  })),
  simulation: demo.map((f) => ({
    code: f.id,
    kind: f.kind,
    topic: f.topic,
    value: f.value,
    rule_key: "rest",
    evidence: f.context ? "synthetic-support" : "synthetic",
    path: example.direct.includes(f)
      ? "direct"
      : example.indirect.includes(f)
        ? "reachable"
        : "unconnected",
  })),
  result: [
    {
      code: "synthetic-rest",
      rule_key: "rest",
      case_type: "synthetic",
      overlap_pct: String(example.overlap),
      influence_pct: String(example.influence),
      denominator: String(example.total),
      conditions: "rest=true, exception=false",
      direct: example.direct.map((f) => f.id).join(","),
      downstream: example.indirect.map((f) => f.id).join(","),
    },
  ],
};
const tables = Object.entries(values);
const type = (name: string) => "life_" + name;
const connector = (name: string) => "spirit.life." + name;
const joins = [
  ["norm", "source_key", "source"],
  ["prerequisite", "condition_key", "condition"],
  ...["prerequisite", "premise", "topic", "simulation", "result"].map(
    (name) => [name, "rule_key", "norm"],
  ),
];
export const spec = {
  id: version,
  createdAt: "2026-12-12T00:00:00Z",
  includeDefaults: false,
  baseIri: "https://yataverse.com/ontology/life-context#",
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
    name: l + "_" + r,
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
    "SELECT code, domain, source_key FROM life_norm ORDER BY code",
    { basisCid: snap.basisCid },
  ).rows;
  if (rows.length !== rules.length) throw Error("norm count mismatch");
  return snap;
}
if (import.meta.main) {
  const snap = build();
  if (build().rootCid !== snap.rootCid) throw Error("nondeterministic");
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
  writeFileSync(new URL("./spec.json", import.meta.url), file);
  writeFileSync(
    new URL("./manifest.json", import.meta.url),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  writeFileSync("life-context.car", snap.carBytes);
  console.log(JSON.stringify(manifest));
}
