// Curated public-primary-source facts for the 金融・法律 ontology (codex:kinyu-horitsu-ontology-sql).
//
// Every value below was read on the cited public page on RETRIEVED_AT (2026-12-17 JST) unless the row says
// jotai: 'hypothesis'. Excerpts (bassui) are at most 125 characters; yoshi is a paraphrase. MUFGカード and JAL
// objects are not here: they come from the sibling module src/ribo-kiyaku.mts (codex:mufg-jal-ontology-sql) and
// join on the shared ids (jigyosha:mitsubishi-ufj-nicos, kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:<han>).
// Informational only, not legal advice.
import { LAW } from '../../src/kinyu-horitsu.mts';

export const RETRIEVED_AT = '2026-12-17T03:00:00Z';

export interface HoreiCatalogEntry { lawId: string; meisho: string; ryakusho: string | null; shubetsu: 'horitsu' | 'seirei' | 'furei-shorei'; shokanchoId: string }
/** The statutes ingested article by article from the e-Gov 法令API v2 (current revision). */
export const HOREI_CATALOG: HoreiCatalogEntry[] = [
  { lawId: LAW.kappan, meisho: '割賦販売法', ryakusho: '割販法', shubetsu: 'horitsu', shokanchoId: 'meti' },
  { lawId: LAW.kappanRei, meisho: '割賦販売法施行令', ryakusho: null, shubetsu: 'seirei', shokanchoId: 'meti' },
  { lawId: LAW.kappanKisoku, meisho: '割賦販売法施行規則', ryakusho: null, shubetsu: 'furei-shorei', shokanchoId: 'meti' },
  { lawId: LAW.kashikin, meisho: '貸金業法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.kashikinRei, meisho: '貸金業法施行令', ryakusho: null, shubetsu: 'seirei', shokanchoId: 'fsa' },
  { lawId: LAW.kashikinKisoku, meisho: '貸金業法施行規則', ryakusho: null, shubetsu: 'furei-shorei', shokanchoId: 'fsa' },
  { lawId: LAW.risoku, meisho: '利息制限法', ryakusho: '利限法', shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.shusshi, meisho: '出資の受入れ、預り金及び金利等の取締りに関する法律', ryakusho: '出資法', shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.minpo, meisho: '民法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.shoho, meisho: '商法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.shohisha, meisho: '消費者契約法', ryakusho: '消契法', shubetsu: 'horitsu', shokanchoId: 'caa' },
  { lawId: LAW.denshi, meisho: '電子消費者契約に関する民法の特例に関する法律', ryakusho: '電子消費者契約法', shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.tokusho, meisho: '特定商取引に関する法律', ryakusho: '特商法', shubetsu: 'horitsu', shokanchoId: 'caa' },
  { lawId: LAW.kojin, meisho: '個人情報の保護に関する法律', ryakusho: '個人情報保護法', shubetsu: 'horitsu', shokanchoId: 'ppc' },
  { lawId: LAW.ginko, meisho: '銀行法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.shinkin, meisho: '信用金庫法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.kyodoKumiai, meisho: '協同組合による金融事業に関する法律', ryakusho: '協金法', shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.shikin, meisho: '資金決済に関する法律', ryakusho: '資金決済法', shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.hanshu, meisho: '犯罪による収益の移転防止に関する法律', ryakusho: '犯収法', shubetsu: 'horitsu', shokanchoId: 'npa' },
  { lawId: LAW.kinsho, meisho: '金融商品取引法', ryakusho: '金商法', shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.kinyuService, meisho: '金融サービスの提供及び利用環境の整備等に関する法律', ryakusho: '金融サービス提供法', shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.yokinHoken, meisho: '預金保険法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: '346CO0000000111', meisho: '預金保険法施行令', ryakusho: null, shubetsu: 'seirei', shokanchoId: 'fsa' },
  { lawId: LAW.yokinshaHogo, meisho: '偽造カード等及び盗難カード等を用いて行われる不正な機械式預貯金払戻し等からの預貯金者の保護等に関する法律', ryakusho: '預金者保護法', shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.furikome, meisho: '犯罪利用預金口座等に係る資金による被害回復分配金の支払等に関する法律', ryakusho: '振り込め詐欺救済法', shubetsu: 'horitsu', shokanchoId: 'fsa' },
  { lawId: LAW.hasan, meisho: '破産法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.saisei, meisho: '民事再生法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.shihoShoshi, meisho: '司法書士法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.bengoshi, meisho: '弁護士法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'moj' },
  { lawId: LAW.kokuminSeikatsu, meisho: '独立行政法人国民生活センター法', ryakusho: null, shubetsu: 'horitsu', shokanchoId: 'caa' },
];

export const SHOKANCHO = [
  { shokanchoId: 'fsa', meisho: '金融庁', url: 'https://www.fsa.go.jp/' },
  { shokanchoId: 'meti', meisho: '経済産業省', url: 'https://www.meti.go.jp/' },
  { shokanchoId: 'caa', meisho: '消費者庁', url: 'https://www.caa.go.jp/' },
  { shokanchoId: 'moj', meisho: '法務省', url: 'https://www.moj.go.jp/' },
  { shokanchoId: 'ppc', meisho: '個人情報保護委員会', url: 'https://www.ppc.go.jp/' },
  { shokanchoId: 'npa', meisho: '国家公安委員会・警察庁 (JAFIC)', url: 'https://www.npa.go.jp/sosikihanzai/jafic/' },
];

/**
 * 項・号 level paraphrases for the provisions the rules, products and 規約 refer to. Key: `<lawId>:<jo>[:<ko>[:<go>]]`.
 * The article text itself comes from e-Gov; these are paraphrases (not quotations).
 */
export const YOSHI: Record<string, string> = {
  [`${LAW.kappan}:30-2`]: '包括信用購入あっせん業者はカード交付・極度額増額の前に年収・預貯金・債務状況等を調査し包括支払可能見込額を算定する (指定信用情報機関の特定信用情報を使用)。',
  [`${LAW.kappan}:30-2-2`]: '極度額が包括支払可能見込額×所定割合を超えるカード交付・増額を禁止 (過剰与信防止)。',
  [`${LAW.kappan}:30-2-3`]: '包括信用購入あっせん関係受領契約の締結時・弁済金請求時に支払総額・各回支払額・算定根拠等の情報提供義務 (書面交付請求あり)。',
  [`${LAW.kappan}:30-2-4`]: '分割・リボの支払遅滞を理由とする契約解除・期限の利益喪失には20日以上の相当期間を定めた書面 (又は電磁的方法) による催告が必要。反する特約は無効。',
  [`${LAW.kappan}:30-3`]: '分割払い (2条3項1号) の契約解除・不履行時の請求額は支払総額残額+法定利率の遅延損害金が上限。',
  [`${LAW.kappan}:30-4`]: '分割払いの購入者は販売業者に対する抗弁事由をカード会社に対抗できる (抗弁の接続)。不利な特約は無効。政令で定める少額 (4万円未満) は適用外。',
  [`${LAW.kappan}:30-5`]: 'リボ (2条3項2号) の弁済金は遅延損害金→手数料 (時期の早い順)→料率の高い元本 (発生の早い順) に充当されたものとみなし抗弁の接続を準用 (少額基準は現金価格3万8千円)。',
  [`${LAW.kappan}:30`]: '包括信用購入あっせん業者はカード交付時等に支払期間・回数・手数料の料率 (実質年率) 等の取引条件を表示・情報提供しなければならない。',
  [`${LAW.kappan}:35-3-36`]: '経済産業大臣は信用情報提供等業務を行う者を指定信用情報機関として指定できる。',
  [`${LAW.kashikin}:12-8`]: '貸金業者は利息制限法1条の金額を超える利息 (みなし利息を含む) の契約を締結してはならない。',
  [`${LAW.kashikin}:13`]: '貸金業者は貸付けの契約前に顧客の返済能力を調査する義務 (指定信用情報機関の信用情報の使用、一定額超は年収証明)。',
  [`${LAW.kashikin}:13-2`]: '個人過剰貸付契約 (年収等の3分の1を超える貸付け: 総量規制) その他返済能力を超える貸付けの禁止。住宅資金・極度方式等は内閣府令で除外・例外。',
  [`${LAW.kashikin}:13-3`]: '極度方式基本契約は定期的に (所定の場合) 返済能力を再調査し、基準額超過なら極度額減額・新規停止の措置。',
  [`${LAW.kashikin}:16-2`]: '貸付けの契約締結前に貸付条件 (利率・返済方式・賠償額の予定等) を記載した書面の交付義務。',
  [`${LAW.kashikin}:17`]: '貸付けの契約締結時に契約内容を明らかにする書面の交付義務 (極度方式は利用の都度)。',
  [`${LAW.kashikin}:18`]: '弁済を受けたときは受取証書 (受領金額・充当内訳等) を交付する義務。',
  [`${LAW.kashikin}:21`]: '取立て行為の規制: 威迫・私生活の平穏を害する言動、正当な理由のない夜間 (21時〜8時) の連絡・訪問等の禁止。',
  [`${LAW.kashikin}:41-35`]: '加入貸金業者は資金需要者の個人信用情報を加入指定信用情報機関に提供する義務。',
  [`${LAW.kashikin}:41-36`]: '指定信用情報機関への信用情報の提供・利用について資金需要者の同意を取得する義務。',
  [`${LAW.kashikin}:41-39`]: '内閣総理大臣は紛争解決等業務を行う者を指定紛争解決機関として指定できる (貸金業務の金融ADR)。',
  [`${LAW.risoku}:1`]: '金銭消費貸借の利息は元本10万円未満年20%・10万円以上100万円未満年18%・100万円以上年15%を超える部分が無効。',
  [`${LAW.risoku}:4`]: '金銭消費貸借の賠償額の予定は1条の率の1.46倍を超える部分が無効。違約金は賠償額の予定とみなす。',
  [`${LAW.risoku}:5`]: '営業的金銭消費貸借では既存残元本と新規元本の合計額を元本の額とみなして1条を適用。',
  [`${LAW.risoku}:7`]: '営業的金銭消費貸借の賠償額の予定は年20%を超える部分が無効。',
  [`${LAW.shusshi}:5`]: '年109.5%超の利息契約は刑事罰。業として貸付けを行う者は年20%超の利息 (遅延損害金を含む) 契約で刑事罰 (5条2項)。',
  [`${LAW.minpo}:136`]: '期限は債務者の利益のためと推定。期限の利益は放棄できる (繰上返済) が相手方の利益を害することはできない。',
  [`${LAW.minpo}:137`]: '破産手続開始・担保の滅失等・担保供与義務違反のときは債務者は期限の利益を主張できない。',
  [`${LAW.minpo}:404`]: '法定利率は年3%。3年を1期として基準割合の変動に応じ1%単位で見直す。',
  [`${LAW.minpo}:419`]: '金銭債務の不履行の損害賠償は法定利率による (約定利率が高ければ約定利率)。損害の証明不要、不可抗力の抗弁不可。',
  [`${LAW.minpo}:488`]: '同種の数個の債務の弁済充当は、弁済者→受領者の順で指定でき、指定がなければ法定充当 (弁済期・利益の多いもの等)。',
  [`${LAW.minpo}:489`]: '元本のほか利息・費用を支払うべき場合は費用→利息→元本の順に充当。',
  [`${LAW.minpo}:490`]: '当事者が弁済の充当順序を合意したときはその順序による (488条・489条に優先)。',
  [`${LAW.minpo}:548-2`]: '定型取引で定型約款を契約内容とする合意等があれば個別条項にも合意したものとみなす。ただし信義則に反し相手方の利益を一方的に害する条項は合意しなかったものとみなす。',
  [`${LAW.minpo}:548-3`]: '定型約款準備者は相手方の請求があれば定型約款の内容を示さなければならない。',
  [`${LAW.minpo}:548-4`]: '定型約款の変更は相手方の一般の利益に適合するか契約目的に反せず合理的な場合に、効力発生時期を定めインターネット等で周知して行える。',
  [`${LAW.minpo}:166`]: '債権は権利を行使できることを知った時から5年、行使できる時から10年で時効消滅。',
  [`${LAW.minpo}:705`]: '債務の不存在を知って弁済した者は返還を請求できない (非債弁済)。',
  [`${LAW.shohisha}:9`]: '解除に伴う違約金は平均的損害を超える部分が無効。金銭支払遅延の損害賠償の予定は年14.6%を超える部分が無効 (1項2号)。',
  [`${LAW.shohisha}:10`]: '任意規定に比べ消費者の権利を制限・義務を加重し信義則に反して消費者の利益を一方的に害する条項は無効。',
  [`${LAW.shohisha}:11`]: '消費者契約の条項の効力は民法・商法のほか、他の法律に別段の定めがあればそれによる (利息制限法等が優先)。',
  [`${LAW.denshi}:3`]: '電子消費者契約で事業者が確認措置を講じなかった場合、消費者の操作ミス (重大な過失) による錯誤取消しを事業者は主張制限できない。',
  [`${LAW.kojin}:27`]: '個人データの第三者提供には原則として本人の同意が必要 (法令に基づく場合等の例外、オプトアウト届出)。',
  [`${LAW.ginko}:12-3`]: '銀行は預金者等に対し預金等に係る契約内容その他参考となる情報の提供 (説明) 義務を負う。',
  [`${LAW.ginko}:52-62`]: '内閣総理大臣は銀行業務に係る紛争解決等業務を行う者を指定紛争解決機関として指定できる (金融ADR)。',
  [`${LAW.hanshu}:4`]: '特定事業者 (銀行・クレジットカード事業者等) は特定取引の際に本人特定事項等の取引時確認を行う義務。',
  [`${LAW.hanshu}:8`]: '特定事業者は疑わしい取引を行政庁に届け出る義務。',
  [`${LAW.yokinHoken}:54`]: '一般預金等の保険金は一金融機関一預金者あたり保険基準額 (元本1,000万円: 施行令6条の3) とその利息等まで。',
  [`${LAW.yokinHoken}:54-2`]: '決済用預金 (無利息・要求払い・決済サービス提供) は全額保護。',
  '346CO0000000111:6-3': '預金保険法54条2項の保険基準額は1,000万円。',
  [`${LAW.yokinshaHogo}:4`]: '偽造カード等による機械式払戻しは、預貯金者の故意又は (金融機関が善意無過失のとき) 重大な過失がなければ効力を有しない。',
  [`${LAW.yokinshaHogo}:5`]: '盗難カード等による払戻しは、速やかな通知等の要件を満たせば補てん対象 (過失があれば4分の3、重過失等は対象外)。',
  [`${LAW.hasan}:252`]: '免責不許可事由 (財産隠匿・浪費又は賭博による著しい財産減少・詐術による信用取引等) がなければ免責許可。裁量免責あり。',
  [`${LAW.hasan}:253`]: '免責許可決定により破産債権の責任を免れる (租税・悪意の不法行為・養育費等の非免責債権を除く)。',
  [`${LAW.saisei}:221`]: '小規模個人再生: 継続的収入の見込みがあり再生債権総額 (住宅ローン等を除く) 5,000万円以下の個人が利用可。',
  [`${LAW.saisei}:231`]: '小規模個人再生の最低弁済額: 基準債権3,000万円以下なら5分の1又は100万円の多い額 (上限300万円)、3,000万円超5,000万円以下は10分の1。',
  [`${LAW.saisei}:239`]: '給与所得者等再生: 給与等の定期収入があり変動幅が小さい個人が利用可 (可処分所得2年分以上の弁済要件)。',
  [`${LAW.shihoShoshi}:3`]: '認定司法書士は簡易裁判所の訴訟代理・裁判外和解 (紛争の目的の価額が裁判所法33条1項1号の額 = 140万円以下) を行える (任意整理の代理範囲)。',
  [`${LAW.bengoshi}:72`]: '弁護士又は弁護士法人でない者は報酬目的で法律事務 (債務整理の代理等) を業として取り扱えない。',
  [`${LAW.kinyuService}:4`]: '金融商品販売業者等の重要事項説明義務 (旧金融商品販売法)。',
};

/** Articles whose 項 (and 号) also get rows, beyond the article-level row every article gets. */
export const KO_LEVEL = new Set(Object.keys(YOSHI).map((k) => k.split(':').slice(0, 2).join(':')));

// ── Institutions: 指定信用情報機関, 指定紛争解決機関, 相談窓口, 協会, 預金保険機構 ───────────────────────────

const R = RETRIEVED_AT;
const obs = (sourceUrl: string, confidence = 0.9, han = '2026-12-17 閲覧') => ({ sourceUrl, retrievedAt: R, han, confidence, jotai: 'observed' as const });
const hyp = (sourceUrl: string, chuki: string, confidence = 0.6) => ({ sourceUrl, retrievedAt: R, han: '2026-12-17 時点 (未照合)', confidence, jotai: 'hypothesis' as const, chuki });

export const KIKAN = [
  { kikanId: 'kikan:cic', meisho: '株式会社シー・アイ・シー (CIC)', shubetsu: 'shitei-shinyo-joho-kikan', konkyoHoreiJoId: `horei:${LAW.kappan}:jo35-3-36`, shokanchoId: 'meti', url: 'https://www.cic.co.jp/', yoshi: '割賦販売法及び貸金業法に基づく指定信用情報機関 (クレジット会社・消費者金融等が加盟)。本人開示は窓口・インターネット・郵送。', taisho: 'kappan,kashikin', ...obs('https://www.cic.co.jp/', 0.85) },
  { kikanId: 'kikan:jicc', meisho: '株式会社日本信用情報機構 (JICC)', shubetsu: 'shitei-shinyo-joho-kikan', konkyoHoreiJoId: `horei:${LAW.kashikin}:jo41-13`, shokanchoId: 'fsa', url: 'https://www.jicc.co.jp/', yoshi: '貸金業法に基づく指定信用情報機関 (消費者金融・信販・銀行系等が加盟)。', taisho: 'kashikin', ...obs('https://www.jicc.co.jp/', 0.85) },
  { kikanId: 'kikan:ksc', meisho: '全国銀行個人信用情報センター (KSC)', shubetsu: 'shinyo-joho-kikan', konkyoHoreiJoId: null, shokanchoId: null, url: 'https://www.zenginkyo.or.jp/pcic/', yoshi: '一般社団法人全国銀行協会が設置・運営する個人信用情報機関 (銀行・信金・信組等が加盟)。法令上の指定信用情報機関ではない。', taisho: 'ginko', ...obs('https://www.zenginkyo.or.jp/pcic/', 0.8) },
  { kikanId: 'kikan:zenginkyo-adr', meisho: '全国銀行協会相談室・あっせん委員会', shubetsu: 'shitei-funso-kaiketsu-kikan', konkyoHoreiJoId: `horei:${LAW.ginko}:jo52-62`, shokanchoId: 'fsa', url: 'https://www.zenginkyo.or.jp/adr/', yoshi: '銀行法に基づく指定紛争解決機関。銀行取引の相談・苦情処理・あっせん (紛争解決手続)。', taisho: 'ginko', ...obs('https://www.zenginkyo.or.jp/adr/', 0.9) },
  { kikanId: 'kikan:jfsa-adr', meisho: '日本貸金業協会 貸金業相談・紛争解決センター', shubetsu: 'shitei-funso-kaiketsu-kikan', konkyoHoreiJoId: `horei:${LAW.kashikin}:jo41-39`, shokanchoId: 'fsa', url: 'https://www.j-fsa.or.jp/', yoshi: '貸金業法に基づく指定紛争解決機関。貸金業者 (カード会社のキャッシング部分を含む) との紛争の相談・苦情・紛争解決、債務相談。', taisho: 'kashikin', ...obs('https://www.j-fsa.or.jp/', 0.9) },
  { kikanId: 'kikan:jfsa', meisho: '日本貸金業協会', shubetsu: 'nintei-kyokai', konkyoHoreiJoId: `horei:${LAW.kashikin}:jo25`, shokanchoId: 'fsa', url: 'https://www.j-fsa.or.jp/', yoshi: '貸金業法に基づく認定貸金業協会。自主規制規則・総量規制等の消費者向け解説。', taisho: 'kashikin', ...obs('https://www.j-fsa.or.jp/', 0.85) },
  { kikanId: 'kikan:j-credit', meisho: '一般社団法人日本クレジット協会', shubetsu: 'nintei-kappan-kyokai', konkyoHoreiJoId: `horei:${LAW.kappan}:jo35-18`, shokanchoId: 'meti', url: 'https://www.j-credit.or.jp/', yoshi: '割賦販売法に基づく認定割賦販売協会。自主規制規則、クレジット取引の消費者相談。割賦販売法には指定紛争解決機関制度がない。', taisho: 'kappan', ...obs('https://www.j-credit.or.jp/', 0.85) },
  { kikanId: 'kikan:fsa-adr-list', meisho: '金融庁 金融ADR制度・指定紛争解決機関一覧', shubetsu: 'adr-ichiran', konkyoHoreiJoId: null, shokanchoId: 'fsa', url: 'https://www.fsa.go.jp/policy/adr/index.html', yoshi: '金融分野の裁判外紛争解決制度の概要と、業態別の指定紛争解決機関・機関がない業態の苦情窓口の一覧。', taisho: 'all', ...obs('https://www.fsa.go.jp/policy/adr/index.html', 0.9) },
  { kikanId: 'kikan:kokusen', meisho: '独立行政法人国民生活センター (消費者ホットライン188)', shubetsu: 'sodan-madoguchi', konkyoHoreiJoId: `horei:${LAW.kokuminSeikatsu}:jo10`, shokanchoId: 'caa', url: 'https://www.kokusen.go.jp/', yoshi: '消費生活相談・ADR (重要消費者紛争の和解仲介)。最寄りの消費生活センターは188。', taisho: 'all', ...obs('https://www.kokusen.go.jp/', 0.85) },
  { kikanId: 'kikan:dic', meisho: '預金保険機構', shubetsu: 'yokin-hoken', konkyoHoreiJoId: `horei:${LAW.yokinHoken}:jo54`, shokanchoId: 'fsa', url: 'https://www.dic.go.jp/', yoshi: '預金保険法に基づき金融機関破綻時に預金者を保護 (一般預金等は元本1,000万円と利息等、決済用預金は全額)。ゆうちょ銀行・信金・信組・労金も対象、農漁協は農水産業協同組合貯金保険機構。', taisho: 'ginko,shinkin,shinkumi,rokin', ...obs('https://www.dic.go.jp/', 0.85) },
];

export const SEIDO = [
  { seidoId: 'seido:soryo-kisei', meisho: '総量規制 (年収の3分の1)', bunrui: 'kashitsuke-kisei', konkyoHoreiJoId: `horei:${LAW.kashikin}:jo13-2:ko2`, yoshi: '貸金業者からの個人の借入合計 (住宅ローン等を除く) は年収等の3分の1まで。銀行カードローン・クレジットカードのショッピングは対象外 (銀行は自主規制)。', suuchi: 1 / 3, tani: 'nenshu-hiritsu', kikanId: 'kikan:jfsa' },
  { seidoId: 'seido:jogen-kinri-risoku', meisho: '上限金利 (利息制限法)', bunrui: 'kinri-jogen', konkyoHoreiJoId: `horei:${LAW.risoku}:jo1:ko1`, yoshi: '元本10万円未満20%・100万円未満18%・以上15%。', suuchi: 0.20, tani: 'nenritsu-max', kikanId: null },
  { seidoId: 'seido:jogen-kinri-shusshi', meisho: '刑事上限金利 (出資法)', bunrui: 'kinri-jogen', konkyoHoreiJoId: `horei:${LAW.shusshi}:jo5:ko2`, yoshi: '業として貸付けを行う者は年20%超で刑事罰 (グレーゾーン金利は2010年に撤廃)。', suuchi: 0.20, tani: 'nenritsu-max', kikanId: null },
  { seidoId: 'seido:chien-shohisha', meisho: '消費者契約の遅延損害金上限', bunrui: 'chien-jogen', konkyoHoreiJoId: `horei:${LAW.shohisha}:jo9:ko1:go2`, yoshi: '消費者契約の金銭支払遅延の損害賠償の予定は年14.6%まで。', suuchi: 0.146, tani: 'nenritsu-max', kikanId: null },
  { seidoId: 'seido:chien-eigyoteki', meisho: '営業的金銭消費貸借の遅延損害金上限', bunrui: 'chien-jogen', konkyoHoreiJoId: `horei:${LAW.risoku}:jo7:ko1`, yoshi: 'キャッシング・カードローン等の遅延損害金は年20%まで。', suuchi: 0.20, tani: 'nenritsu-max', kikanId: null },
  { seidoId: 'seido:hotei-riritsu', meisho: '法定利率', bunrui: 'hotei-riritsu', konkyoHoreiJoId: `horei:${LAW.minpo}:jo404:ko2`, yoshi: '年3% (3年ごとに見直し)。分割払いの遅延損害金の上限 (割販法30条の3) に使われる。', suuchi: 0.03, tani: 'nenritsu', kikanId: null },
  { seidoId: 'seido:yokin-hoken-ippan', meisho: '預金保険 一般預金等', bunrui: 'yokin-hoken', konkyoHoreiJoId: 'horei:346CO0000000111:jo6-3:ko1', yoshi: '一金融機関一預金者あたり元本1,000万円までとその利息等。', suuchi: 10_000_000, tani: 'yen', kikanId: 'kikan:dic' },
  { seidoId: 'seido:yokin-hoken-kessai', meisho: '預金保険 決済用預金', bunrui: 'yokin-hoken', konkyoHoreiJoId: `horei:${LAW.yokinHoken}:jo54-2:ko1`, yoshi: '無利息・要求払い・決済サービスを提供できる預金 (当座預金・決済用普通預金) は全額保護。', suuchi: null, tani: 'zengaku', kikanId: 'kikan:dic' },
  { seidoId: 'seido:nini-seiri', meisho: '任意整理', bunrui: 'saimu-seiri', konkyoHoreiJoId: `horei:${LAW.shihoShoshi}:jo3:ko1:go7`, yoshi: '裁判所を通さない債権者との和解。弁護士 (弁護士法72条) 又は1社140万円以下は認定司法書士が代理できる。将来利息カット・分割が一般的 (合意次第)。', suuchi: 1_400_000, tani: 'yen-shiho-shoshi-jogen', kikanId: null },
  { seidoId: 'seido:shokibo-kojin-saisei', meisho: '小規模個人再生', bunrui: 'saimu-seiri', konkyoHoreiJoId: `horei:${LAW.saisei}:jo221:ko1`, yoshi: '再生債権5,000万円以下・継続収入のある個人。最低弁済額は債権額に応じ100万円又は5分の1等 (民事再生法231条)。原則3年 (最長5年) で弁済。', suuchi: 50_000_000, tani: 'yen-saiken-jogen', kikanId: null },
  { seidoId: 'seido:kyuyo-shotokusha-saisei', meisho: '給与所得者等再生', bunrui: 'saimu-seiri', konkyoHoreiJoId: `horei:${LAW.saisei}:jo239:ko1`, yoshi: '定期収入の変動が小さい給与所得者等。可処分所得2年分以上も弁済要件。', suuchi: 50_000_000, tani: 'yen-saiken-jogen', kikanId: null },
  { seidoId: 'seido:jiko-hasan', meisho: '自己破産・免責', bunrui: 'saimu-seiri', konkyoHoreiJoId: `horei:${LAW.hasan}:jo252:ko1`, yoshi: '支払不能の個人が破産手続開始を申し立て、免責許可決定で非免責債権を除く債務の責任を免れる。', suuchi: null, tani: null, kikanId: null },
  { seidoId: 'seido:shiharai-teishi-kouben', meisho: '支払停止の抗弁 (抗弁の接続)', bunrui: 'kouben', konkyoHoreiJoId: `horei:${LAW.kappan}:jo30-4:ko1`, yoshi: '分割は支払総額4万円以上、リボは現金価格3万8千円以上の取引で販売店への抗弁をカード会社に対抗できる (施行令)。', suuchi: 40_000, tani: 'yen-shiharai-sogaku-kagen', kikanId: null },
  { seidoId: 'seido:tonan-card-hoten', meisho: '偽造・盗難キャッシュカードの補てん', bunrui: 'yokinsha-hogo', konkyoHoreiJoId: `horei:${LAW.yokinshaHogo}:jo5:ko1`, yoshi: '盗難キャッシュカードによる不正払戻しは要件を満たせば補てん (預金者に過失があれば4分の3)。', suuchi: 0.75, tani: 'hoten-ritsu-kashitsu', kikanId: null },
].map((x) => ({ ...x, ...obs(`https://laws.e-gov.go.jp/law/${x.konkyoHoreiJoId!.split(':')[1]}`, 0.9, 'e-Gov 現行版') }));

export const GAIDORAIN = [
  { gaidorainId: 'gl:fsa-kantoku-kashikin', meisho: '貸金業者向けの総合的な監督指針', hakkosha: '金融庁', shokanchoId: 'fsa', url: 'https://www.fsa.go.jp/common/law/guide/kashikin.pdf', yoshi: '貸金業法の運用 (返済能力調査、取立て、広告、苦情処理等) に関する監督上の着眼点。', kanrenHoreiId: `horei:${LAW.kashikin}`, ...hyp('https://www.fsa.go.jp/common/law/', 'URL は金融庁「監督指針・事務ガイドライン」一覧から辿る。本文は未取得', 0.6) },
  { gaidorainId: 'gl:fsa-kantoku-ginko', meisho: '主要行等向けの総合的な監督指針 / 中小・地域金融機関向けの総合的な監督指針', hakkosha: '金融庁', shokanchoId: 'fsa', url: 'https://www.fsa.go.jp/common/law/', yoshi: '銀行の顧客説明・苦情処理・反社排除・銀行カードローン (過剰貸付防止) 等の監督上の着眼点。', kanrenHoreiId: `horei:${LAW.ginko}`, ...hyp('https://www.fsa.go.jp/common/law/', '本文は未取得 (一覧ページのみ)', 0.6) },
  { gaidorainId: 'gl:meti-kappan-kantoku', meisho: '割賦販売法 (後払分野) に基づく監督の基本方針', hakkosha: '経済産業省', shokanchoId: 'meti', url: 'https://www.meti.go.jp/policy/economy/consumer/credit/', yoshi: '包括・個別信用購入あっせん業者の監督方針 (支払可能見込額調査、苦情処理、加盟店調査等)。', kanrenHoreiId: `horei:${LAW.kappan}`, ...hyp('https://www.meti.go.jp/policy/economy/consumer/credit/', '本文は未取得', 0.55) },
  { gaidorainId: 'gl:jca-jishu-kisei', meisho: '日本クレジット協会 自主規制規則', hakkosha: '一般社団法人日本クレジット協会', shokanchoId: 'meti', url: 'https://www.j-credit.or.jp/', yoshi: '会員事業者が守る自主規制 (表示・勧誘・支払可能見込額・苦情処理等)。', kanrenHoreiId: `horei:${LAW.kappan}`, ...hyp('https://www.j-credit.or.jp/', '規則本文は未取得', 0.55) },
  { gaidorainId: 'gl:jfsa-jishu-kisei', meisho: '日本貸金業協会 貸金業の業務運営に関する自主規制基本規則', hakkosha: '日本貸金業協会', shokanchoId: 'fsa', url: 'https://www.j-fsa.or.jp/', yoshi: '広告・勧誘・返済能力調査・債務整理時の対応等の自主規制。', kanrenHoreiId: `horei:${LAW.kashikin}`, ...hyp('https://www.j-fsa.or.jp/', '規則本文は未取得', 0.55) },
  { gaidorainId: 'gl:zenginkyo-cardloan', meisho: '全国銀行協会 銀行による消費者向け貸付けに係る申し合わせ (2017)', hakkosha: '一般社団法人全国銀行協会', shokanchoId: 'fsa', url: 'https://www.zenginkyo.or.jp/', yoshi: '銀行カードローンの広告・返済能力確認 (年収証明・他行借入の勘案) に関する自主的な申し合わせ。銀行は総量規制の対象外。', kanrenHoreiId: `horei:${LAW.ginko}`, ...hyp('https://www.zenginkyo.or.jp/', '申し合わせ本文は未取得', 0.6) },
  { gaidorainId: 'gl:ppc-kinyu', meisho: '金融分野における個人情報保護に関するガイドライン', hakkosha: '個人情報保護委員会・金融庁', shokanchoId: 'ppc', url: 'https://www.ppc.go.jp/', yoshi: '金融機関の個人情報・機微情報の取扱い、与信事業での返済能力情報の利用制限等。', kanrenHoreiId: `horei:${LAW.kojin}`, ...hyp('https://www.ppc.go.jp/', '本文は未取得', 0.6) },
];

/** Supreme Court rulings (要旨は言い換え). Not yet collated with the full text on courts.go.jp: hypothesis. */
export const HANREI = [
  { hanreiId: 'hanrei:saihan-h18-01-13', saibansho: '最高裁判所第二小法廷', hanketsubi: '2006-01-13', jikenBango: '平成16(受)1518', jiken: '貸金請求事件 (期限の利益喪失特約とみなし弁済)', yoshi: '利息制限法超過部分の支払を怠ると期限の利益を失う特約の下での支払は、特段の事情がない限り任意性がなく、旧貸金業法43条のみなし弁済は成立しない。', kanrenHoreiJoId: `horei:${LAW.risoku}:jo1:ko1` },
  { hanreiId: 'hanrei:saihan-h17-07-19', saibansho: '最高裁判所第三小法廷', hanketsubi: '2005-07-19', jikenBango: '平成16(受)965', jiken: '取引履歴開示請求', yoshi: '貸金業者は債務者から取引履歴の開示を求められたときは信義則上開示義務を負う。', kanrenHoreiJoId: `horei:${LAW.kashikin}:jo19` },
  { hanreiId: 'hanrei:saihan-h21-01-22', saibansho: '最高裁判所第一小法廷', hanketsubi: '2009-01-22', jikenBango: '平成20(受)468', jiken: '過払金返還請求の消滅時効', yoshi: '過払金充当合意を含む継続的金銭消費貸借では、過払金返還請求権の消滅時効は特段の事情がない限り取引終了時から進行する。', kanrenHoreiJoId: `horei:${LAW.minpo}:jo166:ko1` },
  { hanreiId: 'hanrei:saihan-h15-07-18', saibansho: '最高裁判所第二小法廷', hanketsubi: '2003-07-18', jikenBango: '平成13(受)1032', jiken: '過払金の他の借入金債務への充当', yoshi: '同一貸主との複数の貸付けで生じた過払金は、弁済当時存在する他の借入金債務に充当される (民法489条・491条の準用)。', kanrenHoreiJoId: `horei:${LAW.minpo}:jo489` },
  { hanreiId: 'hanrei:saihan-h23-07-15', saibansho: '最高裁判所第二小法廷', hanketsubi: '2011-07-15', jikenBango: '平成22(オ)863', jiken: '更新料条項と消費者契約法10条', yoshi: '賃貸借の更新料条項は額が高額に過ぎる等の特段の事情がない限り消費者契約法10条により無効とはいえない (約款条項の10条審査の枠組み)。', kanrenHoreiJoId: `horei:${LAW.shohisha}:jo10:ko1` },
].map((x) => ({ ...x, url: 'https://www.courts.go.jp/app/hanrei_jp/search1', ...hyp('https://www.courts.go.jp/app/hanrei_jp/search1', '判例要旨は既知の公刊判例情報による言い換え。裁判所ウェブサイトの判決全文との照合は未了', 0.7) }));

// ── Issuers (curated: product terms read on the issuer's own public page) ──────────────────────────────────

/** Curated issuer slugs, keyed by the registry's 法人番号 or exact name, so registry rows merge into them. */
export const JIGYOSHA_SLUG: { slug: string; meisho: string; keiretsu: string; url: string; houjinBango?: string }[] = [
  { slug: 'jigyosha:jcb', meisho: '株式会社ジェーシービー', keiretsu: 'card-dokuritsu-kei', url: 'https://www.jcb.co.jp/' },
  { slug: 'jigyosha:rakuten-card', meisho: '楽天カード株式会社', keiretsu: 'ryutsu-kei', url: 'https://www.rakuten-card.co.jp/' },
  { slug: 'jigyosha:credit-saison', meisho: '株式会社クレディセゾン', keiretsu: 'ryutsu-kei', url: 'https://www.saisoncard.co.jp/' },
  { slug: 'jigyosha:smbc-card', meisho: '三井住友カード株式会社', keiretsu: 'ginko-kei', url: 'https://www.smbc-card.com/' },
  { slug: 'jigyosha:mitsubishi-ufj-nicos', meisho: '三菱ＵＦＪニコス株式会社', keiretsu: 'ginko-kei', url: 'https://www.cr.mufg.jp/' },
  { slug: 'jigyosha:aeon-financial', meisho: '株式会社イオン銀行', keiretsu: 'ryutsu-kei', url: 'https://www.aeon.co.jp/' },
  { slug: 'jigyosha:orient-corporation', meisho: '株式会社オリエントコーポレーション', keiretsu: 'shinpan-kei', url: 'https://www.orico.co.jp/' },
  { slug: 'jigyosha:jaccs', meisho: '株式会社ジャックス', keiretsu: 'shinpan-kei', url: 'https://www.jaccs.co.jp/' },
  { slug: 'jigyosha:pocket-card', meisho: 'ポケットカード株式会社', keiretsu: 'ryutsu-kei', url: 'https://www.pocketcard.co.jp/' },
  { slug: 'jigyosha:epos-card', meisho: '株式会社エポスカード', keiretsu: 'ryutsu-kei', url: 'https://www.eposcard.co.jp/' },
  { slug: 'jigyosha:aplus', meisho: '株式会社アプラス', keiretsu: 'shinpan-kei', url: 'https://www.aplus.co.jp/' },
  { slug: 'jigyosha:paypay-card', meisho: 'ＰａｙＰａｙカード株式会社', keiretsu: 'net-kei', url: 'https://www.paypay-card.co.jp/' },
  { slug: 'jigyosha:amex', meisho: 'アメリカン・エキスプレス・インターナショナル・インコーポレイテッド', keiretsu: 'card-dokuritsu-kei', url: 'https://www.americanexpress.com/ja-jp/' },
  { slug: 'jigyosha:japan-post-bank', meisho: '株式会社ゆうちょ銀行', keiretsu: 'ginko', url: 'https://www.jp-bank.japanpost.jp/' },
];

const JCB = 'https://www.jcb.co.jp/service/payment/pop/kappan_goriyou.html';
const JCB_REVO = 'https://www.jcb.co.jp/service/payment/revolving/';
const JCB_CASH = 'https://www.jcb.co.jp/cashing/pop/term-of-use.html';
const RKT = 'https://www.rakuten-card.co.jp/adjustment/service/';
const RKT_CASH = 'https://www.rakuten-card.co.jp/adjustment/cashing/';
const RKT_KIYAKU = 'https://www.rakuten-card.co.jp/agreement/card_member/';
const SAISON = 'https://www.saisoncard.co.jp/creditcard/payment/info/';
const SMBC_TERMS = 'https://www.smbc-card.com/memfs/oshiharai/terms/index.jsp';
const NICOS = 'https://www.cr.mufg.jp/nicos/service/payment/revo/';

export const SHOHIN = [
  { shohinId: 'shohin:jcb:shopping-ribo', jigyoshaId: 'jigyosha:jcb', shubetsu: 'ribo', meisho: 'JCB ショッピングリボ払い', nenritsuMin: 0.18, nenritsuMax: 0.18, chienSongaikinRitsu: 0.146, hensaiHoshikiId: 'hoshiki:ganri-teigaku-hiwari', url: JCB, chuki: '2026-10-01利用分から18.00%に改定。足利銀行発行GOODY JCB等は遅延損害金14.50%。手数料は365日 (うるう年366日) 日割', ...obs(JCB, 0.95) },
  { shohinId: 'shohin:jcb:shopping-bunkatsu', jigyoshaId: 'jigyosha:jcb', shubetsu: 'bunkatsu', meisho: 'JCB ショッピング分割払い', nenritsuMin: null, nenritsuMax: 0.18, chienSongaikinRitsu: 0.146, url: JCB, chuki: '遅延損害金は年14.60%だがショッピング分割払い残元金に法定利率を乗じた額を超えない (割販法30条の3)', ...obs(JCB, 0.9) },
  { shohinId: 'shohin:jcb:shopping-skip', jigyoshaId: 'jigyosha:jcb', shubetsu: 'skip', meisho: 'JCB ショッピングスキップ払い', nenritsuMin: 0.18, nenritsuMax: 0.18, chienSongaikinRitsu: null, url: JCB, chuki: '手数料 実質年率18.00% (月利1.50%) × 繰延月数。遅延損害金は法定利率', ...obs(JCB, 0.9) },
  { shohinId: 'shohin:jcb:cashing', jigyoshaId: 'jigyosha:jcb', shubetsu: 'cashing', meisho: 'JCB キャッシング', nenritsuMin: 0.15, nenritsuMax: 0.1788, chienSongaikinRitsu: 0.20, url: JCB_CASH, chuki: 'SFCキャッシング1回払いの例 15.00〜17.88%、遅延損害金年20.00% (カードにより異なる)', ...obs(JCB_CASH, 0.85) },
  { shohinId: 'shohin:rakuten-card:ribo', jigyoshaId: 'jigyosha:rakuten-card', shubetsu: 'ribo', meisho: '楽天カード リボ払い (残高スライド定額With・Out)', nenritsuMin: 0.15, nenritsuMax: 0.1764, chienSongaikinRitsu: 0.146, hensaiHoshikiId: 'hoshiki:zandaka-slide-teigaku-tsukiwari', kiyakuId: 'kiyaku:rakuten-card:card-kaiin:2026-12', url: RKT, chuki: '楽天ブラック・プレミアム15.00%、その他17.64%。月々の手数料 = 前月末残高×実質年率÷12。最低支払元金3,000円 (20万円超は4,000円〜)', ...obs(RKT, 0.95) },
  { shohinId: 'shohin:rakuten-card:bunkatsu', jigyoshaId: 'jigyosha:rakuten-card', shubetsu: 'bunkatsu', meisho: '楽天カード 分割払い', nenritsuMin: 0.1225, nenritsuMax: 0.1764, chienSongaikinRitsu: 0.146, kiyakuId: 'kiyaku:rakuten-card:card-kaiin:2026-12', url: RKT, chuki: '利用時指定 12.25〜15.00% (3〜36回)、あとから分割 17.64%。遅延損害金は規約32条 (分割は法定利率と比較して低い方)', ...obs(RKT, 0.95) },
  { shohinId: 'shohin:rakuten-card:cashing', jigyoshaId: 'jigyosha:rakuten-card', shubetsu: 'cashing', meisho: '楽天カード キャッシング', nenritsuMin: 0.15, nenritsuMax: 0.18, chienSongaikinRitsu: 0.20, kuriageWeb: null, kuriageAtm: null, kuriageFurikomi: true, kuriageDenwa: true, kiyakuId: 'kiyaku:rakuten-card:card-kaiin:2026-12', url: RKT_CASH, chuki: '融資利率18.0% (新規+既存残高100万円以上は15.0%)、遅延損害金20.0%。ATM手数料1万円以下110円/超220円。早期返済は電話連絡のうえ所定方法 (規約39条)', ...obs(RKT_CASH, 0.95) },
  { shohinId: 'shohin:credit-saison:ribo', jigyoshaId: 'jigyosha:credit-saison', shubetsu: 'ribo', meisho: 'セゾンカード ショッピングリボ払い', nenritsuMin: 0.12, nenritsuMax: 0.18, chienSongaikinRitsu: null, url: SAISON, chuki: '毎月10日締め翌月4日払い。カードにより12.00〜18.00%。手数料は前月5日〜当月4日の日割', ...obs(SAISON, 0.9) },
  { shohinId: 'shohin:credit-saison:bunkatsu', jigyoshaId: 'jigyosha:credit-saison', shubetsu: 'bunkatsu', meisho: 'セゾンカード 分割払い', nenritsuMin: 0.147, nenritsuMax: 0.179, chienSongaikinRitsu: null, url: SAISON, chuki: '標準券種: 3回14.7%〜36回17.7% (現金価格100円当たり2.5〜29.6円)。提携券種により異なる', ...obs(SAISON, 0.85) },
  { shohinId: 'shohin:smbc-card:cedyna-ribo', jigyoshaId: 'jigyosha:smbc-card', shubetsu: 'ribo', meisho: '三井住友カード (セディナビID会員) リボルビング払い', nenritsuMin: 0.15, nenritsuMax: 0.15, chienSongaikinRitsu: null, hensaiHoshikiId: 'hoshiki:ganri-teigaku-tsukiwari', url: SMBC_TERMS, chuki: 'セディナビID会員向け取引条件。手数料 = 締切日残高×15.0%÷12。三井住友カード本体の券種は別条件 (未取得)', ...obs(SMBC_TERMS, 0.9) },
  { shohinId: 'shohin:smbc-card:cedyna-bunkatsu', jigyoshaId: 'jigyosha:smbc-card', shubetsu: 'bunkatsu', meisho: '三井住友カード (セディナビID会員) 分割払い', nenritsuMin: 0.147, nenritsuMax: 0.1791, chienSongaikinRitsu: null, url: SMBC_TERMS, chuki: '3回14.70%〜20回17.91%〜36回17.65%', ...obs(SMBC_TERMS, 0.9) },
  { shohinId: 'shohin:mitsubishi-ufj-nicos:nicos-ribo-henko', jigyoshaId: 'jigyosha:mitsubishi-ufj-nicos', shubetsu: 'ribo', meisho: 'NICOSカード お支払い回数変更サービス (リボ払いへの変更)', nenritsuMin: 0.198, nenritsuMax: 0.198, chienSongaikinRitsu: null, hensaiHoshikiId: 'hoshiki:gankin-teigaku-hiwari', url: NICOS, chuki: '毎月5日締め当月27日払い。定額方式、手数料率19.80% (365日日割)。MUFGカード会員規約の条項は sibling (codex:mufg-jal-ontology-sql) が保持', ...obs(NICOS, 0.9) },
];

export const KURIAGE = [
  { kuriageId: 'kuriage:jcb:ribo:web', shohinId: 'shohin:jcb:shopping-ribo', jigyoshaId: 'jigyosha:jcb', taisho: 'ribo', channel: 'web', zengaku: true, ichibu: true, tesuryo: null, uketsuke: 'MyJCB', yoshi: 'リボ残高の繰上返済・コース変更を会員WEB (MyJCB) で案内。', ...obs(JCB_REVO, 0.75) },
  { kuriageId: 'kuriage:rakuten-card:cashing:denwa', shohinId: 'shohin:rakuten-card:cashing', jigyoshaId: 'jigyosha:rakuten-card', taisho: 'cashing', channel: 'denwa+shitei-koza-furikomi', zengaku: true, ichibu: true, tesuryo: null, uketsuke: '電話等で事前連絡のうえ当社所定の方法', yoshi: 'キャッシング残高は利用日から支払日までの間に事前連絡のうえ返済できる。一部返済分は支払日の請求に充当される場合がある (規約39条)。', ...obs(RKT_KIYAKU, 0.9) },
  { kuriageId: 'kuriage:rakuten-card:bunkatsu:zengaku', shohinId: 'shohin:rakuten-card:bunkatsu', jigyoshaId: 'jigyosha:rakuten-card', taisho: 'bunkatsu', channel: 'shoteino-hoho', zengaku: true, ichibu: false, tesuryo: '期限未到来手数料を78分法等で控除し、その10%以内の早期完済手数料', uketsuke: '当社所定の方法', yoshi: '分割払いを約定どおり履行中なら残金一括で早期完済でき、未経過手数料が78分法等で減額される (規約33条)。', ...obs(RKT_KIYAKU, 0.9) },
  { kuriageId: 'kuriage:mitsubishi-ufj-nicos:ribo:atm', shohinId: 'shohin:mitsubishi-ufj-nicos:nicos-ribo-henko', jigyoshaId: 'jigyosha:mitsubishi-ufj-nicos', taisho: 'ribo', channel: 'koza-hikiotoshi,atm,conveni-atm', zengaku: true, ichibu: true, tesuryo: null, uketsuke: '口座引き落とし・提携金融機関やコンビニのATM', yoshi: 'お支払い予定金額の事前返済を口座引き落とし・提携ATMで受付 (一部ATM不可)。', ...obs(NICOS, 0.85) },
  { kuriageId: 'kuriage:credit-saison:ribo:shoteino', shohinId: 'shohin:credit-saison:ribo', jigyoshaId: 'jigyosha:credit-saison', taisho: 'ribo', channel: 'unknown', zengaku: null, ichibu: null, tesuryo: null, uketsuke: null, yoshi: '公式取引条件ページに繰上返済チャネルの記載なし (Net アンサー等で受付と推定)。', ...hyp(SAISON, '繰上返済チャネルは公式ページで未確認', 0.4) },
];

export const FURIKOMI = [
  { furikomiId: 'furikomi:japan-post-bank:tako:madoguchi:lt5', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'madoguchi', saki: 'tako', kingakuKubun: '5万円未満', tesuryo: 660 },
  { furikomiId: 'furikomi:japan-post-bank:tako:madoguchi:ge5', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'madoguchi', saki: 'tako', kingakuKubun: '5万円以上', tesuryo: 880 },
  { furikomiId: 'furikomi:japan-post-bank:tako:atm:lt5', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'atm', saki: 'tako', kingakuKubun: '5万円未満', tesuryo: 220 },
  { furikomiId: 'furikomi:japan-post-bank:tako:atm:ge5', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'atm', saki: 'tako', kingakuKubun: '5万円以上', tesuryo: 440 },
  { furikomiId: 'furikomi:japan-post-bank:tako:direct', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'web', saki: 'tako', kingakuKubun: '金額によらず', tesuryo: 165 },
  { furikomiId: 'furikomi:japan-post-bank:jiko:direct', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'web', saki: 'jiko', kingakuKubun: '電信振替 月5回まで', tesuryo: 0, tesuryoChuki: 'ゆうちょダイレクト・通帳アプリは月5回まで無料、6回目以降100円' },
  { furikomiId: 'furikomi:japan-post-bank:jiko:atm', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'atm', saki: 'jiko', kingakuKubun: '電信振替', tesuryo: 100 },
  { furikomiId: 'furikomi:japan-post-bank:jiko:madoguchi', jigyoshaId: 'jigyosha:japan-post-bank', channel: 'madoguchi', saki: 'jiko', kingakuKubun: '電信振替', tesuryo: 146 },
].map((x) => ({ tesuryoChuki: null, shimekiri: null, moreTime: null, yoshi: '現金による振込は取扱いなし。取引時確認未了の口座からATM・ダイレクトで10万円超の振込は不可。料金は税込。', ...x, ...obs('https://www.jp-bank.japanpost.jp/ryokin/rkn_sokin.html', 0.95) }));

// ── 規約 (public pages) and article-level clauses ─────────────────────────────────────────────────────────────

export const KIYAKU = [
  { kiyakuId: 'kiyaku:rakuten-card:card-kaiin:2026-12', jigyoshaId: 'jigyosha:rakuten-card', meisho: '楽天カード カード会員規約', shubetsu: 'kaiin-kiyaku', kaiteibi: null, url: RKT_KIYAKU, teikeiYakkan: true, chuki: '版は閲覧日 (2026-12) で識別。改定日はページ上で未表示', ...obs(RKT_KIYAKU, 0.9, '2026-12-17 閲覧版') },
  { kiyakuId: 'kiyaku:jcb:shopping-torihiki-joken:2026-12', jigyoshaId: 'jigyosha:jcb', meisho: 'JCB ショッピング取引条件 (割賦販売法に基づく表示)', shubetsu: 'torihiki-joken', kaiteibi: null, url: JCB, teikeiYakkan: true, ...obs(JCB, 0.9, '2026-12-17 閲覧版') },
  { kiyakuId: 'kiyaku:smbc-card:cedyna-shopping-torihiki-joken:2026-12', jigyoshaId: 'jigyosha:smbc-card', meisho: '三井住友カード カードショッピング取引条件 (セディナビID会員)', shubetsu: 'torihiki-joken', kaiteibi: null, url: SMBC_TERMS, teikeiYakkan: true, ...obs(SMBC_TERMS, 0.9, '2026-12-17 閲覧版') },
];

/**
 * Article-level clauses. bassui <= 125 chars, read on the page; yoshi paraphrases. torihiki tells the checker which
 * transaction the clause governs (shopping-ikkai, bunkatsu, ribo, cashing).
 */
export const KIYAKU_JO = [
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo14', jo: 14, midashi: '支払債務の充当順序', bunrui: 'jutou', bassui: '会員が支払った金額が…一切の債務を完済させるに足りないときは、特に通知なくして、当社が適当と認める順序、方法により、いずれかの債務に充当しても異議のないものとします。', yoshi: '一部弁済の充当順序をカード会社が決められる合意充当条項。', torihiki: null },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo15', jo: 15, midashi: '手数料率、利率の変更', bunrui: 'kiyaku-henko', bassui: '当社は、別に定める分割払もしくはリボルビング払の手数料率、カードキャッシングの利率または遅延損害金の利率…について、金融情勢等の変化により、変更することができるものとします。', yoshi: '基準料率を金融情勢等で変更でき、変更後の料率は事前通知のうえリボ・キャッシングの既存残高全額にも適用。', torihiki: null },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo19', jo: 19, midashi: 'カード利用の停止、会員資格取消し', bunrui: 'shikaku-torikeshi', bassui: null, yoshi: '所定事由でカード利用停止・会員資格取消しができる。', torihiki: null },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo21:ko1:go1', jo: 21, ko: 1, go: 1, midashi: '期限の利益喪失 (1回払・キャッシング)', bunrui: 'kigen-no-rieki', bassui: '会員が1回払のカードショッピング又はカードキャッシングを利用した場合において、当該支払金の支払を1回でも遅滞した場合。', yoshi: '1回払いショッピングとキャッシングは1回の遅滞で当然に期限の利益を喪失。', torihiki: 'cashing' },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo21:ko1:go2', jo: 21, ko: 1, go: 2, midashi: '期限の利益喪失 (分割・ボーナス・リボ)', bunrui: 'kigen-no-rieki', bassui: '会員が支払日に分割払の分割支払金、ボーナス払の支払分又はリボルビング払の弁済金の支払を遅滞し、当社から20日以上の相当な期間を定めてその支払を書面で催告されたにもかかわらず…', yoshi: '分割・リボの遅滞は20日以上の期間を定めた書面催告を経て期限の利益を喪失。', torihiki: 'ribo' },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo27', jo: 27, midashi: '規約の変更', bunrui: 'kiyaku-henko', bassui: '当社は、本規約の一部若しくは全てを変更する場合は、当社ホームページ…での告知その他当社所定の方法により本会員にその内容をお知らせいたします。', yoshi: '告知後にカードを使用するか4ヶ月以内に異議がなければ変更を承認したものとみなす。', torihiki: null },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo32:ko1:go1', jo: 32, ko: 1, go: 1, midashi: '遅延損害金 (分割・ボーナス、物品等の購入)', bunrui: 'chien-songaikin', ritsu: 0.146, bassui: '分割払又はボーナス払であり、かつ商品や指定権利の購入又は役務の受領にかかわる取引については、当該支払分に対し、年14.6%を乗じた額と…法定利率を乗じた額のいずれか低い額。', yoshi: '分割・ボーナスは年14.6%と残金全額×法定利率の低い方 (割販法30条の3の上限に合わせた定め)。', torihiki: 'bunkatsu' },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo32:ko1:go2', jo: 32, ko: 1, go: 2, midashi: '遅延損害金 (その他のショッピング)', bunrui: 'chien-songaikin', ritsu: 0.146, bassui: '前号の規定にかかわらず、割賦販売法第35条の3の60第1項に該当する取引または前号に掲げる取引に該当しないカードショッピング取引については、当該支払分に対し、年14.6%を乗じた額。', yoshi: '1回払い・リボ等その他のショッピングは支払分に年14.6%。', torihiki: 'shopping-ikkai' },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo33', jo: 33, midashi: '早期完済の場合の特約', bunrui: 'kuriage-hensai', bassui: '会員は、当初の契約のとおりに分割払を履行している場合には、約定支払期間の中途で残金全額を一括して支払ったときは早期完済をすることもできます。', yoshi: '分割払いの早期完済: 未払分割支払金合計−期限未到来手数料 (78分法等)+早期完済手数料 (その10%以内)。', torihiki: 'bunkatsu' },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo35', jo: 35, midashi: '支払停止の抗弁', bunrui: 'kouben', bassui: '会員は、下記の事由が存する場合は、その事由が解消されるまでの間、当該事由の存する商品、権利、役務の支払いを停止することができるものとします。', yoshi: '割販法の抗弁の接続。支払総額4万円未満 (リボは現金価格3万8千円未満)・国外利用等は除外。', torihiki: null },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo39', jo: 39, midashi: '早期返済に関する特約 (キャッシング)', bunrui: 'kuriage-hensai', bassui: '会員は、カードキャッシング利用日から支払日までの間でカードキャッシングの利用残高を、当社へ事前に電話等による連絡の上当社所定の方法により支払うことができるものとします。', yoshi: 'キャッシングは支払日前に電話連絡のうえ全額・一部を返済できる。', torihiki: 'cashing' },
  { kiyakuJoId: 'kiyaku:rakuten-card:card-kaiin:2026-12:jo40', jo: 40, midashi: '遅延損害金 (キャッシング)', bunrui: 'chien-songaikin', ritsu: 0.20, bassui: '会員がカードキャッシングの支払金の支払を遅延した場合は、…当該支払金のうち元本部分に対して…本規約末尾に記載の遅延損害金…を支払うものとします。', yoshi: 'キャッシングの遅延損害金は元本部分に規約末尾記載の率 (公式キャッシングページで年20.0%)。', torihiki: 'cashing' },
  { kiyakuJoId: 'kiyaku:jcb:shopping-torihiki-joken:2026-12:ribo-chien', jo: 0, midashi: 'ショッピングリボ払い 遅延損害金', bunrui: 'chien-songaikin', ritsu: 0.146, bassui: '遅延損害金 年14.60％ 株式会社足利銀行発行のGOODY JCBカードおよびJCBカードSは、年14.50％が適用されます。', yoshi: 'リボの遅延損害金は年14.60% (一部券種14.50%)、365日日割。', torihiki: 'ribo' },
  { kiyakuJoId: 'kiyaku:jcb:shopping-torihiki-joken:2026-12:ribo-tesuryo', jo: 0, midashi: 'ショッピングリボ払い 手数料率', bunrui: 'ribo-tesuryo', ritsu: 0.18, bassui: '締切日（毎月15日）時点のご利用残高に、手数料率をかけて算出します。算出した金額の小数点以下は切り捨て。 手数料率 実質年率18.00％', yoshi: 'リボ手数料は実質年率18.00%、日割計算 (例: 7万円×18%×26日÷365日=897円)。', torihiki: 'ribo' },
  { kiyakuJoId: 'kiyaku:jcb:shopping-torihiki-joken:2026-12:bunkatsu-chien', jo: 0, midashi: 'ショッピング分割払い 遅延損害金', bunrui: 'chien-songaikin', ritsu: 0.146, bassui: '分割支払金のうち支払元金に対し約定支払日の翌日から完済に至るまで年14.60％…ただし、当該遅延損害金はショッピング分割払い残元金に対し法定利率を乗じた額を超…', yoshi: '分割の遅延損害金は年14.60%だが残元金×法定利率を上限とする。', torihiki: 'bunkatsu' },
  { kiyakuJoId: 'kiyaku:smbc-card:cedyna-shopping-torihiki-joken:2026-12:ribo', jo: 0, midashi: 'リボルビング払い 手数料', bunrui: 'ribo-tesuryo', ritsu: 0.15, bassui: '手数料は、毎月締切日のご利用残高に対し実質年率15.0％とし、あらかじめ指定した支払元金（支払コース）に加算されます。', yoshi: 'リボ手数料 = 締切日残高×15.0%÷12 (月割)。', torihiki: 'ribo' },
  { kiyakuJoId: 'kiyaku:smbc-card:cedyna-shopping-torihiki-joken:2026-12:henko', jo: 0, midashi: '規約の変更', bunrui: 'kiyaku-henko', bassui: '本規約を変更する場合、あらかじめ変更後の内容を当社ホームページにおいて公表する方法又は通知する方法により周知した上で行います。', yoshi: '所定の要件を満たす場合に事前の公表・通知により変更 (民法548条の4に沿った定め)。', torihiki: null },
].map((x: Record<string, unknown>) => {
  const kiyakuId = String(x.kiyakuJoId).replace(/:(jo\d+.*|ribo.*|bunkatsu.*|henko)$/, '');
  const k = KIYAKU.find((y) => y.kiyakuId === kiyakuId)!;
  return { ko: null, go: null, ritsu: null, ...x, kiyakuId, jigyoshaId: k.jigyoshaId, ...obs(k.url, 0.9, k.han) };
});

