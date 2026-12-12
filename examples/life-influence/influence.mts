// Spirit in Physics. Research vocabulary, not a profile or a causal model of any person.
// Additions and changes to the stable codes require a new published version.
export const revision = "life-influence-2026-12-12-v1";
export const contextRoot =
  "bafyreibrvhlpvpytagvrv4xgb3ryftg2udikd67czn4fenzpjaudom2tnu";
export const references = {
  time: [
    "Pew Research Center · Age, period and cohort",
    "https://www.pewresearch.org/decoded/2023/05/22/assessing-the-effects-of-generation-using-age-period-cohort-analysis/",
    "年齢、観測時代、出生集団の識別上の限界",
  ],
  environment: [
    "WHO · Social determinants of health",
    "https://www.who.int/news-room/fact-sheets/detail/social-determinants-of-health",
    "生育・労働・生活を取り巻く条件の分類を参照",
  ],
  network: [
    "Shalizi & Thomas · Homophily and contagion",
    "https://pubmed.ncbi.nlm.nih.gov/22523436/",
    "似た考えの人を選んだ可能性と、接して変化した可能性",
  ],
  story: [
    "Green & Brock · Public narratives",
    "https://pubmed.ncbi.nlm.nih.gov/11079236/",
    "物語への没入と評価を調べた実験。作品一般への外挿は仮説",
  ],
  media: [
    "Reuters Institute · Digital News Report 2025",
    "https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/dnr-executive-summary",
    "報道機関、個人発信者、配信媒体を区別する参考",
  ],
  pressure: [
    "Barber & Santuzzi · Workplace telepressure",
    "https://pubmed.ncbi.nlm.nih.gov/25365629/",
    "仕事上の連絡に返信したくなる圧力。私信への外挿は仮説",
  ],
  provenance: [
    "W3C · PROV-DM",
    "https://www.w3.org/TR/prov-dm/",
    "原資料、引用、派生の区別を参考に同一由来を明示",
  ],
  local: [
    "Spirit in Physics · 外部前提の初版",
    "https://yataverse.com/ontology/viewer?cid=" + contextRoot,
    "独自の探索分類。本人の確認前は仮説",
  ],
} as const;

