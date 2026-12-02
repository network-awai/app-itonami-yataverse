import { encodeCarV1 } from '../../src/car.mjs';
import { packFiles } from '../../src/unixfs.mjs';

export const revision = '534548b2473158cae17084db4305f5bfce7f0529';
const sourceRoot = `https://github.com/network-awai/app-itonami-yataverse/blob/${revision}/`;
const androidBasis = 'bafyreigwvvkhbmrxyhzy4dnvqdvhilvgd7y4yp3aix7t6f7oskhh4qzoly';
const sources = [
  ['gateway', 'Worker のリクエスト処理', 'worker/src/index.mjs'],
  ['gateway-config', 'Worker の構成とストレージ上限', 'worker/wrangler.jsonc'],
  ['client', 'CLI の CAR 書き込みと独立読み戻し', 'src/client.mjs'],
  ['dag', 'DAG の閉包と一意ブロックの収集', 'src/dag.mjs'],
  ['unixfs', 'UnixFS の分割と CID 単位の再利用', 'src/unixfs.mjs'],
  ['receipt', '署名レシートのデータモデル', 'docs/storage-receipt-design.md'],
  ['retention', '保持リースと独立検証の設計', 'docs/retention-design.md'],
  ['drive', '暗号化 Drive パックのクライアント', 'src/drive-packs.mjs'],
  ['sql', 'Ontology SQL の Worker 実装', 'worker/src/ontology.mjs'],
  ['foundry', 'Foundry v2 の認証と公開 CID の選択', 'worker/src/foundry-v2.mts'],
  ['local', 'ループバック OSDK の運用と永続化', 'docs/osdk-loopback-server.md'],
  ['experiment', 'UnixFS 重複計測の入力と再現手順', 'examples/yataverse-architecture/README.md'],
].map(([sourceId, label, page]) => ({
  sourceId, label, url: sourceId === 'experiment' ? '#experiment' : sourceRoot + page,
  revision: sourceId === 'experiment' ? 'このカタログのビルド' : revision.slice(0, 7),
}));
sources.push({
  sourceId: 'android-live', label: 'Android オントロジーの本番スナップショット',
  url: `https://yataverse.com/ontology/v1/inspect/${androidBasis}`, revision: '2026-12-03 JST の読み戻し',
});

const components = [
  ['cli', 'CLI / MCP', 'クライアント', 'CID の計算、アップロード入力の検証、受領レシートと読み戻しの照合を行う。', 'client'],
  ['drive', 'Awai Drive', 'クライアント', '端末で準備した暗号化パックを送る。復号やファイルの意味はクライアント側が持つ。', 'drive'],
  ['worker', 'Yataverse Worker', 'ゲートウェイ', 'リクエストの認可と上限、CID・コーデックの検証、B2 を使った保存と読み取りを担当する。', 'gateway'],
  ['ipld', 'IPLD / CAR / UnixFS', 'データ形式', 'CID の参照でブロックを DAG に構成する。CAR はルートとブロックを束ねる。', 'dag'],
  ['b2', 'Backblaze B2', '保存', 'S3 互換 API でブロックを CID に対応するキーへ保存する。', 'gateway-config'],
  ['reader', 'セルフホスト Reader', '保存', 'B2 に対象がない場合の読み取り経路。取得したブロックも CID を照合する。', 'gateway'],
  ['receipt', '署名付き保存レシート', '検証', '保存とその直後の読み戻しを、リクエストと内容のダイジェストに紐づける。', 'receipt'],
  ['retention', '保持リース', '検証', '期限付き保持や独立検証を表す別のレシート・ステータスモデル。', 'retention'],
  ['sql', 'Ontology SQL', '照会', '固定 CID のスナップショットを検証し、制限付きの読み取り専用 SELECT を実行する。', 'sql'],
  ['foundry', 'Foundry v2 / OSDK', '照会', 'OAuth 認証後、公開設定で指定されたスナップショットを型付きクライアントから参照する。', 'foundry'],
  ['loopback', 'ローカル OSDK ストア', '照会', 'ループバックで型付きオブジェクトを提供する。ローカルのスナップショットと編集ジャーナルを持つ。', 'local'],
].map(([componentId, label, layer, summary, sourceId]) => ({ componentId, label, layer, summary, sourceId }));

