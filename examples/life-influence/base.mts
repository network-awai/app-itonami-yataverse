import {
  families,
  vocabulary,
  references,
  paths,
  revision,
  contextRoot,
  method,
  ages,
  eras,
  media,
  contacts,
  timeline,
  frequency,
  impressions,
  traceReport,
  type Trace,
  type BranchFact,
} from "./influence.mts";
import { rules } from "../life-context/life-context.mts";
const route = (id: string, medium: Trace["medium"]): Trace => ({
  version: revision,
  id,
  origin: "n",
  label: "架空の報道A",
  code: "news.6",
  medium,
  contact: "seen",
  order: "before",
  effect: "limits",
  via: "salience",
  cohort: "不明",
  age: "不明",
  decade: "2020年代",
  frequency: "repeated",
});
export const simulation: BranchFact[] = [
  {
    id: "a",
    scope: "synthetic",
    kind: "cause",
    value: "即答",
    topic: "休息",
    influences: [
      route("n", "news"),
      route("post", "account"),
      route("forward", "mail"),
    ],
  },
  { id: "b", scope: "synthetic", kind: "cause", value: "休息", topic: "集中" },
  { id: "c", scope: "synthetic", kind: "cause", value: "集中", topic: "約束" },
  { id: "d", scope: "synthetic", kind: "choice", value: "家族", topic: "選択" },
];
const report = traceReport(simulation, "synthetic");
const stages = [
  "接し方・受け止め方",
  "暗黙の前提",
  "優先・行動",
  "望ましくない結果の候補",
];
const flow = Object.entries(paths);
const dimensions = {
  age: ages,
  cohort: eras,
  decade: eras,
  channel: Object.values(media),
  exposure: Object.values(contacts),
  time: Object.values(timeline),
  frequency: Object.values(frequency),
  report: Object.values(impressions),
};
export const values = {
  reference: Object.entries(references).map(([code, [name, url, scope]]) => ({
    code,
    name,
    url,
    scope,
  })),
  context: rules.map((r) => ({
    code: r.id,
    domain: r.domain,
    section: r.section,
    root: contextRoot,
  })),
  group: families.map(({ id: code, title, source, via, norm }) => ({
    code,
    title,
    source,
    via,
    norm,
  })),
  factor: vocabulary.map((x) => ({
    code: x.code,
    label: x.name,
    category: x.group,
  })),
  mechanism: flow.map(([code, [name, , , , rival, question]]) => ({
    code,
    name,
    rival,
    question,
    status: "hypothesis",
  })),
  node: flow.flatMap(([via, line]) =>
    stages.map((kind, i) => ({
      code: via + "-" + i,
      via,
      kind,
      label: line[i],
    })),
  ),
  edge: flow.flatMap(([via]) =>
    [0, 1, 2].map((i) => ({
      code: via + "-e" + i,
      from_node: via + "-" + i,
      to_node: via + "-" + (i + 1),
      status: "hypothesis",
    })),
  ),
  dimension: Object.entries(dimensions).flatMap(([id, names]) =>
    names.map((label, i) => ({ code: id + "-" + i, dimension: id, label })),
  ),
  method: Object.entries(method).map(([code, description]) => ({
    code,
    description,
  })),
  example: simulation.map((f) => ({
    code: f.id,
    kind: f.kind,
    topic: f.topic,
    value: f.value,
    case_type: "synthetic",
  })),
  route: report.events.map(({ f, t }) => ({
    code: t.id,
    original: t.origin,
    factor: t.code,
    target: f.id,
    via: t.via,
    channel: media[t.medium],
    contact: contacts[t.contact],
    order: timeline[t.order],
    direction: impressions[t.effect],
  })),
  result: [
    {
      code: "dedup",
      kind: "synthetic",
      origins: String(report.groups.length),
      paths: String(report.events.length),
      branches: String(report.total),
      direct: String(report.direct),
      downstream: String(report.indirect.length),
      overlap_pct: String(report.overlap),
      influence_pct: String(report.influence),
    },
  ],
};
export const joins = [
  ["group", "source", "reference"],
  ["group", "via", "mechanism"],
  ["group", "norm", "context"],
  ["factor", "category", "group"],
  ["node", "via", "mechanism"],
  ["edge", "from_node", "node"],
  ["edge", "to_node", "node"],
  ["route", "target", "example"],
  ["route", "factor", "factor"],
  ["route", "via", "mechanism"],
] as const;
export function markdown(manifest: { root: string; json: string }) {
  const out = [
    "# 判断に影響しうるものをたどる CRT",
    "",
    "Spirit in Physics · " +
      revision +
      "　　[正本 MTS](./influence.mts)　[公開データ](./spec.json)　[検証情報](./manifest.json)",
    "",
    "[Yataverse のプレビュー](https://yataverse.com/ontology/viewer?cid=" +
      manifest.root +
      ")　[全事実のグラフ](https://yataverse.com/ontology/graph?cid=" +
      manifest.root +
      "&maxNodes=500&activeLayers=fact)　[全 JSON を取得](https://yataverse.com/ipfs/" +
      manifest.json +
      "?format=raw)",
    "",
    "探索用の分類。因果関係を本人に当てはめる前に、接触の順序、受け取り方、別の説明を確かめる。各分野に示した経路は一例で、採用せずに保留できる。個人の記録は含まない。",
    "",
    "## どこから影響が来たか",
    "",
    "~~~text",
    "判断の背景",
    "├─ 時間　出生世代 × 体験した時代 × 当時の年齢層 × 人生の節目",
    "├─ 人・集団・作品・制度・情報・体調・生活環境などの候補",
    "│   └─ 元の情報と伝わった経路を区別する",
    "│       ├─ フォロー／届いただけ／判断後／前後不明 → 保留",
    "│       └─ 判断前の見聞・体験",
    "│           ├─ 元々の関心や共通の原因を確認する",
    "│           └─ 受け取り方 → 暗黙の前提 → 優先・選択 → 結果の仮説",
    "└─ 本人の CRT に接続",
    "    ├─ 支え・制約 → 直接の枝と下流の仮説を別々に表示",
    "    ├─ 影響なし → その経路を止める",
    "    └─ 反対の回答 → 同じ由来なら再確認、違う由来なら両方を表示",
    "~~~",
    "",
    "## 経路を比較する",
    "",
    "表の各行を左から右へ読む。望ましくない結果は調べる候補。支援が選択肢を増やした場合や、本人が影響を否定した場合も残す。情報の選択が先で、接触が後という逆向きの説明も検討する。",
    "",
    "|受け止め方|暗黙の前提|優先・行動|望ましくない結果の候補|別の説明|確認の問い|",
    "|---|---|---|---|---|---|",
    ...flow.map(([, v]) => "|" + v.join("|") + "|"),
    "",
    "## " + families.length + " 分野・" + vocabulary.length + " 項目",
    "",
    "分類に出典を対応させた。参照資料が個々の因果経路を証明するものではない。外部前提への接続先は照合の候補のみ。前提の適用条件と例外は[初版](../life-context/README.md)で別に確認する。",
  ];
  for (const g of families) {
    const norm = rules.find((r) => r.id === g.norm)!;
    out.push(
      "",
      "### " + g.title,
      "",
      g.items.join("、"),
      "",
      "仮説の例　" + paths[g.via].slice(0, 4).join(" → "),
      "",
      "照合候補　" +
        norm.domain +
        "・" +
        norm.section +
        "　／　[分類の参考](" +
        references[g.source][1] +
        ")",
    );
  }
  out.push(
    "",
    "## 記録の軸",
    "",
    ...Object.entries(dimensions).map(
      ([k, values]) => "- " + k + "　" + values.join("、"),
    ),
    "",
    "## 数値の解釈",
    "",
    ...Object.values(method).map((v) => "- " + v),
    "",
    "合成例では、同じニュースを報道、フォロー先、転送メールで知った。三つの経路が同じ「即答 → 休息不足」の枝につながる。休息不足 → 集中不足 → 約束への影響の2枝と、別の家族の選択がある。本人が制約になったとした直接の枝は1本。全4枝中、接触重複度は " +
      report.overlap +
      "%、下流を含む影響度は " +
      report.influence +
      "%。3回分は加算しない。",
    "",
    "## 参考資料",
    "",
    ...Object.values(references).map(
      ([name, url, scope]) => "- [" + name + "](" + url + ")　" + scope,
    ),
    "",
    "## 再生成",
    "",
    "Node 24 でリポジトリのルートから実行する。手元の固定データだけで構築し、個人の入力を受け取らない。更新時は別の CID を発行する。",
    "",
    "~~~console",
    "node examples/life-influence/snapshot.mts",
    "node --test examples/life-influence/test.mts",
    "~~~",
    "",
  );
  return out.join("\n");
}
