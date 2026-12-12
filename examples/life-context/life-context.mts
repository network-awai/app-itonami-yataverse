// Spirit in Physics · public reference layer. No conversations or profiles here.
export const version = "life-context-2026-12-12-v1";
export const sources = {
  labour: [
    "厚生労働省｜労働基準法",
    "https://www.mhlw.go.jp/web/t_doc?dataId=73022000&dataType=0",
  ],
  care: [
    "厚生労働省｜育児と時間外労働",
    "https://www.mhlw.go.jp/seisakunitsuite/bunya/koyou_roudou/koyoukintou/ryouritsu/ikuji/overtimework/",
  ],
  civil: [
    "法務省｜民法 第三編",
    "https://www.japaneselawtranslation.go.jp/ja/laws/download/4848/04/m29Aa000890504ja15.0_r3A37.pdf#page=98",
  ],
  constitution: [
    "衆議院｜日本国憲法",
    "https://www.shugiin.go.jp/Internet/itdb_annai.nsf/html/statics/shiryo/dl-constitution.htm",
  ],
  local: [
    "世田谷区｜資源・ごみ収集日",
    "https://www.city.setagaya.lg.jp/02241/416.html",
  ],
  roles: [
    "内閣府｜令和7年版男女共同参画白書",
    "https://www.gender.go.jp/about_danjo/whitepaper/r07/zentai/pdf/r07_05.pdf#page=57",
  ],
  rights: [
    "国連｜世界人権宣言",
    "https://www.un.org/en/about-us/universal-declaration-of-human-rights",
  ],
  canon: [
    "Vatican｜Code of Canon Law",
    "https://www.vatican.va/archive/cod-iuris-canonici/eng/documents/cic_lib4-cann1244-1253_en.html",
  ],
  quran: ["Quran.com｜クルアーン", "https://quran.com/al-baqarah/185"],
  precept: [
    "Access to Insight｜五戒",
    "https://accesstoinsight.org/ptf/dhamma/sila/pancasila.html",
  ],
  team: [
    "GitLab Handbook｜Communication",
    "https://handbook.gitlab.com/handbook/communication/",
  ],
  social: [
    "Stanford Encyclopedia of Philosophy｜Contemporary Approaches to the Social Contract",
    "https://plato.stanford.edu/entries/contractarianism-contemporary/",
  ],
  promise: [
    "Stanford Encyclopedia of Philosophy｜Promises",
    "https://plato.stanford.edu/archives/fall2023/entries/promises/",
  ],
  habits: [
    "NHS｜Reframing unhelpful thoughts",
    "https://www.nhs.uk/every-mind-matters/mental-wellbeing-tips/self-help-cbt-techniques/reframing-unhelpful-thoughts/",
  ],
  choice: [
    "SAMHSA｜Trauma-Informed Approaches and Programs",
    "https://www.samhsa.gov/mental-health/trauma-violence/trauma-informed-approaches-programs",
  ],
} as const;
export const conditions = {
  jpWork: "日本の労働基準法が関係する勤務",
  longShift: "実働が6時間超8時間以下",
  extended: "実働が8時間超",
  under18: "対象者は18歳未満",
  night: "22時から翌5時にかかる勤務",
  jpCare: "日本の育児に関する労働時間制度が関係する勤務",
  preschool: "就学前の子を養育",
  requested: "時間外労働制限の請求期間内",
  jpCivil: "日本の民法が関係する取引",
  offer: "申込みと承諾が問題になっている",
  jpRights: "日本での権利についての場面",
  ritual: "宗教行事への参加を求められた",
  ward: "世田谷区で区の収集を利用",
  collection: "自分が担当する収集日",
  roles: "性別を理由に家族内の役割を期待された",
  sunday: "自分が採用するカトリックの主日習慣",
  mass: "主日ミサの予定がある",
  fasting: "自分がラマダーンの断食を実践する期間",
  precept: "自分が不飲酒の戒を採用",
  invitation: "飲酒を伴う誘い",
  handbook: "該当する GitLab の連絡方針が自分に適用される",
  off: "予定勤務時間の外",
  common: "集団で当然とされる慣行がある",
  promised: "自分が具体的な約束を引き受けた",
  rest: "休息を守ることを自分の基準にした",
  belief: "自分の信条をめぐる選択",
  thinking: "自分で白黒思考に気づいた",
  boundary: "理由を話さずに守りたい境界がある",
} as const;
type Condition = keyof typeof conditions;
export type Rule = {
  id: string;
  domain: string;
  authority: string;
  source: keyof typeof sources;
  section: string;
  requires: Condition[];
  exception: string;
  statement: string;
  hypothesis: string;
  question: string;
  topics: string[];
};
function rule(
  id: string,
  domain: string,
  authority: string,
  source: keyof typeof sources,
  section: string,
  requires: Condition[],
  exception: string,
  statement: string,
  hypothesis: string,
  question: string,
  topics: string[],
): Rule {
  return {
    id,
    domain,
    authority,
    source,
    section,
    requires,
    exception,
    statement,
    hypothesis,
    question,
    topics,
  };
}
export const rules: Rule[] = [
  rule(
    "break45",
    "労働",
    "法令",
    "labour",
    "第34条1項・41条等",
    ["jpWork", "longShift"],
    "適用除外や特例がある",
    "使用者は原則、勤務の途中に45分以上の休憩を設ける。",
    "忙しいと休息を削るしかないと感じるかもしれない。",
    "仕事の途中に守る休憩を先に予定に入れられる？",
    ["仕事", "休息", "時間"],
  ),
  rule(
    "break60",
    "労働",
    "法令",
    "labour",
    "第34条1項・41条等",
    ["jpWork", "extended"],
    "適用除外や特例がある",
    "使用者は原則、勤務の途中に60分以上の休憩を設ける。",
    "長い勤務ほど休息を後回しにしているかもしれない。",
    "勤務のどこに休息の余地を確保できる？",
    ["仕事", "休息", "時間"],
  ),
  rule(
    "night",
    "年齢と勤務",
    "法令",
    "labour",
    "第61条",
    ["jpWork", "under18", "night"],
    "交替制の年齢・性別要件、許可、業務・時間帯などの特例がある",
    "使用者による18歳未満の深夜使用には原則として制限がある。",
    "頼まれた時間を断れないと感じるかもしれない。",
    "その時間帯を引き受ける前に、適用条件を誰と確認できる？",
    ["仕事", "予定", "休息"],
  ),
  rule(
    "care",
    "家族と勤務",
    "制度",
    "care",
    "対象・申出・制限期間",
    ["jpCare", "preschool", "requested"],
    "対象外の雇用条件、事業の正常な運営を妨げる場合など",
    "対象者の請求により時間外労働に月24時間・年150時間の上限がある。",
    "育児と残業の調整を一人で負うと感じるかもしれない。",
    "家族の予定と勤務時間を一緒に調整できる相手はいる？",
    ["家族", "仕事", "時間"],
  ),
  rule(
    "contract",
    "契約",
    "法令",
    "civil",
    "第522条",
    ["jpCivil", "offer"],
    "方式を要求する特別の法令などがある",
    "一般に申込みと承諾で成立し、必ず書面を要するとは限らない。",
    "口頭のやり取りは全部無効、または全部拘束的だと思っているかもしれない。",
    "合意した内容と、まだ期待にとどまることを分けられる？",
    ["約束", "契約", "仕事"],
  ),
  rule(
    "ritual",
    "信条と参加",
    "憲法上の保障",
    "constitution",
    "第20条1・2項",
    ["jpRights", "ritual"],
    "主張の根拠や相手との法律関係に個別の検討が必要",
    "信教の自由を保障し、宗教上の行為等への参加強制を禁じる。",
    "参加しないと関係を失うと考えているかもしれない。",
    "本人が望む参加と周りの期待は同じ？",
    ["信条", "家族", "約束"],
  ),
  rule(
    "ward",
    "地域",
    "自治体の案内",
    "local",
    "資源・ごみ収集日一覧の注意",
    ["ward", "collection"],
    "別の収集方式、施設運用、臨時変更などがある",
    "区は収集日の朝8時までに出すよう案内している。",
    "朝の用事を自分一人で担う前提かもしれない。",
    "時間を守りながら担当を交代できる？",
    ["予定", "家族", "時間"],
  ),
  rule(
    "roles",
    "家族と性別",
    "調査で扱われた期待",
    "roles",
    "特集 図表 特−35",
    ["roles"],
    "その期待がすでに撤回された",
    "地域や職場での固定的な役割意識が調査の対象になっている。個人に義務を課さない。",
    "周囲の期待を本人の希望と思い込んでいるかもしれない。",
    "性別による期待を外しても同じ分担を選ぶ？",
    ["家族", "仕事", "休息"],
  ),
  rule(
    "mass",
    "信仰実践",
    "カトリック教会法",
    "canon",
    "1247–1248",
    ["sunday", "mass"],
    "免除、参加が困難な重大な理由、前晩に果たした場合など",
    "主日のミサ参加や礼拝と休養の時間を守る規定がある。",
    "仕事と礼拝は二者択一だと感じるかもしれない。",
    "本人の大切な時間を守る予定の組み方はある？",
    ["信条", "予定", "休息"],
  ),
  rule(
    "ramadan",
    "信仰実践",
    "宗教文献",
    "quran",
    "2章185節",
    ["fasting"],
    "病気・旅などの事情、本人が採る別の解釈や免除がある",
    "ラマダーンの断食と病気・旅などでの別日の扱いに言及する。",
    "普段の予定を変えてはいけないと感じるかもしれない。",
    "大切な実践と日程をどう両立したい？",
    ["信条", "予定", "休息"],
  ),
  rule(
    "precept",
    "信仰実践",
    "仏教の戒の一例",
    "precept",
    "第五戒",
    ["precept", "invitation"],
    "その場面では本人がこの実践を採用しない",
    "酩酊を招くものを避ける学びの一例。",
    "断ると仲間でいられないと感じるかもしれない。",
    "大事な基準を守ったまま参加する形はある？",
    ["信条", "約束", "仕事"],
  ),
  rule(
    "async",
    "会社",
    "公開された社内方針",
    "team",
    "勤務時間外のメッセージ",
    ["handbook", "off"],
    "当番や特別な合意が別にある",
    "予定勤務時間の外に返答を期待しないという方針がある。",
    "即答が信頼の条件だと捉えているかもしれない。",
    "実際の期限と、自分が感じる期限はいつ？",
    ["即答", "仕事", "休息"],
  ),
  rule(
    "custom",
    "社会契約",
    "哲学上の議論",
    "social",
    "合意のモデル",
    ["common"],
    "具体的な規約や契約として確認できる",
    "仮想的な合意による正当化と実際の承諾は区別できる。",
    "全員が従う慣行を自分も承諾したと感じるかもしれない。",
    "どこまでが慣行で、どこからが合意？",
    ["約束", "信条", "仕事", "家族"],
  ),
  rule(
    "promise",
    "約束",
    "哲学上の議論",
    "promise",
    "約束と義務",
    ["promised"],
    "約束が解除・履行・変更された",
    "約束は相手への責任を生むとする議論がある。法的効力の判定は別途必要。",
    "変更を相談するだけで信用を失うと思うかもしれない。",
    "相手が必要とする結果と、変更できる手段を分けられる？",
    ["約束", "予定", "即答"],
  ),
  rule(
    "rest",
    "社会的権利",
    "国際宣言",
    "rights",
    "第24条",
    ["rest"],
    "今回の判断には本人が用いない",
    "休息と余暇、労働時間の合理的な制限を掲げる。",
    "休むと周囲に迷惑がかかると感じるかもしれない。",
    "休息を守るなら何を調整したい？",
    ["休息", "時間", "仕事"],
  ),
  rule(
    "belief",
    "信条",
    "国際宣言",
    "rights",
    "第18条",
    ["belief"],
    "今回の判断には本人が用いない",
    "思想・良心・宗教についての自由を掲げる。",
    "周囲と異なる考えを表明できないと感じるかもしれない。",
    "周りの期待をいったん脇に置くと何を選ぶ？",
    ["信条", "家族", "約束"],
  ),
  rule(
    "habit",
    "思考の癖",
    "振り返りの手法",
    "habits",
    "考えを捉え直す",
    ["thinking"],
    "本人が今は検討を望まない",
    "自分の考えを捉え、その根拠や別の見方を検討する方法がある。",
    "二択に見えているだけかもしれない。",
    "二つの選択肢の間に、小さく試せることはある？",
    ["反応", "即答", "選択"],
  ),
  rule(
    "safety",
    "過去の体験と境界",
    "支援の原則",
    "choice",
    "Empowerment, Voice and Choice",
    ["boundary"],
    "本人がこの手がかりの利用を撤回した",
    "本人の発言権と選択を尊重する。体験の内容や診断は前提にしない。",
    "説明しないと断れないと感じるかもしれない。",
    "理由や体験の詳細を聞かず、保留や中止も選べる形で提案する。",
    ["反応", "約束", "選択", "休息"],
  ),
];

