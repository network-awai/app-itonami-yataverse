import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { rawCid } from "../../src/cid.mts";
import { build, spec } from "./snapshot.mts";
import {
  rules,
  sources,
  conditions,
  version,
  demo,
  assess,
  revise,
  cues,
  localQuestions,
  type Evidence,
} from "./life-context.mts";
const find = (rows: Evidence[], id = "rest") =>
  assess(rows, "demo").find((a) => a.rule.id === id)!;
test("every source, prerequisite and rule link resolves and snapshot reproduces", () => {
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
  for (const rule of rules) {
    assert.ok(sources[rule.source][1].startsWith("https://"));
    assert.ok(
      rule.requires.length && rule.requires.every((c) => conditions[c]),
    );
    assert.ok(
      rule.exception && rule.hypothesis && rule.statement && rule.question,
    );
  }
  const manifest = JSON.parse(
    readFileSync(new URL("./manifest.json", import.meta.url), "utf8"),
  );
  const snapshot = build();
  const bytes = readFileSync(new URL("./spec.json", import.meta.url));
  const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
  assert.deepEqual(manifest, {
    version,
    root: snapshot.rootCid,
    sha256: sha(snapshot.carBytes),
    json: rawCid(bytes),
    jsonSha256: sha(bytes),
    blocks: snapshot.blocks.size,
    types: spec.objectTypes.length,
    facts: spec.facts.length,
    joins: spec.joinMappings.length,
  });
  assert.deepEqual(
    JSON.parse(readFileSync(new URL("./spec.json", import.meta.url), "utf8")),
    spec,
  );
});
test("overlap is not impact, duplicates and other contexts do not inflate scores", () => {
  const a = find([
    ...demo,
    { ...demo[0], id: "another" },
    { ...demo[1], scope: "another", id: "out" },
  ]);
  assert.deepEqual([a.overlap, a.influence, a.total], [50, 75, 4]);
  assert.deepEqual(
    a.indirect.map((f) => f.id),
    ["b", "c"],
  );
  const b = revise(demo, "demo", { type: "clear" });
  assert.deepEqual(
    [find(b).overlap, find(b).influence, find([]).overlap],
    [50, null, null],
  );
  assert.deepEqual(localQuestions(b, "demo"), []);
});
test("condition, exception, attribution and withdrawal are distinct", () => {
  let rows = revise(demo, "demo", { type: "clear" });
  const condition = (value: boolean) =>
    (rows = revise(rows, "demo", { type: "condition", key: "rest", value }));
  condition(true);
  assert.equal(find(rows).status, "unknown");
  rows = revise(rows, "demo", { type: "exception", key: "rest", value: true });
  assert.equal(find(rows).status, "exception");
  rows = revise(rows, "demo", { type: "exception", key: "rest", value: false });
  assert.equal(find(rows).status, "candidate");
  assert.equal(find(rows).influence, null);
  for (const id of ["a", "b"])
    rows = revise(rows, "demo", {
      type: "impact",
      key: "rest",
      id,
      value: "none",
    });
  assert.equal(find(rows).influence, 0);
  rows = revise(rows, "demo", {
    type: "impact",
    key: "rest",
    id: "a",
    value: "supports",
  });
  assert.equal(find(rows).influence, 25); // explicit counterevidence stops this path
  assert.equal(localQuestions(rows, "demo").length, 1);
  condition(false);
  assert.equal(find(rows).status, "excluded");
  condition(true);
  assert.equal(find(rows).influence, null);
  assert.deepEqual(localQuestions(rows, "demo"), []);
});
test("no demographic inference and no claim from unconfirmed cues", () => {
  assert.deepEqual(
    cues(
      "私は女性。日本在住。仏教徒。過去がつらい。実働6時間。もし実働9時間。",
    ),
    [],
  );
  assert.deepEqual(cues("私は日本で勤務している。実働8時間。"), [
    "jpWork",
    "longShift",
  ]);
  assert.deepEqual(cues("実働8時間1分"), ["extended"]);
  const row = {
    ...demo[0],
    kind: "cue",
    value: conditions.extended,
    context: undefined,
  };
  assert.equal(find([row], "break60").status, "unknown");
  assert.equal(find([row], "break60").overlap, null);
  assert.equal(find([row], "break60").suggested.length, 1);
});
test("incompatible shifts, cycles, and conflicting attributions fail safely", () => {
  const mixed = {
    ...demo[0],
    context: {
      version,
      conditions: { jpWork: true, extended: true, longShift: true },
    },
  };
  assert.equal(find([mixed], "break45").status, "conflict");
  const cycle = {
    ...demo[0],
    id: "loop",
    topic: "仕事",
    value: "約束",
    context: undefined,
  };
  assert.equal(find([...demo, cycle]).influence, 80);
  const conflict = {
    ...demo[0],
    id: "other",
    context: { version, effects: { rest: "limits" as const } },
  };
  assert.equal(find([...demo, conflict]).influence, null);
  const stale = {
    ...demo[0],
    context: { ...demo[0].context, version: "retired" },
  };
  assert.equal(find([stale]).influence, null);
});