// Mechanism, working assumption, choice, possible undesirable effect, rival explanation, discriminating question.
export const paths = {
  example: [
    "手本をまねる",
    "この人のやり方なら自分にも必要だ",
    "手本と同じ道を選ぶ",
    "自分に合う別案を見落とす",
    "先に自分の価値観があり手本を選んだ",
    "その人を知る前から同じ選択をしていた？",
  ],
  story: [
    "物語に自分を重ねる",
    "この結末が自分にも当てはまる",
    "物語に沿って行動する",
    "他の結末を考えにくくなる",
    "共感はしたが選択の基準は別にある",
    "作品のどこを取り入れ、どこは変えたい？",
  ],
  belonging: [
    "所属を守る",
    "断れば仲間でいられない",
    "多数派に合わせる",
    "自分の希望を伝えにくくなる",
    "合意した具体的な分担がある",
    "同じ集団の中に別の選び方もある？",
  ],
  authority: [
    "権威を信頼する",
    "専門家や上位者の提案には従うべきだ",
    "勧められた案を優先する",
    "根拠や適用条件が未確認になる",
    "実際に権限や契約上の義務がある",
    "提案と決定済みの条件をどう区別できる？",
  ],
  urgency: [
    "即時対応への期待",
    "今返さないと信用を失う",
    "返信を先にする",
    "休息や集中の時間が減る",
    "期限や緊急性が明示されていた",
    "返事の必要な時刻はどこで決まった？",
  ],
  salience: [
    "繰り返し目に入る",
    "よく見るので重要で確からしい",
    "同じ論点に注意を向ける",
    "別の情報源を確かめなくなる",
    "転載が多いだけ、または自分から検索していた",
    "元をたどると別々の情報はいくつある？",
  ],
  threat: [
    "損失や危険への備え",
    "一度でも失敗したら取り戻せない",
    "回避を優先する",
    "望む機会も見送る",
    "実際に取り返せない危険がある",
    "守りたい境界を保って選べる範囲はある？",
  ],
  timing: [
    "時代の基準と比較する",
    "この時期までに達成すべきだ",
    "周囲の節目に合わせる",
    "今の事情に合わない予定を組む",
    "制度や応募の期限が実在する",
    "当時と今で変わった条件は何だろう？",
  ],
  cost: [
    "資源を確保する",
    "余裕がないので他の方法はない",
    "時間や費用の少ない方を優先する",
    "長期的に大切なことを後回しにする",
    "実際に使える資源が足りない",
    "今、動かせない上限はどれ？",
  ],
  default: [
    "初期設定を受け入れる",
    "最初に示された選択肢が標準だ",
    "以前と同じ設定を選ぶ",
    "別の選択肢に気づきにくい",
    "比較して意図的に選んでいる",
    "最初に示された案が違っても選ぶ？",
  ],
  reward: [
    "評価や報酬を求める",
    "測られる結果だけに価値がある",
    "目に見える成果を先にする",
    "測られない目的が置き去りになる",
    "その指標が目的をよく表している",
    "評価がなくても大切にしたい成果は？",
  ],
  consistency: [
    "一貫性を守る",
    "前に決めたことは変えられない",
    "過去の選択を続ける",
    "新しい状況に合わせにくい",
    "合意が今も有効で続けたい",
    "約束した結果と変えられる方法を分けると？",
  ],
  support: [
    "支えから選択肢が増える",
    "支援を受けるには同じ形で返すべきだ",
    "相手の希望を優先する",
    "助けを求めにくくなる",
    "返礼の条件はなく安心して試せた",
    "助けのおかげで選べるようになったことは？",
  ],
  resistance: [
    "反発や反面教師",
    "あの人と同じ選択はしてはいけない",
    "反対の選択をする",
    "役立つ部分まで避ける",
    "自分に合わない理由を別に持っていた",
    "相手と切り離したらどちらを選びたい？",
  ],
  energy: [
    "使える力や余白の変動",
    "いつでも同じペースで動くべきだ",
    "余白を減らす",
    "休息や判断の時間が足りなくなる",
    "一時的な予定変更や負荷がある",
    "今日の余力に合わせて何を減らせる？",
  ],
  reflection: [
    "振り返りと再解釈",
    "過去の結果は次も同じだ",
    "慣れた判断を繰り返す",
    "条件の変化に気づきにくい",
    "経験を意識的に活用できた",
    "以前の前提で今は成立しないものがある？",
  ],
} as const;
export type Path = keyof typeof paths;
// Each default path is a prompt for exploration, never an attribution.
function family(
  id: string,
  title: string,
  via: Path,
  source: keyof typeof references,
  norm: string,
  list: string,
) {
  return { id, title, via, source, norm, items: list.split("｜") };
}
export const families = [
  family(
    "era",
    "時代と世代",
    "timing",
    "time",
    "custom",
    "出生コホート｜体験時の年代｜現在の年齢層｜時代の価値観｜景気と雇用｜戦争と社会変動｜災害・感染症流行｜技術の普及｜制度改正｜世代間の語り",
  ),
  family(
    "stage",
    "人生の節目",
    "timing",
    "time",
    "habit",
    "幼少期の環境｜進学・受験｜就職｜移住・転居｜独立・起業｜転職・失職｜恋愛・結婚・別れ｜出産・子育て｜介護・死別｜引退・再出発",
  ),
  family(
    "home",
    "家庭と身近な人",
    "belonging",
    "network",
    "roles",
    "親・養育者｜祖父母・親族｜きょうだい｜パートナー｜子ども｜同居人｜家族の暗黙の役割｜家庭内の言葉｜家族史・受け継いだ物語",
  ),
  family(
    "person",
    "影響を受けた人物",
    "example",
    "network",
    "belief",
    "友人・同級生｜師匠・教師｜先輩・後輩｜憧れの人物｜歴史上の人物｜著者・研究者｜アーティスト｜選手・指導者｜思想家・宗教者｜反面教師・ライバル",
  ),
  family(
    "work",
    "仕事と権限",
    "authority",
    "environment",
    "contract",
    "上司｜同僚・部下｜顧客｜取引先｜出資者｜組織の創業者｜職業規範｜暗黙の社内慣習｜評価制度｜勤務シフト",
  ),
  family(
    "community",
    "集団と居場所",
    "belonging",
    "network",
    "custom",
    "学校・部活｜地域社会｜自治会｜趣味の集まり｜オンライン共同体｜ファン文化｜労働組合｜宗教共同体｜支援・自助の集まり｜社会運動",
  ),
  family(
    "culture",
    "言語・信条・文化",
    "consistency",
    "local",
    "belief",
    "母語・方言｜ことわざ｜伝統・儀礼｜哲学・倫理｜聖典・教義｜個人の信条｜食や服装の慣習｜ジェンダー規範｜世間体｜複数文化間の経験",
  ),
  family(
    "story",
    "作品と物語",
    "story",
    "story",
    "belief",
    "小説・詩｜漫画・絵本｜映画・ドラマ｜アニメ｜ゲーム｜音楽・歌詞｜演劇・舞台｜美術・写真｜登場人物｜作中の言葉・結末",
  ),
  family(
    "study",
    "学びと専門知",
    "authority",
    "local",
    "habit",
    "教科書｜授業・講義｜専門書｜論文｜自己啓発書｜研修・資格｜講演｜辞書・百科事典｜チュートリアル｜データ・統計",
  ),
  family(
    "news",
    "ニュースと継続的な関心",
    "salience",
    "media",
    "custom",
    "新聞・通信社｜テレビ・ラジオ報道｜地方報道｜専門ニュース｜海外報道｜継続して追う話題｜独立系メディア｜解説・論説｜速報｜訂正・検証記事",
  ),
  family(
    "account",
    "フォロー先と発信者",
    "example",
    "media",
    "belief",
    "知人のアカウント｜記者・解説者｜専門家のアカウント｜動画配信者｜匿名の発信者｜企業・ブランド｜公的機関｜キュレーター｜コミュニティ管理者｜自動投稿・ボット",
  ),
  family(
    "mail",
    "メールと通知",
    "urgency",
    "pressure",
    "async",
    "個人的なメール｜仕事のメール｜顧客の依頼｜同報・CC｜メールマガジン｜メーリングリスト｜転送メール｜サービスからの通知｜広告・勧誘｜カレンダー招待",
  ),
  family(
    "messages",
    "対話と私的な連絡",
    "support",
    "pressure",
    "promise",
    "対面の会話｜電話・通話｜手紙｜ダイレクトメッセージ｜グループチャット｜会議｜コメント・返信｜口コミ・噂｜助言・相談｜称賛・批判",
  ),
  family(
    "distribution",
    "情報選択と拡散",
    "salience",
    "provenance",
    "habit",
    "検索結果の順位｜おすすめ欄｜トレンド｜共有・再投稿｜引用・切り抜き｜翻訳・要約｜ニュース集約｜関連動画と自動再生｜プッシュ通知｜情報の欠落・非表示",
  ),
  family(
    "ai",
    "AI と判断支援",
    "default",
    "local",
    "habit",
    "会話型AI｜自動要約｜エージェントの提案｜過去の会話メモリ｜生成コンテンツ｜スコア・ランキング｜予測システム｜自動補完｜候補の初期値｜選択肢の並び",
  ),
  family(
    "market",
    "消費と社会的評価",
    "reward",
    "local",
    "custom",
    "広告｜スポンサー付き投稿｜口コミ・レビュー｜人気順位｜いいね・閲覧数｜限定販売｜ポイント・割引｜比較サイト｜ブランドの物語｜流行",
  ),
  family(
    "rules",
    "法・制度・取り決め",
    "authority",
    "local",
    "contract",
    "法令・条例｜行政手続｜契約書｜就業規則｜利用規約｜職場の手順｜期限・予約｜約束・口約束｜守秘義務｜権利・例外・撤回",
  ),
  family(
    "resources",
    "経済と時間",
    "cost",
    "environment",
    "rest",
    "所得・貯蓄｜固定費｜負債｜扶養と生活費｜資産・相続｜可処分時間｜締切の集中｜育児・介護の分担｜援助の有無｜埋没費用",
  ),
  family(
    "place",
    "場所とアクセス",
    "cost",
    "environment",
    "ward",
    "地域・国｜住居・騒音｜都市・農村｜交通・通勤｜気候・季節｜自然環境｜通信環境｜医療や教育への距離｜バリアと配慮｜安全な場所の有無",
  ),
  family(
    "technology",
    "道具と生活の仕組み",
    "default",
    "local",
    "async",
    "スマートフォン｜通知設定｜既読表示｜仕事のツール｜予定表｜アプリの初期値｜連続利用記録｜定期購入｜アクセス権限｜自動化ルール",
  ),
  family(
    "state",
    "身体・気分・余力",
    "energy",
    "environment",
    "rest",
    "睡眠と疲れ｜空腹・食事｜体調の変化｜時間帯｜運動と休養｜忙しさ｜気分｜孤独感｜安心感｜緊張の強さ",
  ),
  family(
    "past",
    "経験と記憶",
    "reflection",
    "local",
    "safety",
    "成功体験｜失敗体験｜賞罰の経験｜喪失｜危険の記憶｜守りたい境界｜助けられた経験｜過去の自分の選択｜日記・写真｜思い出した言葉",
  ),
  family(
    "self",
    "内側の判断基準",
    "consistency",
    "local",
    "habit",
    "目標・理想の自分｜信念・価値観｜自己イメージ｜習慣｜思い込み｜完璧さへの期待｜白黒思考｜後悔や罪悪感｜自己宣言｜既にした約束",
  ),
  family(
    "alternatives",
    "別の可能性",
    "resistance",
    "network",
    "habit",
    "元からの好み｜情報の選び方｜同じ出来事への反応｜偶然の一致｜選ばなかった案｜反対意見｜接触しなかった情報｜不在の支援者｜成功例だけの観察｜分類外の要因",
  ),
];
export const vocabulary = families.flatMap((f) =>
  f.items.map((name, i) => ({ code: f.id + "." + (i + 1), name, group: f.id })),
);