// An assessment is a separate, private layer. Do not serialize instances into the public snapshot.
export type Answer = "supports" | "limits" | "none";
export type Review = {
  version: string;
  conditions?: Partial<Record<Condition, boolean>>;
  exceptions?: Record<string, boolean>;
  effects?: Record<string, Answer>;
};
export type Evidence = {
  id: string;
  scope: string;
  kind: string;
  topic: string;
  value: string;
  minutes?: number;
  context?: Review;
};
const edge = (f: Evidence) =>
  JSON.stringify([f.kind, f.topic, f.value, f.minutes ?? null]);
const matches = (f: Evidence, r: Rule) =>
  r.topics.includes(f.topic) || r.topics.includes(f.value);
const unique = (rows: Evidence[]) => [
  ...new Map(rows.map((f) => [edge(f), f])).values(),
];
const ratio = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
export const metrics = {
  overlap:
    "同一場面の重複を除いた本人の枝のうち、規範の話題に端点が一致する割合。適用の確率ではない。",
  influence:
    "本人が支え・制約と結び付けた枝と、そこから明示された原因→結果をたどれる枝の和集合の割合。直接の確認と下流の仮説を区別する。因果効果の推定ではない。",
  unknown:
    "未確認、条件不足、例外、分母なしは影響度不明。該当する全枝を影響なしと確認した場合だけ0%。未回答が残る場合の値は確認済みの起点だけで算出する。",
  scope:
    "比較単位は項目または会話と UTC 日。枝の同一性は種類・両端・分数。異なる規範の得点は合計しない。",
};
export function assess(rows: Evidence[], scope: string) {
  const within = rows.filter((f) => f.scope === scope);
  const all = unique(within.filter((f) => f.kind !== "cue"));
  const annotations = within.filter((f) => f.context?.version === version);
  function resolve(values: (boolean | undefined)[]) {
    const set = new Set(values.filter((x) => typeof x === "boolean"));
    return set.size > 1 ? "conflict" : set.values().next().value;
  }
  const condition = (k: Condition) =>
    resolve(annotations.map((f) => f.context!.conditions?.[k]));
  return rules.map((rule) => {
    const required = rule.requires.map(condition);
    const suggested = rule.requires.filter((k) =>
      within.some((f) => f.kind === "cue" && f.value === conditions[k]),
    );
    const exception = resolve(
      annotations.map((f) => f.context!.exceptions?.[rule.id]),
    );
    const inconsistent =
      rule.requires.some((k) => k === "extended" || k === "longShift") &&
      condition("longShift") === true &&
      condition("extended") === true;
    const status =
      required.includes("conflict") || exception === "conflict" || inconsistent
        ? "conflict"
        : required.includes(false)
          ? "excluded"
          : exception === true
            ? "exception"
            : required.every((v) => v === true) && exception === false
              ? "candidate"
              : "unknown";
    const shared = all.filter((f) => matches(f, rule));
    const direct: Evidence[] = [],
      unanswered: Evidence[] = [],
      neutral: Evidence[] = [],
      ambiguous: Evidence[] = [];
    const directions = new Set<Answer>();
    for (const f of shared) {
      const answers = new Set(
        annotations
          .filter((x) => edge(x) === edge(f))
          .map((x) => x.context!.effects?.[rule.id])
          .filter(
            (a): a is Answer =>
              a === "supports" || a === "limits" || a === "none",
          ),
      );
      const [a] = answers;
      if (answers.size > 1) ambiguous.push(f);
      else if (!a) unanswered.push(f);
      else if (a === "none") neutral.push(f);
      else {
        directions.add(a);
        direct.push(f);
      }
    }
    const reached = new Set(direct.map(edge));
    const targets = new Set(
      direct.map((f) => (f.kind === "choice" ? f.value : f.topic)),
    );
    const indirect: Evidence[] = [];
    if (status === "candidate" && !ambiguous.length) {
      for (const label of targets) {
        for (const f of all) {
          if (
            f.kind !== "cause" ||
            f.value !== label ||
            reached.has(edge(f)) ||
            neutral.includes(f)
          )
            continue;
          reached.add(edge(f));
          indirect.push(f);
          targets.add(f.topic);
        }
      }
    }
    const measurable =
      status === "candidate" &&
      !ambiguous.length &&
      shared.length > 0 &&
      (direct.length > 0 || !unanswered.length);
    return {
      rule,
      status,
      required,
      suggested,
      exception,
      shared,
      total: all.length,
      overlap: ratio(shared.length, all.length),
      direct,
      indirect,
      unanswered,
      ambiguous,
      directions: [...directions],
      influence: measurable ? ratio(reached.size, all.length) : null,
    };
  });
}
export function localQuestions(rows: Evidence[], scope: string): string[] {
  const active = assess(rows, scope).filter(
    (a) => a.influence !== null && a.direct.length > 0,
  );
  const boundary = active.find((a) => a.rule.id === "safety");
  if (boundary) return [boundary.rule.question];
  return active
    .sort((a, b) => b.direct.length - a.direct.length)
    .slice(0, 2)
    .map(
      (a) =>
        "本人が関連を確認した観点（" +
        a.directions
          .map((d) => (d === "supports" ? "支え" : "制約"))
          .join("・") +
        "）。" +
        a.rule.question,
    );
}
export const demo: Evidence[] = [
  {
    id: "a",
    scope: "demo",
    kind: "cause",
    topic: "休息",
    value: "仕事",
    context: {
      version,
      conditions: { rest: true },
      exceptions: { rest: false },
      effects: { rest: "supports" },
    },
  },
  { id: "b", scope: "demo", kind: "cause", topic: "集中", value: "休息" },
  { id: "c", scope: "demo", kind: "cause", topic: "約束", value: "集中" },
  { id: "d", scope: "demo", kind: "choice", topic: "選択", value: "家族" },
];