const MUFG_2304 = 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04';
const MUFG_2610 = 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2026-10';
/**
 * Seeds for the sibling's MUFG clauses (ids agreed with codex:mufg-jal-ontology-sql). Only the fields the checker
 * needs, read from the public MUFGカード個人会員規約 pages (the sibling's parse of them). The KiyakuJo objects (excerpt,
 * midashi, source) live in the sibling snapshot. Seed ids add a suffix (:hyo<N> for a row of the 条's table, :seed)
 * so they never collide with the sibling's 条/項/号 ids; the 表 rows are finer than the sibling's one rate per 条.
 */
export const SIBLING_CLAUSE_SEEDS = [
  // 2023年4月版 (the version the owner asked about). Rates as printed in 第112条の表.
  { kiyakuJoId: `${MUFG_2304}:jo112:ko1:hyo1`, kiyakuId: MUFG_2304, bunrui: 'chien-songaikin', ritsu: 0.1455, torihiki: 'bunkatsu', han: '2023年4月版', text: '分割払い: ①遅滞額×年14.55%と②残債務合計額×所定遅延損害金率 (法定利率×365÷366) の低い金額' },
  { kiyakuJoId: `${MUFG_2304}:jo112:ko1:hyo3`, kiyakuId: MUFG_2304, bunrui: 'chien-songaikin', ritsu: 0.1455, torihiki: 'shopping-ikkai', han: '2023年4月版', text: '1回払い・リボルビング払い: 遅滞したショッピング利用代金×年14.55%÷365' },
  { kiyakuJoId: `${MUFG_2304}:jo112:ko1:hyo4`, kiyakuId: MUFG_2304, bunrui: 'chien-songaikin', ritsu: 0.1992, torihiki: 'cashing', han: '2023年4月版', text: 'キャッシングサービス・カードローン融資金: 遅滞した融資金×年19.92%÷365' },
  { kiyakuJoId: `${MUFG_2304}:jo113:seed`, kiyakuId: MUFG_2304, bunrui: 'kuriage-hensai', ritsu: null, torihiki: null, han: '2023年4月版', text: '当社所定の方法により通知し当社の承認を得ることにより、期限の利益を放棄して約定支払日に先立ち弁済できる (当社所定の預金口座への振込等)' },
  { kiyakuJoId: `${MUFG_2304}:jo118:ko1:hyo3`, kiyakuId: MUFG_2304, bunrui: 'kigen-no-rieki', ritsu: null, torihiki: 'ribo', han: '2023年4月版', text: '1回払い以外のショッピング債務は一部でも遅滞し、当社が割賦販売法に従い支払を催告したにもかかわらず支払がないとき期限の利益を喪失' },
  { kiyakuJoId: `${MUFG_2304}:jo118:ko1:hyo2`, kiyakuId: MUFG_2304, bunrui: 'kigen-no-rieki', ritsu: null, torihiki: 'cashing', han: '2023年4月版', text: 'キャッシング・カードローンの債務は一部でも遅滞したとき当然に期限の利益を喪失 (旧利息制限法1条1項の利率の範囲でのみ効力)' },
  { kiyakuJoId: `${MUFG_2304}:jo119:seed`, kiyakuId: MUFG_2304, bunrui: 'jutou', ritsu: null, torihiki: 'ribo', han: '2023年4月版', text: '支払われた金員がすべての債務を消滅させるに足りないときは、当社は本会員への通知なく当社所定の順序・方法で充当' },
  // 2026-10-30版 (in force now). The sibling reports 遅延損害金 14.40%; other rates are left to its rows.
  { kiyakuJoId: `${MUFG_2610}:jo112:ko1:hyo1`, kiyakuId: MUFG_2610, bunrui: 'chien-songaikin', ritsu: 0.144, torihiki: 'bunkatsu', han: '2026-10-30版', text: '分割払い: 遅滞額×年14.40%と残債務合計額×所定遅延損害金率 (法定利率) の低い金額' },
  { kiyakuJoId: `${MUFG_2610}:jo112:ko1:hyo3`, kiyakuId: MUFG_2610, bunrui: 'chien-songaikin', ritsu: 0.144, torihiki: 'shopping-ikkai', han: '2026-10-30版', text: '1回払い・リボルビング払い: 遅滞したショッピング利用代金×年14.40%÷365' },
].map((x) => ({ ...x, jigyoshaId: 'jigyosha:mitsubishi-ufj-nicos', sourceUrl: x.kiyakuId === MUFG_2610 ? 'https://www.cr.mufg.jp/member/rule/mufgcard/agreement.html' : 'https://www.cr.mufg.jp/member/rule/mufgcard/index.html', retrievedAt: RETRIEVED_AT }));