export const media = {
  face: "対面・身近な環境",
  work: "原作・原資料",
  classroom: "学びの場",
  print: "紙・出版",
  news: "ニュース・放送",
  account: "フォロー中のアカウント",
  post: "投稿・引用・転載",
  search: "検索・推薦",
  video: "映像・配信",
  audio: "音声・ポッドキャスト",
  mail: "メール・転送",
  chat: "私信・チャット",
  ai: "AI の応答",
  notice: "通知・案内",
  experience: "自分の経験・記憶",
  other: "その他",
} as const;
export const contacts = {
  follow: "フォロー・購読のみ",
  delivered: "届いただけ",
  seen: "読んだ・見た・聞いた",
  lived: "体験した・実践した",
  unknown: "未確認",
} as const;
export const timeline = {
  unknown: "前後は不明",
  before: "判断より前",
  after: "判断より後",
} as const;
export const impressions = {
  unknown: "未確認",
  limits: "制約になった",
  supports: "支えになった",
  none: "影響はなかった",
} as const;
export const frequency = {
  unknown: "未確認",
  once: "一度",
  repeated: "繰り返し",
  continuous: "日常的",
} as const;
export const eras = [
  "不明",
  "1940年代以前",
  ...Array.from({ length: 8 }, (_, i) => String(1950 + i * 10) + "年代"),
];
export const ages = [
  "不明",
  "10歳未満",
  ...Array.from({ length: 8 }, (_, i) => String(10 + i * 10) + "代"),
  "90歳以上",
];
export const method = {
  order:
    "出生年代、接触した時代、接触時の年齢層を別に記録する。重なる年代を推定で補わない。年代は分析用の区分で因果の識別には使わない。",
  exposure:
    "フォロー・配信と、見聞き・体験は別。本人が判断より前の接触と結びつけた枝のみを算入する。頻度を因果の強さに変換しない。",
  overlap:
    "先行する接触を本人が結びつけた枝の数 ÷ 同じ場面の全枝数。外部規範の話題一致率とは別の接触重複度。",
  reach:
    "支え・制約と確認した直接の枝と、そこから本人の原因→結果をたどれる枝の和集合 ÷ 全枝数。下流は仮説。未確認・矛盾は保留。全該当枝を影響なしと確認した場合だけ0%。",
  unit: "同一の項目または会話とUTC日。個人の枝は種類、両端、分数で区別する。同じ元情報の転載、複数経路、循環、別の出典から同じ枝への到達を重複計上しない。出典の同一性は手動で指定する。",
  alternatives:
    "時代背景、元からの関心、共通原因、偶然、選択後の接触を比較する。各仮説の出典は分類の参考資料。判断ごとの原因、優先順位や診断は確定しない。",
} as const;

