// AWAI-5028 Track 3: hermetic tests for per-row Wiki cards & search on
// jinbutsu-chishiki and intellectual-lineage (basisCid-driven snapshot resolution).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildDomainSnapshot, parseModule } from '../src/kotoba-domain-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import { resolveKotobaDomainWikiObject, searchKotobaDomainWiki } from '../ontology/wiki/kotoba-domain-wiki.mts';
import { handle } from '../worker/src/index.mts';
import { clearSnapshotCache, getSnapshotCacheStats } from '../worker/src/ontology.mts';
import { WIKI_HTML_CSP } from '../worker/src/catalog-wiki.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

const JC_MODULE = `(ontology network-awai.apex.domain.jinbutsu-chishiki
  (:schema-version "1")
  (:status "active")
  (:as-of "2026-12-29")
  (:issue "AWAI-4760")
  (class :jc/JinbutsuBunya (:required [:bunya-id :name-en]) (:optional [:name-ja :parent-bunya-id :summary]))
  (class :jc/Jinbutsu (:required [:jinbutsu-id :name-en :primary-role :primary-bunya-id]) (:optional [:name-ja :secondary-roles :active-era :birth-year :country-iso2 :wikidata-qid :lineage-shisouka-id :public-summary :evidence-status :evidence-limit]))
  (class :jc/Soshiki (:required [:soshiki-id :name-en :org-kind]) (:optional [:name-ja :country-iso2 :founded-year :official-url :summary :wikidata-qid]))
  (class :jc/ShozokuKankei (:required [:shozoku-id :jinbutsu-id :soshiki-id :role-kind]) (:optional [:start-year :end-year :evidence-status :non-inference :source-url]))
  (class :jc/EikyoFactoid (:required [:factoid-id :from-jinbutsu-id :relation-kind :target-kind :target-title]) (:optional [:to-jinbutsu-id :lineage-shisouka-id :claim-year :claim-source-title :evidence-status :non-inference :source-url]))
  (class :jc/JinbutsuShutten (:required [:shutten-id :jinbutsu-id :title :source-kind]) (:optional [:year :checked-status :source-url]))
  (class :jc/KenkyuKonkyo (:required [:kenkyu-id :title :authors :domain]) (:optional [:venue :year :key-finding :design-implication-for-awai :url]))

  (property :jc/bunya-id (:domain :jc/JinbutsuBunya) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :jc/bunya-name-en (:domain :jc/JinbutsuBunya) (:range :kotoba/String) (:cardinality :one))
  (property :jc/name-en (:domain :jc/JinbutsuBunya) (:range :kotoba/String) (:cardinality :one))
  (property :jc/name-ja (:domain :jc/JinbutsuBunya) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/parent-bunya-id (:domain :jc/JinbutsuBunya) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/summary (:domain :jc/JinbutsuBunya) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :jc/jinbutsu-id (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :jc/name-en (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :one))
  (property :jc/name-ja (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/primary-role (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :one))
  (property :jc/secondary-roles (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/primary-bunya-id (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :one))
  (property :jc/active-era (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/birth-year (:domain :jc/Jinbutsu) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :jc/country-iso2 (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/wikidata-qid (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/lineage-shisouka-id (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/public-summary (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/evidence-status (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/evidence-limit (:domain :jc/Jinbutsu) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :jc/soshiki-id (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :jc/name-en (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :one))
  (property :jc/name-ja (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/org-kind (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :one))
  (property :jc/country-iso2 (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/founded-year (:domain :jc/Soshiki) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :jc/official-url (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/summary (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/wikidata-qid (:domain :jc/Soshiki) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :jc/shozoku-id (:domain :jc/ShozokuKankei) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :jc/jinbutsu-id (:domain :jc/ShozokuKankei) (:range :kotoba/String) (:cardinality :one))
  (property :jc/soshiki-id (:domain :jc/ShozokuKankei) (:range :kotoba/String) (:cardinality :one))
  (property :jc/role-kind (:domain :jc/ShozokuKankei) (:range :kotoba/String) (:cardinality :one))
  (property :jc/start-year (:domain :jc/ShozokuKankei) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :jc/end-year (:domain :jc/ShozokuKankei) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :jc/evidence-status (:domain :jc/ShozokuKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/non-inference (:domain :jc/ShozokuKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/source-url (:domain :jc/ShozokuKankei) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :jc/factoid-id (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :jc/from-jinbutsu-id (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :one))
  (property :jc/to-jinbutsu-id (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/lineage-shisouka-id (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/relation-kind (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :one))
  (property :jc/target-kind (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :one))
  (property :jc/target-title (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :one))
  (property :jc/claim-year (:domain :jc/EikyoFactoid) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :jc/claim-source-title (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/evidence-status (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/non-inference (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/source-url (:domain :jc/EikyoFactoid) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :jc/shutten-id (:domain :jc/JinbutsuShutten) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :jc/jinbutsu-id (:domain :jc/JinbutsuShutten) (:range :kotoba/String) (:cardinality :one))
  (property :jc/title (:domain :jc/JinbutsuShutten) (:range :kotoba/String) (:cardinality :one))
  (property :jc/source-kind (:domain :jc/JinbutsuShutten) (:range :kotoba/String) (:cardinality :one))
  (property :jc/year (:domain :jc/JinbutsuShutten) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :jc/checked-status (:domain :jc/JinbutsuShutten) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/source-url (:domain :jc/JinbutsuShutten) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :jc/kenkyu-id (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :jc/title (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :one))
  (property :jc/authors (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :one))
  (property :jc/venue (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/year (:domain :jc/KenkyuKonkyo) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :jc/domain (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :one))
  (property :jc/key-finding (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/design-implication-for-awai (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :jc/url (:domain :jc/KenkyuKonkyo) (:range :kotoba/String) (:cardinality :zero-or-one))

  (instance :jc/JinbutsuBunya :jc.bunya/computing (:bunya-id "computing") (:name-en "Computing") (:name-ja "計算機科学") (:summary "Root computing domain."))
  (instance :jc/JinbutsuBunya :jc.bunya/ai-computing (:bunya-id "ai-computing") (:name-en "AI & Computing") (:name-ja "AI・計算機") (:parent-bunya-id "computing") (:summary "Protocols, AI, and systems."))

  (instance :jc/Jinbutsu :jc.jinbutsu/vitalik-buterin (:jinbutsu-id "vitalik-buterin") (:name-en "Vitalik Buterin") (:name-ja "ヴィタリック・ブテリン") (:primary-role "founder") (:secondary-roles "thinker,author") (:primary-bunya-id "ai-computing") (:active-era "2010s-present") (:birth-year 1994) (:country-iso2 "CA") (:wikidata-qid "Q16197959") (:public-summary "Co-founder of Ethereum and public writer on protocol design and public goods funding.") (:evidence-status "checked-primary-source") (:evidence-limit "Public technical writing only; no financial or token endorsement."))
  (instance :jc/Jinbutsu :jc.jinbutsu/peter-thiel (:jinbutsu-id "peter-thiel") (:name-en "Peter Thiel") (:name-ja "ピーター・ティール") (:primary-role "investor") (:primary-bunya-id "ai-computing") (:evidence-status "checked-primary-source") (:public-summary "Venture investor and fellowship founder."))
  (instance :jc/Jinbutsu :jc.jinbutsu/glen-weyl (:jinbutsu-id "glen-weyl") (:name-en "Glen Weyl") (:name-ja "グレン・ワイル") (:primary-role "economist") (:primary-bunya-id "ai-computing") (:evidence-status "checked-primary-source") (:public-summary "Economist co-authoring quadratic funding research."))
  (instance :jc/Jinbutsu :jc.jinbutsu/michael-levin (:jinbutsu-id "michael-levin") (:name-en "Michael Levin") (:name-ja "マイケル・レヴィン") (:primary-role "scientist") (:primary-bunya-id "ai-computing") (:evidence-status "observed-explicit-ref") (:public-summary "Biologist researching morphogenesis and cybernetic goal-directedness."))
  (instance :jc/Jinbutsu :jc.jinbutsu/alan-kay (:jinbutsu-id "alan-kay") (:name-en "Alan Kay") (:name-ja "アラン・ケイ") (:primary-role "computer-scientist") (:primary-bunya-id "ai-computing") (:lineage-shisouka-id "alan-kay") (:evidence-status "checked-primary-source") (:public-summary "Pioneer of message-passing systems."))
  (instance :jc/Jinbutsu :jc.jinbutsu/xss-probe (:jinbutsu-id "xss-probe") (:name-en "<script>alert(\\"xss\\")</script> 'quote'") (:primary-role "tester") (:primary-bunya-id "ai-computing") (:evidence-status "hypothesis") (:public-summary "Summary with <b>tags</b> & 'quotes'") (:evidence-limit "Limit with <script>bad()</script>"))

  (instance :jc/Soshiki :jc.soshiki/ethereum-foundation (:soshiki-id "ethereum-foundation") (:name-en "Ethereum Foundation") (:name-ja "イーサリアム財団") (:org-kind "foundation") (:country-iso2 "CH") (:founded-year 2014) (:official-url "https://ethereum.foundation/") (:summary "Non-profit supporting Ethereum research.") (:wikidata-qid "Q55611104"))

  (instance :jc/ShozokuKankei :jc.shozoku/aff-buterin-eth (:shozoku-id "aff-buterin-eth") (:jinbutsu-id "vitalik-buterin") (:soshiki-id "ethereum-foundation") (:role-kind "co-founder") (:start-year 2014) (:evidence-status "checked-primary-source") (:non-inference "Public affiliation record only.") (:source-url "https://ethereum.foundation/"))
  (instance :jc/ShozokuKankei :jc.shozoku/aff-xss (:shozoku-id "aff-xss") (:jinbutsu-id "xss-probe") (:soshiki-id "ethereum-foundation") (:role-kind "observer") (:start-year 2020) (:end-year 2021) (:evidence-status "hypothesis") (:source-url "javascript:alert(1)"))

  (instance :jc/EikyoFactoid :jc.factoid/fc-buterin-ostrom (:factoid-id "fc-buterin-ostrom") (:from-jinbutsu-id "vitalik-buterin") (:lineage-shisouka-id "elinor-ostrom") (:relation-kind "builds-on") (:target-kind "intellectual-lineage-shisouka") (:target-title "Elinor Ostrom") (:claim-year 2021) (:claim-source-title "Public goods essays") (:evidence-status "observed-explicit-ref") (:non-inference "Attributed relation factoid only.") (:source-url "https://vitalik.ca/"))
  (instance :jc/EikyoFactoid :jc.factoid/fc-thiel-buterin (:factoid-id "fc-thiel-buterin") (:from-jinbutsu-id "peter-thiel") (:to-jinbutsu-id "vitalik-buterin") (:relation-kind "advisor-of") (:target-kind "jinbutsu") (:target-title "Vitalik Buterin") (:claim-year 2014) (:claim-source-title "Thiel Fellowship (2014)") (:evidence-status "checked-primary-source") (:non-inference "Attributed relation factoid only.") (:source-url "https://www.wikidata.org/wiki/Q16197959"))
  (instance :jc/EikyoFactoid :jc.factoid/fc-weyl-buterin (:factoid-id "fc-weyl-buterin") (:from-jinbutsu-id "glen-weyl") (:to-jinbutsu-id "vitalik-buterin") (:relation-kind "co-authored-with") (:target-kind "jinbutsu") (:target-title "Vitalik Buterin") (:claim-year 2018) (:claim-source-title "Liberal Radicalism (2018)") (:evidence-status "checked-primary-source") (:non-inference "Attributed relation factoid only.") (:source-url "https://glenweyl.com/"))
  (instance :jc/EikyoFactoid :jc.factoid/fc-levin-wiener (:factoid-id "fc-levin-wiener") (:from-jinbutsu-id "michael-levin") (:lineage-shisouka-id "norbert-wiener") (:relation-kind "builds-on") (:target-kind "intellectual-lineage-shisouka") (:target-title "Norbert Wiener") (:claim-year 2021) (:claim-source-title "Cybernetic biology essay") (:evidence-status "observed-explicit-ref") (:non-inference "Attributed relation factoid only.") (:source-url "https://example.org/levin-wiener"))
  (instance :jc/EikyoFactoid :jc.factoid/fc-xss (:factoid-id "fc-xss") (:from-jinbutsu-id "xss-probe") (:relation-kind "mentions") (:target-kind "work") (:target-title "<img src=x onerror=alert(1)>") (:claim-year 2024) (:evidence-status "unverified") (:source-url "javascript:alert(2)"))

  (instance :jc/JinbutsuShutten :jc.shutten/src-buterin-site (:shutten-id "src-buterin-site") (:jinbutsu-id "vitalik-buterin") (:title "Vitalik Buterin Website") (:source-kind "essay") (:checked-status "checked-official-profile") (:source-url "https://vitalik.ca/"))
  (instance :jc/JinbutsuShutten :jc.shutten/src-xss (:shutten-id "src-xss") (:jinbutsu-id "xss-probe") (:title "Bad Source <script>x</script>") (:source-kind "essay") (:checked-status "unverified") (:source-url "javascript:alert(3)"))

  (instance :jc/KenkyuKonkyo :jc.kenkyu/aral-2009 (:kenkyu-id "aral-2009-homophily-contagion") (:title "Distinguishing influence-based contagion from homophily-driven diffusion") (:authors "Sinan Aral, Lev Muchnik, Arun Sundararajan") (:venue "PNAS") (:year 2009) (:domain "social-contagion") (:key-finding "Homophily confounds naive contagion estimates.") (:design-implication-for-awai "Never report unadjusted influence scores.") (:url "https://www.pnas.org/doi/10.1073/pnas.0908800106"))
)`;