// Exact first-person statements about work and commitments seed questions only.
// No inference from names, pronouns, household membership, location, or religion.
export function cues(text: string): Condition[] {
  const result = new Set<Condition>();
  for (const s of text
    .normalize("NFKC")
    .slice(0, 4000)
    .split(/[。！!\n]/)
    .map((t) => t.trim())) {
    if (/^(私は)?日本で(働いている|勤務している|働いています)$/.test(s))
      result.add("jpWork");
    if (/^(今は)?勤務時間外(です)?$/.test(s)) result.add("off");
    if (/^(私は)?約束を引き受けた$/.test(s)) result.add("promised");
    const t = s.match(
      /^(今日の)?実働(は)?([0-9]{1,2})時間(?:([0-9]{1,2})分)?(です)?$/,
    );
    if (t) {
      const minutes = Number(t[4] ?? 0),
        total = Number(t[3]) * 60 + minutes;
      if (minutes < 60 && total <= 1440 && total > 360)
        result.add(total > 480 ? "extended" : "longShift");
    }
  }
  return [...result];
}
export type ContextEdit =
  | { type: "condition"; key: Condition; value: boolean | undefined }
  | { type: "exception"; key: string; value: boolean | undefined }
  | { type: "impact"; key: string; id: string; value: Answer | undefined }
  | { type: "clear" };