export const HENSAI_HOSHIKI = [
  { hoshikiId: 'hoshiki:gankin-teigaku-hiwari', meisho: '元金定額 (日割)', keisanShiki: '弁済金 = 定額元金 + floor(残高 × 年率 × 日数 / 365)', yoshi: '毎月の元金が一定で手数料を上乗せ。NICOS定額方式・JCB定額コース等。', nissuKijun: '365 (うるう年366)' },
  { hoshikiId: 'hoshiki:ganri-teigaku-hiwari', meisho: '元利定額 (日割)', keisanShiki: '弁済金 = 定額; 元金 = 定額 − floor(残高 × 年率 × 日数 / 365)', yoshi: '手数料込みの支払額が一定で、手数料を引いた残りが元金に充当される。', nissuKijun: '365 (うるう年366)' },
  { hoshikiId: 'hoshiki:ganri-teigaku-tsukiwari', meisho: '元金定額+月割手数料', keisanShiki: '弁済金 = 定額元金 + floor(締切日残高 × 年率 ÷ 12)', yoshi: '三井住友カード (セディナビ) 取引条件の算定例: 50,000円×15.0%÷12=625円。', nissuKijun: '月割 (÷12)' },
  { hoshikiId: 'hoshiki:zandaka-slide-teigaku-tsukiwari', meisho: '残高スライド定額 (月割手数料)', keisanShiki: '弁済金 = 残高区分の最低支払元金 + floor(前月末残高 × 年率 ÷ 12)', yoshi: '楽天カード: 20万円以下3,000円、20万円超は5万円ごとに1,000円加算。', nissuKijun: '月割 (÷12)' },
  { hoshikiId: 'hoshiki:zandaka-slide-ganri', meisho: '残高スライド元利定額', keisanShiki: '弁済金 = 残高区分の定額 (手数料込み); 元金 = 弁済金 − 手数料', yoshi: '残高に応じて段階的に支払額が上がる (例示テーブル SLIDE_TABLE)。', nissuKijun: '365' },
  { hoshikiId: 'hoshiki:ganri-kinto', meisho: '元利均等 (ローン)', keisanShiki: 'P = 元本 × r / (1 − (1 + r)^−n), r = 年率/12', yoshi: 'カードローン・分割の標準的な均等返済。', nissuKijun: '月割' },
  { hoshikiId: 'hoshiki:78-bunpo', meisho: '78分法 (早期完済の未経過手数料)', keisanShiki: '未経過手数料 = 手数料総額 × (残回数×(残回数+1)/2) / (n×(n+1)/2)', yoshi: '分割払いを早期完済したときの期限未到来手数料の計算 (楽天カード規約33条)。', nissuKijun: '回数' },
].map((x) => ({ ...x, ...obs(x.hoshikiId.includes('tsukiwari') ? SMBC_TERMS : JCB, 0.85, '2026-12-17 閲覧版'), jotai: x.hoshikiId === 'hoshiki:ganri-kinto' || x.hoshikiId === 'hoshiki:zandaka-slide-ganri' ? 'derived' as const : 'observed' as const }));