const IL_MODULE = `(ontology network-awai.apex.domain.intellectual-lineage
  (:schema-version "1")
  (:status "active")
  (:as-of "2026-12-27")
  (:issue "AWAI-4704")
  (class :il/ShisouKeifu (:required [:keifu-id :name-en]) (:optional [:name-ja :era :parent-keifu-id :summary]))
  (class :il/Shisouka (:required [:shisouka-id :name-en :primary-keifu-id]) (:optional [:name-ja :birth-year :death-year :is-core-five :repo-mention-count :core-contribution :evidence-status :evidence-limit]))
  (class :il/ShisouGainen (:required [:gainen-id :title-en :shisouka-id]) (:optional [:title-ja :category :year-introduced :definition :evidence-status :non-inference]))
  (class :il/ShisouShutten (:required [:shutten-id :shisouka-id :title :source-kind]) (:optional [:publication :year :checked-status :source-url]))
  (class :il/AwaiSeikabutsu (:required [:seikabutsu-id :title :repo :path]) (:optional [:layer :linear-id :pinned-ref :summary]))
  (class :il/ShisoukaKankei (:required [:skankei-id :from-shisouka-id :to-shisouka-id :relation-kind]) (:optional [:year-gap :summary :evidence-ref :evidence-status]))
  (class :il/EikyoKankei (:required [:kankei-id :shisouka-id :gainen-id :seikabutsu-id :relation-kind]) (:optional [:from-type :from-id :to-type :to-id :rationale :evidence-ref :evidence-status :non-inference]))

  (property :il/keifu-id (:domain :il/ShisouKeifu) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :il/name-en (:domain :il/ShisouKeifu) (:range :kotoba/String) (:cardinality :one))
  (property :il/name-ja (:domain :il/ShisouKeifu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/era (:domain :il/ShisouKeifu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/parent-keifu-id (:domain :il/ShisouKeifu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/summary (:domain :il/ShisouKeifu) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :il/shisouka-id (:domain :il/Shisouka) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :il/name-en (:domain :il/Shisouka) (:range :kotoba/String) (:cardinality :one))
  (property :il/name-ja (:domain :il/Shisouka) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/primary-keifu-id (:domain :il/Shisouka) (:range :kotoba/String) (:cardinality :one))
  (property :il/birth-year (:domain :il/Shisouka) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :il/death-year (:domain :il/Shisouka) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :il/is-core-five (:domain :il/Shisouka) (:range :kotoba/Bool) (:cardinality :zero-or-one))
  (property :il/repo-mention-count (:domain :il/Shisouka) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :il/core-contribution (:domain :il/Shisouka) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/evidence-status (:domain :il/Shisouka) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/evidence-limit (:domain :il/Shisouka) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :il/gainen-id (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :il/title-en (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :one))
  (property :il/title-ja (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/shisouka-id (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :one))
  (property :il/category (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/year-introduced (:domain :il/ShisouGainen) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :il/definition (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/evidence-status (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/non-inference (:domain :il/ShisouGainen) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :il/shutten-id (:domain :il/ShisouShutten) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :il/shisouka-id (:domain :il/ShisouShutten) (:range :kotoba/String) (:cardinality :one))
  (property :il/title (:domain :il/ShisouShutten) (:range :kotoba/String) (:cardinality :one))
  (property :il/publication (:domain :il/ShisouShutten) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/year (:domain :il/ShisouShutten) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :il/source-kind (:domain :il/ShisouShutten) (:range :kotoba/String) (:cardinality :one))
  (property :il/checked-status (:domain :il/ShisouShutten) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/source-url (:domain :il/ShisouShutten) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :il/seikabutsu-id (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :il/title (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :one))
  (property :il/repo (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :one))
  (property :il/path (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :one))
  (property :il/layer (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/linear-id (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/pinned-ref (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/summary (:domain :il/AwaiSeikabutsu) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :il/skankei-id (:domain :il/ShisoukaKankei) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :il/from-shisouka-id (:domain :il/ShisoukaKankei) (:range :kotoba/String) (:cardinality :one))
  (property :il/to-shisouka-id (:domain :il/ShisoukaKankei) (:range :kotoba/String) (:cardinality :one))
  (property :il/relation-kind (:domain :il/ShisoukaKankei) (:range :kotoba/String) (:cardinality :one))
  (property :il/year-gap (:domain :il/ShisoukaKankei) (:range :kotoba/I64) (:cardinality :zero-or-one))
  (property :il/summary (:domain :il/ShisoukaKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/evidence-ref (:domain :il/ShisoukaKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/evidence-status (:domain :il/ShisoukaKankei) (:range :kotoba/String) (:cardinality :zero-or-one))

  (property :il/kankei-id (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))
  (property :il/shisouka-id (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :one))
  (property :il/gainen-id (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :one))
  (property :il/seikabutsu-id (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :one))
  (property :il/relation-kind (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :one))
  (property :il/from-type (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/from-id (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/to-type (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/to-id (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/rationale (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/evidence-ref (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/evidence-status (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))
  (property :il/non-inference (:domain :il/EikyoKankei) (:range :kotoba/String) (:cardinality :zero-or-one))

  (instance :il/ShisouKeifu :il.keifu/mathematics-logic (:keifu-id "mathematics-logic") (:name-en "Mathematics & Logic") (:name-ja "数学・論理学") (:era "17th-20th c.") (:summary "Formal reasoning lineage."))
  (instance :il/ShisouKeifu :il.keifu/cybernetics-systems-theory (:keifu-id "cybernetics-systems-theory") (:name-en "Cybernetics & Systems Theory") (:name-ja "サイバネティクス・システム理論") (:era "20th c.") (:parent-keifu-id "mathematics-logic") (:summary "Negative feedback and control."))

  (instance :il/Shisouka :il.shisouka/gottfried-wilhelm-leibniz (:shisouka-id "gottfried-wilhelm-leibniz") (:name-en "Gottfried Wilhelm Leibniz") (:name-ja "ゴットフリート・ヴィルヘルム・ライプニッツ") (:primary-keifu-id "mathematics-logic") (:birth-year 1646) (:death-year 1716) (:is-core-five true) (:repo-mention-count 3) (:core-contribution "Universal characteristic and calculus ratiocinator.") (:evidence-status "observed-explicit-ref") (:evidence-limit "Historical inspiration only."))
  (instance :il/Shisouka :il.shisouka/norbert-wiener (:shisouka-id "norbert-wiener") (:name-en "Norbert Wiener") (:name-ja "ノーバート・ウィーナー") (:primary-keifu-id "cybernetics-systems-theory") (:birth-year 1894) (:death-year 1964) (:is-core-five true) (:repo-mention-count 4) (:core-contribution "Cybernetics, negative feedback, and automation ethics.") (:evidence-status "formal-implementation") (:evidence-limit "Deadband, damping, and hysteresis are proposal-only OaC; feedback control never proves consciousness or consent."))
  (instance :il/Shisouka :il.shisouka/w-ross-ashby (:shisouka-id "w-ross-ashby") (:name-en "W. Ross Ashby") (:name-ja "W・ロス・アシュビー") (:primary-keifu-id "cybernetics-systems-theory") (:birth-year 1903) (:death-year 1972) (:is-core-five false) (:repo-mention-count 2) (:core-contribution "Law of requisite variety.") (:evidence-status "formal-implementation") (:evidence-limit "Proposal-only variety check."))
  (instance :il/Shisouka :il.shisouka/elinor-ostrom (:shisouka-id "elinor-ostrom") (:name-en "Elinor Ostrom") (:name-ja "エリノア・オストロム") (:primary-keifu-id "cybernetics-systems-theory") (:birth-year 1933) (:death-year 2012) (:is-core-five false) (:repo-mention-count 2) (:core-contribution "Commons governance design principles.") (:evidence-status "observed-explicit-ref") (:evidence-limit "Institutional framing only."))
  (instance :il/Shisouka :il.shisouka/alan-kay (:shisouka-id "alan-kay") (:name-en "Alan Kay") (:name-ja "アラン・ケイ") (:primary-keifu-id "cybernetics-systems-theory") (:birth-year 1940) (:is-core-five false) (:repo-mention-count 1) (:core-contribution "Message passing and personal computing.") (:evidence-status "gap-unreferenced-in-repos") (:evidence-limit "Unreferenced in core OaC files."))

  (instance :il/ShisouGainen :il.gainen/wiener-negative-feedback (:gainen-id "wiener-negative-feedback") (:title-en "Negative Feedback") (:title-ja "負帰還") (:shisouka-id "norbert-wiener") (:category "cybernetics") (:year-introduced 1948) (:definition "Bounded error-correcting feedback loop.") (:evidence-status "formal-implementation") (:non-inference "Never lifts hold or grants execution authority."))
  (instance :il/ShisouShutten :il.shutten/src-wiener-cybernetics-1948 (:shutten-id "src-wiener-cybernetics-1948") (:shisouka-id "norbert-wiener") (:title "Cybernetics: or Control and Communication in the Animal and the Machine") (:publication "MIT Press") (:year 1948) (:source-kind "book") (:checked-status "checked-in-repo-citation") (:source-url "https://mitpress.mit.edu/9780262537841/cybernetics-or-control-and-communication-in-the-animal-and-the-machine/"))
  (instance :il/AwaiSeikabutsu :il.seikabutsu/apex-cybernetics-feedback (:seikabutsu-id "apex-cybernetics-feedback") (:title "Apex Cybernetics Negative-Feedback OaC") (:repo "network-awai/network-awai-apex") (:path "ontology/otehon/cybernetics-feedback.mts") (:layer "osdk-ontology") (:linear-id "JUN-1876") (:pinned-ref "84dc634f0bc40abd652c04e0eb4956728e0e5ff8") (:summary "Executable Otehon implementing Wiener deadband and Ashby variety."))

  (instance :il/ShisoukaKankei :il.skankei/sk-leibniz-wiener (:skankei-id "sk-leibniz-wiener") (:from-shisouka-id "gottfried-wilhelm-leibniz") (:to-shisouka-id "norbert-wiener") (:relation-kind "theoretical-precursor") (:year-gap 248) (:summary "Wiener named Leibniz the patron saint of cybernetics.") (:evidence-ref "Wiener 1948") (:evidence-status "checked-primary-source"))
  (instance :il/ShisoukaKankei :il.skankei/sk-wiener-ashby (:skankei-id "sk-wiener-ashby") (:from-shisouka-id "norbert-wiener") (:to-shisouka-id "w-ross-ashby") (:relation-kind "builds-on") (:year-gap 9) (:summary "Ashby extended Wiener cybernetics with requisite variety.") (:evidence-ref "Ashby 1956") (:evidence-status "checked-primary-source"))

  (instance :il/EikyoKankei :il.eikyo/ek-wiener-apex-feedback (:kankei-id "ek-wiener-apex-feedback") (:shisouka-id "norbert-wiener") (:gainen-id "wiener-negative-feedback") (:seikabutsu-id "apex-cybernetics-feedback") (:relation-kind "formalizes") (:from-type "concept") (:from-id "wiener-negative-feedback") (:to-type "artifact") (:to-id "apex-cybernetics-feedback") (:rationale "Implements Wiener deadband, hysteresis, damping, and clamping in JUN-1876 OaC.") (:evidence-ref "network-awai-apex:ontology/otehon/cybernetics-feedback.mts") (:evidence-status "formal-implementation") (:non-inference "Proposal-only; never grants execution authority."))
)`;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function buildFixtures() {
  const jcSnap = buildDomainSnapshot(parseModule(JC_MODULE), {
    repo: 'network-awai/network-awai-apex',
    commit: '3279204aa45ccff5ba672923d0c0f205a99c349b',
    path: 'ontology/domains/jinbutsu-chishiki.kotoba',
    sha256: sha256(JC_MODULE),
  });
  const ilSnap = buildDomainSnapshot(parseModule(IL_MODULE), {
    repo: 'network-awai/network-awai-apex',
    commit: '220622ea0d3fc542254be2e84fc36abe62fe145c',
    path: 'ontology/domains/intellectual-lineage.kotoba',
    sha256: sha256(IL_MODULE),
  });
  const jcVerified = verifyOntologySnapshot(jcSnap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: jcSnap.basisCid });
  const ilVerified = verifyOntologySnapshot(ilSnap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: ilSnap.basisCid });
  return { jcSnap, ilSnap, jcVerified, ilVerified };
}