const flowDefinitions = [
  {
    flowId: 'write', label: 'CAR を保存', route: 'POST /ipfs/', sourceId: 'gateway',
    summary: '送信前のローカル検証から、保存先での照合と署名レシート、クライアントの再読まで。',
    steps: [
      ['cli', 'CAR を準備', 'ルートとブロックをまとめ、送信前にローカルで検証する。'],
      ['worker', '受け入れ検証', '認可、上限、CID、DAG の閉包と到達可能性を判定する。'],
      ['b2', '格納と再読', 'CID キーへ保存し、B2 から読み直したバイトを照合する。'],
      ['receipt', '署名レシート', 'リクエスト ID とブロック集合をレシートに紐付ける。'],
      ['cli', '独立読み戻し', 'ルートを再取得して、送った各ブロックと一致を確認する。'],
    ],
  },
  {
    flowId: 'read', label: 'CID で取得', route: 'GET /ipfs/<cid>', sourceId: 'gateway',
    summary: 'B2 を優先し、欠損時は Reader に進む。返却前にコンテンツと CID を照合する。',
    steps: [
      ['worker', 'CID を受け付ける', 'CID と公開読み取りポリシーを評価する。'],
      ['b2', '保存先を読む', '要求 CID に対応するブロックを読み込む。'],
      ['reader', 'B2 欠損時に補完', '設定済み Reader を試す。B2 に存在する場合はこの段階を通らない。'],
      ['ipld', 'ハッシュを照合', '検証済みのブロックを返す。CAR は到達可能なブロックを一意にまとめる。'],
    ],
  },
  {
    flowId: 'drive', label: '暗号化パック', route: '/awai-drive/v1/packs/<sha256>', sourceId: 'drive',
    summary: 'クライアントが暗号化したパックを SHA-256 で指定して保存・取得する。',
    steps: [
      ['drive', '端末で暗号化', 'この経路に渡すのは暗号化済みパック。'],
      ['worker', 'パックを検証', 'サイズ、パックのハッシュ、CAR の形式とブロックを検証する。'],
      ['b2', 'パックを保管', '保存したパックを読み戻して照合する。'],
      ['drive', '端末で取得', 'クライアントが取得データを再検証し、復号は端末で行う。'],
    ],
  },
  {
    flowId: 'query', label: 'オントロジー照会', route: '/ontology/sql · /api/v2/ontologies', sourceId: 'sql',
    summary: '同じ basis CID に対し、Ontology SQL は個別行を、Foundry v2 は公開構成に応じた型付き情報を返す。',
    steps: [
      ['worker', 'スナップショット選択', '読み取り条件や公開設定に沿って basis CID を解決する。'],
      ['ipld', 'CAR の閉包を検証', 'ルートと参照先ブロックを確認する。'],
      ['sql', 'SQL で行を照会', '走査数、出力行数、応答サイズの制限を適用する。'],
      ['foundry', 'OSDK で型付き取得', 'OAuth の読み取り権限と公開 CID の設定に従う。'],
    ],
  },
];
const flows = flowDefinitions.map(({ steps, ...flow }) => flow);
const steps = flowDefinitions.flatMap(({ flowId, steps }) => steps.map(([componentId, label, summary], index) => ({
  stepId: `${flowId}-${index + 1}`, flowId, componentId, sequence: index + 1, label, summary,
})));

export function runExperiment() {
  const repeated = Buffer.alloc(256 * 1024, 65);
  const distinct = Buffer.alloc(256 * 1024, 66);
  const inputBytes = repeated.length * 2 + distinct.length;
  const packed = packFiles({ 'a.bin': repeated, 'b.bin': repeated, 'c.bin': distinct });
  return { inputBytes, carBytes: encodeCarV1([packed.root], [...packed.blocks].map(([cid, bytes]) => ({ cid, bytes }))).length, blocks: packed.blocks.size };
}

export function createCatalog() {
  const sample = runExperiment();
  const metrics = [
    ['block-limit', 'ブロックのサイズ上限', 16 * 1024 * 1024, 'bytes', 'contract', 'Worker 構成の MAX_BLOCK_BYTES。実測スループットの指標ではない。', 'worker', 'gateway-config'],
    ['car-limit', 'CAR のサイズ上限', 32 * 1024 * 1024, 'bytes', 'contract', 'MAX_CAR_BYTES を上書きしない場合の既定値。', 'worker', 'gateway'],
    ['car-blocks', 'CAR あたりの上限', 256, 'blocks', 'contract', 'MAX_CAR_BLOCKS を上書きしない場合の既定値。', 'worker', 'gateway'],
    ['drive-limit', 'Drive パックの上限', 12 * 1024 * 1024, 'bytes', 'contract', 'Worker 構成の DRIVE_MAX_PACK_BYTES。', 'drive', 'gateway-config'],
    ['snapshot-limit', '公開 SQL のスナップショット上限', 1024 * 1024, 'bytes', 'contract', '読み取るスナップショットブロックの合計。', 'sql', 'sql'],
    ['scan-limit', 'SQL の走査上限', 20000, 'rows', 'contract', '公開 Worker の最大走査行数。', 'sql', 'sql'],
    ['rows-limit', 'SQL の結果行上限', 500, 'rows', 'contract', '公開 Worker の最大結果行数。', 'sql', 'sql'],
    ['android-bytes', 'Android CAR の転送サイズ', 978736, 'bytes', 'readback', '2026-12-03 JST。公開 CAR の1回の読み戻し。', 'ipld', 'android-live'],
    ['android-blocks', 'Android CAR のブロック数', 5, 'blocks', 'readback', '2026-12-03 JST。同じ CID の読み戻しで全ブロックを照合。', 'ipld', 'android-live'],
    ['android-facts', 'Android スナップショットのレコード数', 337, 'records', 'readback', '2026-12-03 JST。生成 OSDK の認証付き読み戻し。', 'foundry', 'android-live'],
    ['experiment-input', '実験の入力ファイル合計', sample.inputBytes, 'bytes', 'experiment', '256 KiB のファイル3件。うち2件は同一内容。', 'ipld', 'experiment'],
    ['experiment-car', '実験の生成 CAR', sample.carBytes, 'bytes', 'experiment', 'UnixFS のディレクトリと CAR ヘッダーを含む実測サイズ。', 'ipld', 'experiment'],
    ['experiment-blocks', '実験の一意ブロック', sample.blocks, 'blocks', 'experiment', '共通の raw ブロック、異なる raw ブロック、ディレクトリ。', 'ipld', 'experiment'],
  ].map(([metricId, label, value, unit, kind, scope, componentId, sourceId]) => ({
    metricId, label, value: Number(value), unit, kind, scope, componentId, sourceId,
  }));
  return {
    YataverseSource: sources, YataverseComponent: components, YataverseFlow: flows,
    YataverseFlowStep: steps, YataverseMetric: metrics,
  };
}