export function revise<T extends Evidence>(
  rows: T[],
  scope: string,
  change: ContextEdit,
): T[] {
  const within = rows.filter((row) => row.scope === scope);
  if (!within.length) return rows;
  const result = assess(rows, scope);
  const matched =
    change.type === "impact"
      ? result.find(
          (a) =>
            a.rule.id === change.key &&
            a.status === "candidate" &&
            a.shared.some((f) => f.id === change.id),
        )
      : undefined;
  if (change.type === "impact" && !matched) return rows;
  const selected =
    change.type === "impact"
      ? within.find((f) => f.id === change.id)
      : undefined;
  const reset =
    change.type === "condition"
      ? rules
          .filter(
            (r) =>
              r.requires.includes(change.key) ||
              (["longShift", "extended"].includes(change.key) &&
                ["break45", "break60"].includes(r.id)),
          )
          .map((r) => r.id)
      : [];
  return rows.map((row) => {
    if (row.scope !== scope) return row;
    const copy = { ...row };
    delete copy.context;
    if (change.type === "clear") return copy;
    const current = row.context?.version === version ? row.context : undefined;
    const checks = { ...current?.conditions },
      exceptions = { ...current?.exceptions },
      effects = { ...current?.effects };
    if (change.type === "condition") {
      delete checks[change.key];
      if (row === within[0] && change.value !== undefined)
        checks[change.key] = change.value;
      for (const key of reset) {
        delete exceptions[key];
        delete effects[key];
      }
    }
    if (change.type === "exception") {
      delete exceptions[change.key];
      delete effects[change.key];
      if (row === within[0] && change.value !== undefined)
        exceptions[change.key] = change.value;
    }
    if (change.type === "impact" && selected && edge(selected) === edge(row)) {
      delete effects[change.key];
      if (row === selected && change.value) effects[change.key] = change.value;
    }
    if (
      Object.keys(checks).length +
      Object.keys(exceptions).length +
      Object.keys(effects).length
    )
      copy.context = { version, conditions: checks, exceptions, effects };
    return copy;
  });
}