function seedFakeStore(fixtures: ReturnType<typeof buildFixtures>) {
  const store = fakeStore();
  for (const snap of [fixtures.jcSnap, fixtures.ilSnap]) {
    for (const [cid, bytes] of snap.blocks.entries()) {
      store.objects.set(`ipld/${cid}`, Buffer.from(bytes));
    }
  }
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };
  const deps = {
    fetchImpl: store.fetchImpl,
    now: NOW,
    wikiDomainBasisCids: {
      'jinbutsu-chishiki': fixtures.jcSnap.basisCid,
      'intellectual-lineage': fixtures.ilSnap.basisCid,
    },
  };
  return { store, env, deps };
}

test('AWAI-5028 pure resolver: Jinbutsu and Shisouka cards, mutual links, all 7 classes per domain, zero rankings', () => {
  const { jcVerified, ilVerified, jcSnap, ilSnap } = buildFixtures();
  const snapshots = { jinbutsu: jcVerified.tables, lineage: ilVerified.tables };

  const vitalik = resolveKotobaDomainWikiObject('jinbutsu-chishiki', 'Jinbutsu', 'vitalik-buterin', snapshots, { basisCidOverride: jcSnap.basisCid });
  assert.equal(vitalik.ok, true);
  if (!vitalik.ok) return;
  assert.equal(vitalik.card.status, 'observed');
  assert.equal(vitalik.card.title, 'Vitalik Buterin (ヴィタリック・ブテリン)');
  assert.equal(vitalik.card.provenance.basisCid, jcSnap.basisCid);
  assert.deepEqual(vitalik.card.guards, {
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
  });
  // Unique property names (React key safety).
  assert.equal(new Set(vitalik.card.properties.map((p) => p.name)).size, vitalik.card.properties.length);
  // Check sections: affiliations, timeline, factoids, crosswalk, sources, evidence-limit.
  const vSecIds = (vitalik.card.sections ?? []).map((s) => s.id);
  for (const id of ['affiliations', 'timeline', 'factoids', 'crosswalk', 'sources', 'evidence-limit']) {
    assert.ok(vSecIds.includes(id), 'missing section ' + id);
  }
  const affSec = vitalik.card.sections!.find((s) => s.id === 'affiliations')!;
  assert.ok(affSec.items.some((i) => i.href === '/objects/jinbutsu-chishiki/Soshiki/ethereum-foundation' && i.meta?.includes('2014-present')));
  const timelineSec = vitalik.card.sections!.find((s) => s.id === 'timeline')!;
  const years = timelineSec.items.map((i) => Number(i.label));
  assert.deepEqual(years, [...years].sort((a, b) => a - b));
  assert.ok(years.includes(1994) && years.includes(2014) && years.includes(2018) && years.includes(2021));
  assert.ok(vitalik.card.outboundLinks.some((l) => l.crossDomain && l.targetHref === '/objects/intellectual-lineage/Shisouka/elinor-ostrom'));
  assert.ok(vitalik.card.inboundLinks.some((l) => l.targetHref === '/objects/jinbutsu-chishiki/Jinbutsu/peter-thiel'));
  assert.ok(vitalik.card.inboundLinks.some((l) => l.targetHref === '/objects/jinbutsu-chishiki/Jinbutsu/glen-weyl'));

  // Zero influence percentages / ranking scores / psychometric scores.
  const vJson = JSON.stringify(vitalik.card);
  assert.doesNotMatch(vJson, /influencePct|influencePercent|rankingScore|psychometricScore|mbti|bigFive/i);

  // Shisouka mutual links + Awai artifact + cross-domain inbound from michael-levin.
  const wiener = resolveKotobaDomainWikiObject('intellectual-lineage', 'Shisouka', 'norbert-wiener', snapshots, { basisCidOverride: ilSnap.basisCid });
  assert.equal(wiener.ok, true);
  if (!wiener.ok) return;
  assert.equal(wiener.card.title, 'Norbert Wiener (ノーバート・ウィーナー)');
  assert.ok(wiener.card.properties.some((p) => p.name === 'isCoreFive' && p.value === 'true'));
  assert.ok(wiener.card.inboundLinks.some((l) => l.targetHref === '/objects/intellectual-lineage/Shisouka/gottfried-wilhelm-leibniz'));
  assert.ok(wiener.card.outboundLinks.some((l) => l.targetHref === '/objects/intellectual-lineage/Shisouka/w-ross-ashby'));
  assert.ok(wiener.card.outboundLinks.some((l) => l.targetHref === '/objects/intellectual-lineage/AwaiSeikabutsu/apex-cybernetics-feedback'));
  assert.ok(wiener.card.inboundLinks.some((l) => l.crossDomain && l.targetHref === '/objects/jinbutsu-chishiki/Jinbutsu/michael-levin'));

  const leibniz = resolveKotobaDomainWikiObject('intellectual-lineage', 'Shisouka', 'gottfried-wilhelm-leibniz', snapshots, { basisCidOverride: ilSnap.basisCid });
  assert.equal(leibniz.ok, true);
  if (!leibniz.ok) return;
  assert.ok(leibniz.card.outboundLinks.some((l) => l.targetHref === '/objects/intellectual-lineage/Shisouka/norbert-wiener'));

  const ashby = resolveKotobaDomainWikiObject('intellectual-lineage', 'Shisouka', 'w-ross-ashby', snapshots, { basisCidOverride: ilSnap.basisCid });
  assert.equal(ashby.ok, true);
  if (!ashby.ok) return;
  assert.ok(ashby.card.inboundLinks.some((l) => l.targetHref === '/objects/intellectual-lineage/Shisouka/norbert-wiener'));

  // Follow every targetHref on vitalik and wiener cards -> zero dead links.
  for (const link of [...vitalik.card.outboundLinks, ...vitalik.card.inboundLinks, ...wiener.card.outboundLinks, ...wiener.card.inboundLinks]) {
    const m = /^\/objects\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(link.targetHref);
    assert.ok(m, 'unexpected href: ' + link.targetHref);
    const resolved = resolveKotobaDomainWikiObject(
      decodeURIComponent(m[1]!) as 'jinbutsu-chishiki' | 'intellectual-lineage',
      decodeURIComponent(m[2]!),
      decodeURIComponent(m[3]!),
      snapshots,
    );
    assert.equal(resolved.ok, true, 'dead link: ' + link.targetHref);
  }

  // Remaining row classes resolve directly.
  for (const [d, t, pk] of [
    ['jinbutsu-chishiki', 'ShozokuKankei', 'aff-buterin-eth'],
    ['jinbutsu-chishiki', 'EikyoFactoid', 'fc-buterin-ostrom'],
    ['jinbutsu-chishiki', 'KenkyuKonkyo', 'aral-2009-homophily-contagion'],
    ['intellectual-lineage', 'ShisoukaKankei', 'sk-leibniz-wiener'],
    ['intellectual-lineage', 'EikyoKankei', 'ek-wiener-apex-feedback'],
  ] as const) {
    const r = resolveKotobaDomainWikiObject(d, t, pk, snapshots);
    assert.equal(r.ok, true, `${d}/${t}/${pk}`);
  }

  // Fail-closed evidenceStatus for gap-unreferenced-in-repos.
  const alanKayIl = resolveKotobaDomainWikiObject('intellectual-lineage', 'Shisouka', 'alan-kay', snapshots);
  assert.equal(alanKayIl.ok, true);
  if (alanKayIl.ok) {
    assert.equal(alanKayIl.card.status, 'hypothesis');
    assert.ok(alanKayIl.card.inboundLinks.some((l) => l.crossDomain && l.targetHref === '/objects/jinbutsu-chishiki/Jinbutsu/alan-kay'));
  }
});