export type Trace = {
  version: string;
  id: string;
  origin: string;
  label: string;
  code: string;
  medium: keyof typeof media;
  contact: keyof typeof contacts;
  order: keyof typeof timeline;
  age: string;
  decade: string;
  cohort: string;
  frequency: keyof typeof frequency;
  via: Path | "unknown";
  effect: keyof typeof impressions;
};
export type BranchFact = {
  id: string;
  scope: string;
  kind: string;
  topic: string;
  value: string;
  minutes?: number;
  influences?: Trace[];
};
export type TraceEdit =
  | { type: "attach"; target: string; trace: Trace }
  | { type: "remove"; id: string }
  | { type: "clear" };
const edge = (x: BranchFact) =>
  JSON.stringify([x.kind, x.topic, x.value, x.minutes ?? null]);
const inSet = (set: object, k: unknown) =>
  typeof k === "string" && Object.hasOwn(set, k);
export const isPrior = (a: Trace) =>
  a.order === "before" && (a.contact === "seen" || a.contact === "lived");
export function consistentTime(a: Trace, scope: string) {
  const year = Number(scope.split(" · ").at(-1)?.slice(0, 4));
  const band = (b: string) =>
    b === "不明"
      ? [-Infinity, Infinity]
      : b === "1940年代以前"
        ? [-Infinity, 1949]
        : [Number(b.slice(0, 4)), Number(b.slice(0, 4)) + 9];
  const [b0, b1] = band(a.cohort),
    [d0, d1] = band(a.decade);
  const min = a.age === "不明" || a.age === "10歳未満" ? 0 : parseInt(a.age);
  const max = a.age === "不明" || a.age === "90歳以上" ? Infinity : min + 9;
  // The birthday may fall after the encounter. Require at least one possible year.
  return (
    Math.max(d0, b0 + min) <=
    Math.min(
      d1,
      b1 + max + 1,
      a.order === "before" && Number.isFinite(year) && year > 0
        ? year
        : Infinity,
    )
  );
}
function valid(a: Trace, scope: string) {
  return (
    a.version === revision &&
    [a.id, a.origin].every(
      (s) => typeof s === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(s),
    ) &&
    typeof a.label === "string" &&
    a.label.length <= 40 &&
    !/[@\r\n]|:\/\//.test(a.label) &&
    vocabulary.some((f) => f.code === a.code) &&
    inSet(media, a.medium) &&
    inSet(contacts, a.contact) &&
    inSet(timeline, a.order) &&
    inSet(frequency, a.frequency) &&
    inSet(impressions, a.effect) &&
    (a.via === "unknown" || inSet(paths, a.via)) &&
    ages.includes(a.age) &&
    eras.includes(a.cohort) &&
    eras.includes(a.decade) &&
    consistentTime(a, scope) &&
    (isPrior(a) || a.effect === "unknown")
  );
}
export function editTraces<T extends BranchFact>(
  rows: T[],
  scope: string,
  e: TraceEdit,
): T[] {
  if (e.type === "attach") {
    const existing = rows
      .filter((f) => f.scope === scope)
      .flatMap((f) => f.influences ?? []);
    if (
      !valid(e.trace, scope) ||
      existing.some((t) => t.id === e.trace.id) ||
      !rows.some(
        (f) => f.scope === scope && f.kind !== "cue" && f.id === e.target,
      )
    )
      throw Error("invalid influence or missing decision");
    const prior = existing.find(
      (t) => t.version === revision && t.origin === e.trace.origin,
    );
    if (prior ? prior.label !== e.trace.label : e.trace.origin !== e.trace.id)
      throw Error("unknown origin");
  }
  return rows.map((f) => {
    if (f.scope !== scope) return f;
    const copy = { ...f };
    if (e.type === "attach") {
      if (f.id !== e.target) return f;
      copy.influences = [...(f.influences ?? []), { ...e.trace }];
    } else {
      const next =
        e.type === "clear"
          ? []
          : (f.influences?.filter((t) => t.id !== e.id) ?? []);
      if (next.length) copy.influences = next;
      else delete copy.influences;
    }
    return copy;
  });
}
export function traceReport(rows: BranchFact[], scope: string) {
  const here = rows.filter((f) => f.scope === scope && f.kind !== "cue");
  const distinct = new Map(here.map((f) => [edge(f), f]));
  const events = here.flatMap((f) =>
    (f.influences ?? []).filter((t) => valid(t, scope)).map((t) => ({ t, f })),
  );
  const roots = [...new Set(events.map((x) => x.t.origin))];
  const pct = (n: number) =>
    distinct.size ? Math.round((n * 100) / distinct.size) : null;
  function one(origin: string) {
    const all = events.filter((x) => x.t.origin === origin);
    const direct = new Set<string>(),
      neutral = new Set<string>(),
      pending = new Set<string>(),
      conflicts = new Set<string>();
    const attribution = new Map<string, Set<Trace["effect"]>>();
    for (const { t, f } of all) {
      if (!isPrior(t)) continue;
      const key = edge(f);
      const answers = attribution.get(key) ?? new Set<Trace["effect"]>();
      if (t.effect !== "unknown") answers.add(t.effect);
      attribution.set(key, answers);
    }
    for (const [key, answers] of attribution) {
      if (answers.size > 1) conflicts.add(key);
      else if (!answers.size) pending.add(key);
      else if (answers.has("none")) neutral.add(key);
      else direct.add(key);
    }
    const reached = new Set(direct);
    const labels = new Set(
      [...direct].map((key) => {
        const f = distinct.get(key)!;
        return f.kind === "choice" ? f.value : f.topic;
      }),
    );
    for (const label of labels)
      for (const [key, f] of distinct) {
        if (
          f.kind !== "cause" ||
          f.value !== label ||
          reached.has(key) ||
          neutral.has(key) ||
          conflicts.has(key)
        )
          continue;
        reached.add(key);
        labels.add(f.topic);
      }
    const shared = new Set(attribution.keys());
    const measurable =
      !!shared.size && !conflicts.size && (direct.size > 0 || !pending.size);
    return {
      origin,
      label: all[0].t.label,
      all,
      shared,
      direct,
      reached,
      pending,
      neutral,
      conflicts,
      overlap: shared.size ? pct(shared.size) : null,
      influence: measurable ? pct(reached.size) : null,
    };
  }
  const groups = roots.map(one);
  const union = (k: "shared" | "reached" | "direct" | "conflicts") =>
    new Set(groups.flatMap((g) => [...g[k]]));
  const shared = union("shared"),
    direct = union("direct"),
    reached = union("reached"),
    conflicts = union("conflicts");
  const indirect = [...reached]
    .filter((k) => !direct.has(k))
    .map((k) => distinct.get(k)!);
  const pending = groups.reduce((n, g) => n + g.pending.size, 0);
  const measurable =
    !!shared.size && !conflicts.size && (direct.size > 0 || !pending);
  const tensions = [...shared]
    .filter((k) => {
      const linked = events.filter((x) => isPrior(x.t) && edge(x.f) === k);
      return (
        linked.some((x) => x.t.effect === "supports") &&
        linked.some((x) => x.t.effect === "limits")
      );
    })
    .map((k) => distinct.get(k)!);
  return {
    groups,
    events,
    total: distinct.size,
    shared: shared.size,
    direct: direct.size,
    indirect,
    conflicts: conflicts.size,
    pending,
    tensions,
    overlap: shared.size ? pct(shared.size) : null,
    influence: measurable ? pct(reached.size) : null,
  };
}
export function traceQuestions(rows: BranchFact[], scope: string) {
  const r = traceReport(rows, scope);
  if (r.conflicts)
    return [
      "同じ情報について異なる答えがあります。いまの判断に近いのはどちらですか？",
    ];
  if (r.tensions.length)
    return ["同じ選択に支えと制約の両方があります。どの条件が違いましたか？"];
  if (!r.direct || r.influence === null) return [];
  const last = r.events
    .filter(
      ({ t }) =>
        isPrior(t) && (t.effect === "supports" || t.effect === "limits"),
    )
    .at(-1)!;
  const via = last.t.via;
  // Never interpolate labels, private identities, ages or contact metadata into model prompts.
  return [
    via === "unknown"
      ? "その情報に触れる前から、同じ考えを持っていた？"
      : paths[via][5],
  ];
}
// One neutral invitation for the current turn only. A keyword never creates an event.
export function invitation(text: string) {
  if (
    /メール|メルマガ|転送|ニュース|報道|フォロー|アカウント|SNS|投稿|記事|配信/.test(
      text,
    )
  )
    return [
      "情報源について尋ねる場合、届いただけか、決める前に実際に見たかを区別する。名前や内容は聞かない。",
    ];
  if (
    /影響を受け|憧れ|恩師|師匠|当時|世代|年代|作品|漫画|映画|小説|子どもの頃/.test(
      text,
    )
  )
    return [
      "きっかけを話したい場合だけ、以前からの考えと、後から変わった点を区別する。個人名や過去の詳細は聞かない。",
    ];
  return [];
}
export function dialogueHints(
  background: string[],
  rows: BranchFact[],
  scope: string,
  utterance: string,
  protectBoundary: boolean,
) {
  if (protectBoundary) return background;
  const trace = traceQuestions(rows, scope);
  return [
    ...background.slice(0, 1),
    ...(trace.length ? trace : invitation(utterance)),
  ];
}