/** Example SELECTs, stored as SqlView rows and run by `node scripts/kinyu-horitsu.mts examples`. */
export const SQL_VIEWS = [
  { viewId: 'view:article-constraints', meisho: 'which statute constrains article X', sql: "SELECT t.kiyakuJoId, t.kekka, t.riyu, h.horeiMeisho, h.joLabel, h.midashi, h.eGovUrl FROM TekigoHantei t JOIN HoreiJo h ON h.horeiJoId = t.horeiJoId WHERE t.kiyakuJoId LIKE 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04:jo112%'", setsumei: 'MUFG 第112条 (遅延損害金 14.55%) を制約する法令条項と判定' },
  { viewId: 'view:web-full-prepayment', meisho: 'which issuers allow WEB full prepayment', sql: "SELECT k.jigyoshaId, j.meisho, k.taisho, k.channel, k.uketsuke, k.sourceUrl FROM KuriageHensai k JOIN Jigyosha j ON j.jigyoshaId = k.jigyoshaId WHERE k.zengaku = true AND k.channel LIKE '%web%'", setsumei: 'WEBで全額繰上返済できる発行会社 (観測済み行のみ)' },
  { viewId: 'view:max-late-damage', meisho: 'max legal late-damage rate', sql: "SELECT seidoId, meisho, suuchi, konkyoHoreiJoId FROM Seido WHERE bunrui = 'chien-jogen' ORDER BY suuchi DESC", setsumei: '遅延損害金の法定上限 (消費者契約14.6%、営業的金銭消費貸借20%)' },
  { viewId: 'view:payoff', meisho: 'payoff view', sql: "SELECT simId, kai, zandakaMae, rishi, gankinBubun, hensaigaku, zandakaAto, ruikeiRishi FROM HensaiSchedule WHERE simId = 'sim:ribo-500k-18pct-gankin10k' ORDER BY kai", setsumei: '50万円・年18%・元金定額1万円 (30日日割) の返済予定' },
  { viewId: 'view:payoff-summary', meisho: 'payoff summary by scenario', sql: 'SELECT simId, COUNT(*) AS kaisu, SUM(rishi) AS rishiGokei, SUM(hensaigaku) AS soHensai FROM HensaiSchedule GROUP BY simId ORDER BY rishiGokei DESC', setsumei: 'シナリオ別の支払回数・利息合計・総返済額' },
  { viewId: 'view:futekigo', meisho: 'clauses flagged or needing review', sql: "SELECT kiyakuJoId, ruleId, kekka, riyu, confidence FROM TekigoHantei WHERE kekka <> 'tekigo' ORDER BY confidence DESC", setsumei: '不適合の疑い・要確認・仮説の判定' },
  { viewId: 'view:ribo-rates', meisho: 'revolving rates by issuer', sql: "SELECT s.jigyoshaId, s.meisho, s.nenritsuMin, s.nenritsuMax, s.chienSongaikinRitsu, s.sourceUrl FROM Shohin s WHERE s.shubetsu = 'ribo' ORDER BY s.nenritsuMax DESC", setsumei: 'リボ手数料率 (実質年率) の比較' },
  { viewId: 'view:banks-by-gyotai', meisho: 'institutions by business type', sql: 'SELECT gyotai, COUNT(*) AS n FROM Jigyosha GROUP BY gyotai ORDER BY n DESC', setsumei: '業態別の事業者数 (金融庁・経産省の登録一覧)' },
  { viewId: 'view:statute-articles', meisho: 'articles per statute', sql: 'SELECT horeiId, horeiMeisho, COUNT(*) AS jo FROM HoreiJo WHERE ko IS NULL GROUP BY horeiId, horeiMeisho ORDER BY jo DESC', setsumei: '法令ごとの条数 (e-Gov 現行版)' },
].map((x) => ({ ...x, ...obs('https://github.com/network-awai/app-itonami-yataverse/blob/main/docs/kinyu-horitsu-ontology-sql.md', 1, 'v1'), jotai: 'derived' as const }));