test('AWAI-5028 search: Leibniz, ライプニッツ, Wiener, Vitalik, filters, and bounds', () => {
  const { jcVerified, ilVerified } = buildFixtures();
  const snapshots = { jinbutsu: jcVerified.tables, lineage: ilVerified.tables };

  for (const [q, expectedHref] of [
    ['Leibniz', '/objects/intellectual-lineage/Shisouka/gottfried-wilhelm-leibniz'],
    ['ライプニッツ', '/objects/intellectual-lineage/Shisouka/gottfried-wilhelm-leibniz'],
    ['Wiener', '/objects/intellectual-lineage/Shisouka/norbert-wiener'],
    ['Vitalik', '/objects/jinbutsu-chishiki/Jinbutsu/vitalik-buterin'],
  ] as const) {
    const hits = searchKotobaDomainWiki(snapshots, { query: q, limit: 10 });
    assert.ok(hits.length >= 1, q);
    assert.equal(hits[0]!.href, expectedHref, q);
    assert.equal(hits[0]!.kind, 'object', q);
  }
  const filtered = searchKotobaDomainWiki(snapshots, { query: 'Wiener', domain: 'jinbutsu-chishiki' });
  assert.ok(filtered.every((h) => h.domainId === 'jinbutsu-chishiki'));
  const typeFiltered = searchKotobaDomainWiki(snapshots, { query: 'Wiener', objectType: 'Shisouka' });
  assert.deepEqual(typeFiltered.map((h) => h.href), ['/objects/intellectual-lineage/Shisouka/norbert-wiener']);
});

