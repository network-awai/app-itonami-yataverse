import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { rawCid } from "../../src/cid.mts";
import { build, spec } from "./snapshot.mts";
import { values, simulation, joins, markdown } from "./base.mts";
import {
  revision,
  traceReport,
  traceQuestions,
  dialogueHints,
  editTraces,
  vocabulary,
  families,
  paths,
  type Trace,
  type BranchFact,
} from "./influence.mts";

const read = (name: string) => readFileSync(new URL(name, import.meta.url));
const scope = "synthetic";
const check = (rows: BranchFact[]) => traceReport(rows, scope);
const blank = editTraces(simulation, scope, { type: "clear" });
const sample = simulation[0].influences![0];
const add = (rows: BranchFact[], details: Partial<Trace> = {}, target = "a") =>
  editTraces(rows, scope, {
    type: "attach",
    target,
    trace: { ...sample, ...details },
  });
test("public graph has closed references and deterministic JSON, CAR, CRT and manifest", () => {
  for (const table of Object.values(values))
    assert.equal(new Set(table.map((row) => row.code)).size, table.length);
  for (const [a, k, b] of joins)
    for (const row of values[a])
      assert.ok(
        values[b].some((x) => x.code === (row as Record<string, string>)[k]),
      );
  assert.ok(vocabulary.length > 200);
  for (const group of families)
    assert.ok(group.items.length >= 8 && paths[group.via].every(Boolean));
  assert.equal(
    read("README.md").toString(),
    markdown(JSON.parse(read("manifest.json").toString())),
  );
  const snap = build(),
    json = read("spec.json");
  assert.deepEqual(JSON.parse(json.toString()), spec);
  assert.ok(snap.carBytes.length <= 1024 * 1024);
  const hash = (x: Uint8Array) => createHash("sha256").update(x).digest("hex");
  assert.deepEqual(JSON.parse(read("manifest.json").toString()), {
    version: revision,
    root: snap.rootCid,
    sha256: hash(snap.carBytes),
    json: rawCid(json),
    jsonSha256: hash(json),
    blocks: snap.blocks.size,
    types: spec.objectTypes.length,
    facts: spec.facts.length,
    joins: spec.joinMappings.length,
  });
});
test("republished reporting counts once, including under repeated observation, and removal recomputes", () => {
  const r = check([
    ...simulation,
    { ...blank[1], id: "dup" },
    { ...blank[2], scope: "other" },
  ]);
  assert.deepEqual(
    [
      r.events.length,
      r.groups.length,
      r.direct,
      r.total,
      r.overlap,
      r.influence,
    ],
    [3, 1, 1, 4, 25, 75],
  );
  assert.deepEqual(
    r.indirect.map((x) => x.id),
    ["dup", "c"],
  );
  const only = add(blank);
  assert.equal(check(only).influence, r.influence);
  assert.equal(
    check(editTraces(only, scope, { type: "remove", id: "n" })).influence,
    null,
  );
  assert.equal(check(blank).overlap, null);
  assert.equal(check([]).influence, null);
  assert.equal(
    check([...blank, { ...blank[0], id: "cue", kind: "cue" }]).total,
    4,
  );
});
test("subscription, delivery and later exposure cannot support a retrospective attribution", () => {
  for (const details of [
    { order: "after" },
    { order: "unknown" },
    { contact: "follow" },
    { contact: "delivered" },
    { contact: "unknown" },
  ] as Partial<Trace>[]) {
    assert.throws(() => add(blank, details));
    const rows = add(blank, { ...details, effect: "unknown" });
    assert.equal(check(rows).overlap, null);
    assert.equal(check(rows).influence, null);
    assert.deepEqual(traceQuestions(rows, scope), []);
  }
  assert.equal(check(add(blank, { effect: "unknown" })).influence, null);
  assert.equal(check(add(blank, { effect: "none" })).influence, 0);
  assert.throws(() => add(blank, { cohort: "2000年代", decade: "1980年代" }));
  assert.throws(() =>
    add(blank, { cohort: "1970年代", decade: "2010年代", age: "10歳未満" }),
  );
  assert.throws(() =>
    editTraces([{ ...blank[0], scope: "x · 2008-09-10" }], "x · 2008-09-10", {
      type: "attach",
      target: "a",
      trace: sample,
    }),
  );
  assert.ok(
    check(add(blank, { cohort: "1980年代", decade: "2010年代", age: "20代" }))
      .direct,
  );
});
test("negative evidence stops traversal, cycles terminate and conflicting reports are held", () => {
  const first = add(blank);
  const blocked = add(first, { id: "b2", effect: "none" }, "b");
  assert.equal(check(blocked).influence, 25);
  const circle = [
    ...first,
    { ...blank[1], id: "again", topic: "即答", value: "約束" },
  ];
  assert.equal(check(circle).influence, 80);
  const clash = add(first, { id: "opp", effect: "supports" });
  assert.equal(check(clash).influence, null);
  assert.equal(check(clash).conflicts, 1);
  assert.equal(
    check(editTraces(clash, scope, { type: "remove", id: "opp" })).influence,
    75,
  );
  const other = add(first, {
    id: "p",
    origin: "p",
    label: "人物B",
    code: "person.2",
    effect: "supports",
  });
  assert.equal(check(other).influence, 75);
  assert.equal(check(other).tensions.length, 1);
  assert.equal(check(other).groups.length, 2);
});
test("local prompts respect boundaries and do not disclose a private source label", () => {
  const rows = add(blank, {
    label: "Private-A",
    code: "person.4",
    via: "example",
  });
  assert.deepEqual(traceQuestions(rows, scope), [paths.example[5]]);
  assert.deepEqual(dialogueHints(["中止"], rows, scope, "メール", true), [
    "中止",
  ]);
  assert.deepEqual(dialogueHints([], blank, scope, "今日は", false), []);
  assert.equal(
    dialogueHints([], blank, scope, "フォローした", false).length,
    1,
  );
  assert.deepEqual(traceQuestions(rows, "elsewhere"), []);
  assert.throws(() => add(blank, { label: "private@example.org" }));
  assert.throws(() => add(blank, { version: "obsolete" }));
  assert.throws(() => add(blank, { origin: "cross-session" }));
  assert.throws(() => add(blank, {}, "missing"));
  assert.throws(() => add(blank, { code: "unreviewed" }));
  assert.equal(
    check([{ ...blank[0], influences: [{ ...sample, version: "old" }] }]).events
      .length,
    0,
  );
});