/** What wave 1 could not obtain from public primary sources (reported in the manifest and docs). */
export const NOT_OBTAINABLE = [
  '所有者本人が署名した契約書 (非公開): checkContract とテンプレートで後から投入 (requiresOwner)',
  '都道府県知事登録の貸金業者 (金融庁一覧は財務局長登録のみ。各都道府県の名簿は統一形式の公開一覧がない)',
  '三井住友カード本体・イオン・オリコ・ジャックス・ポケット・エポス・アプラス・ライフ・PayPay・アメックス・ANA提携カード等の取引条件: 公式ページがボット遮断 (HTTP 403) 又は URL 未特定。第三者サイトの数値は採用していない (wave 2: ブラウザ経由で取得)',
  '各銀行の振込受付時限・手数料・預金規定 (ゆうちょ銀行以外): 公式ページが403又はURL変更で未取得 (wave 2)',
  '日本クレジット協会・日本貸金業協会の自主規制規則本文、金融庁・経産省の監督指針本文 (Gaidorain は一覧ページの所在のみ: hypothesis)',
  '最高裁判例の判決全文 (courts.go.jp) との照合: Hanrei は要旨の言い換えで hypothesis',
  'e-Gov 法令の附則・別表 (本則のみ取り込み)',
  'MUFGカード・JAL関連の規約条項本体: sibling worker (codex:mufg-jal-ontology-sql) の src/ribo-kiyaku.mts が保持。本データは判定行と ID 結合のみ',
];