test('AWAI-5028 Worker E2E: live snapshot loading, LRU cache, HTML XSS escape, 404/400, schema roots, READ_DENY_CIDS 451', async () => {
  clearSnapshotCache();
  const fixtures = buildFixtures();
  const { env, deps } = seedFakeStore(fixtures);

  // 1. Vitalik HTML & JSON via Worker.
  const vHtmlRes = await handle(new Request('https://yataverse.com/objects/jinbutsu-chishiki/Jinbutsu/vitalik-buterin?format=html'), env, deps);
  assert.equal(vHtmlRes.status, 200);
  assert.equal(vHtmlRes.headers.get('content-security-policy'), WIKI_HTML_CSP);
  const vHtml = await vHtmlRes.text();
  assert.match(vHtml, /Vitalik Buterin \(ヴィタリック・ブテリン\)/);
  assert.match(vHtml, /Ethereum Foundation/);
  assert.match(vHtml, /2014/);
  assert.match(vHtml, /elinor-ostrom/);
  assert.match(vHtml, /Data != Authority/);
  assert.ok(!/<script/i.test(vHtml), 'zero script tags in HTML fallback');

  const statsAfterFirst = getSnapshotCacheStats();
  assert.ok(statsAfterFirst.entries >= 2);
  const hitsBeforeSecond = statsAfterFirst.hits;

  // Second request hits LRU cache (no extra B2 reads).
  const vJsonRes = await handle(new Request('https://yataverse.com/ontology/v1/wiki/objects/jinbutsu-chishiki/Jinbutsu/vitalik-buterin'), env, deps);
  assert.equal(vJsonRes.status, 200);
  const vJson = await vJsonRes.json();
  assert.equal(vJson.card.primaryKey, 'vitalik-buterin');
  assert.equal(vJson.card.guards.piiExcluded, true);
  assert.equal(vJson.card.guards.fullTextBytesHeld, 0);
  assert.ok(getSnapshotCacheStats().hits > hitsBeforeSecond, 'expected LRU cache hit');

  // Shell JSON without format=html or Accept: text/html.
  const shellJsonRes = await handle(new Request('https://yataverse.com/objects/intellectual-lineage/Shisouka/norbert-wiener'), env, deps);
  assert.equal(shellJsonRes.status, 200);
  const shellJson = await shellJsonRes.json();
  assert.equal(shellJson.card.primaryKey, 'norbert-wiener');
  assert.ok(shellJson.card.inboundLinks.some((l: { targetHref: string }) => l.targetHref.endsWith('/gottfried-wilhelm-leibniz')));

  // 2. Wiener HTML.
  const wHtmlRes = await handle(new Request('https://yataverse.com/objects/intellectual-lineage/Shisouka/norbert-wiener?format=html'), env, deps);
  assert.equal(wHtmlRes.status, 200);
  const wHtml = await wHtmlRes.text();
  assert.match(wHtml, /Norbert Wiener \(ノーバート・ウィーナー\)/);
  assert.match(wHtml, /gottfried-wilhelm-leibniz/);
  assert.match(wHtml, /w-ross-ashby/);
  assert.match(wHtml, /apex-cybernetics-feedback/);
  assert.match(wHtml, /michael-levin/);
  assert.ok(!/<script/i.test(wHtml));

  // 3. Search via Worker API (Latin + Japanese).
  for (const [q, expected] of [
    ['Leibniz', '/objects/intellectual-lineage/Shisouka/gottfried-wilhelm-leibniz'],
    [encodeURIComponent('ライプニッツ'), '/objects/intellectual-lineage/Shisouka/gottfried-wilhelm-leibniz'],
    ['Wiener', '/objects/intellectual-lineage/Shisouka/norbert-wiener'],
    ['Vitalik', '/objects/jinbutsu-chishiki/Jinbutsu/vitalik-buterin'],
  ] as const) {
    const sRes = await handle(new Request('https://yataverse.com/ontology/v1/wiki/search?q=' + q), env, deps);
    assert.equal(sRes.status, 200);
    const sBody = await sRes.json();
    assert.equal(sBody.dataEqualsAuthority, false);
    assert.equal(sBody.piiExcluded, true);
    assert.equal(sBody.fullTextBytesHeld, 0);
    assert.ok(sBody.hits.some((h: { href: string }) => h.href === expected), 'search missing ' + expected);
  }

  // 4. XSS escaping & javascript: URL rejection on ?format=html.
  const xssRes = await handle(new Request('https://yataverse.com/objects/jinbutsu-chishiki/Jinbutsu/xss-probe?format=html'), env, deps);
  assert.equal(xssRes.status, 200);
  const xssHtml = await xssRes.text();
  assert.ok(!/<script/i.test(xssHtml), 'raw <script> must be escaped');
  assert.ok(!/javascript:/i.test(xssHtml), 'javascript: URL must not render');
  assert.match(xssHtml, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.match(xssHtml, /&#39;quote&#39;/);

  // 5. Honest 404 / 400 / schema roots preserved.
  const missJson = await handle(new Request('https://yataverse.com/ontology/v1/wiki/objects/jinbutsu-chishiki/Jinbutsu/does-not-exist'), env, deps);
  assert.equal(missJson.status, 404);
  const missHtml = await handle(new Request('https://yataverse.com/objects/intellectual-lineage/Shisouka/does-not-exist?format=html'), env, deps);
  assert.equal(missHtml.status, 404);
  const badType = await handle(new Request('https://yataverse.com/ontology/v1/wiki/objects/jinbutsu-chishiki/NopeType/x'), env, deps);
  assert.equal(badType.status, 404);
  const badSeg = await handle(new Request('https://yataverse.com/ontology/v1/wiki/objects/jinbutsu-chishiki/Jinbutsu/Bad%20Id'), env, deps);
  assert.equal(badSeg.status, 400);
  const jcRoot = await handle(new Request('https://yataverse.com/objects/jinbutsu-chishiki/Jinbutsu/jinbutsu-root?format=html'), env, deps);
  assert.equal(jcRoot.status, 200);
  const ilRoot = await handle(new Request('https://yataverse.com/objects/intellectual-lineage/Shisouka/shisouka-root?format=html'), env, deps);
  assert.equal(ilRoot.status, 200);

  // 6. READ_DENY_CIDS fail-closed 451 with cache-control: no-store.
  const denyEnv = { ...env, READ_DENY_CIDS: fixtures.jcSnap.basisCid };
  for (const denyPath of [
    '/ontology/v1/wiki/objects/jinbutsu-chishiki/Jinbutsu/vitalik-buterin',
    '/objects/jinbutsu-chishiki/Jinbutsu/vitalik-buterin?format=html',
    '/ontology/v1/wiki/search?q=Vitalik',
  ]) {
    const denyRes = await handle(new Request('https://yataverse.com' + denyPath), denyEnv, deps);
    assert.equal(denyRes.status, 451, denyPath);
    assert.equal(denyRes.headers.get('cache-control'), 'no-store', denyPath);
  }
});
