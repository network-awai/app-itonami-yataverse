import evidence from './generation-qualification-evidence.json' with { type: 'json' };

const semantics = [
  { caseId: 'murakumo-text', name: 'Murakumo の端末内テキスト推論', modality: 'text',
    surfaceId: 'murakumo', modelId: 'qwen3-0.6b-q8_0', route: 'Android 内の llama.cpp',
    dataBoundary: '合成テスト文を端末内で処理する。外部送信しない。',
    acceptance: '固定モデルのサイズと SHA-256 を照合し、モデルを取り込んでロードする。既知の1問に対するテキスト、実行エンジン、出力トークン数を確認し、最後に解放する。',
    expectedSequence: 'fixture-verified,imported,loaded,requested,generated,released', artifactType: 'text/plain' },
  { caseId: 'gaka-image', name: 'Gaka の画像生成', modality: 'image',
    surfaceId: 'gaka', modelId: 'compatible-commercial-image-model', route: '同一署名の Murakumo 画像エンジン',
    dataBoundary: '合成テスト文のみ。商品版の画像モデル制限とアプリ署名の条件を適用する。',
    acceptance: '現行ビルドで承認済みモデルを使って生成を実行し、新しい PNG のデコード、寸法、SHA-256 を確認する。',
    expectedSequence: 'model-ready,requested,generated', artifactType: 'image/png' },
  { caseId: 'dougaka-video', name: 'Dougaka のモデルによる動画生成', modality: 'video',
    surfaceId: 'dougaka', modelId: '', route: 'generation.murakumo.cloud の宣言済み生成 API',
    dataBoundary: 'アプリ内で確認を受けた合成テスト文のみ。検証用トークンはログと台帳に保存しない。',
    acceptance: 'カタログ上で有効な動画モデルと操作同意を確認し、ジョブ完了後に成果物の SHA-256 と映像ストリーム、再生時間を確認する。',
    expectedSequence: 'catalog-verified,approved,submitted,completed,artifact-verified', artifactType: 'video/mp4' },
];

type Event = { state: string; elapsedMs?: number; detail: string };
type Run = { runId: string; caseId: string; environment: string; outcome: 'pass' | 'blocked' | 'fail' | 'historical-pass';
  model: string; engine: string; artifactSha256?: string; artifactBytes?: number; artifactRef?: string;
  outcomeDetail: string; events: Event[] };

const artifact = /^[a-f0-9]{64}$/;
const runs = (evidence as Run[]).map(run => {
  const spec = semantics.find(row => row.caseId === run.caseId);
  const elapsed = run.events.flatMap(event => event.elapsedMs === undefined ? [] : [event.elapsedMs]);
  if (!spec || !run.events.length || elapsed.some((ms, i) =>
    !Number.isSafeInteger(ms) || ms < (elapsed[i - 1] ?? 0))) {
    throw new Error(`Invalid generation qualification record: ${run.runId}`);
  }
  if (run.outcome === 'pass' && (run.events.map(event => event.state).join(',') !== spec.expectedSequence ||
      !run.artifactSha256 || !artifact.test(run.artifactSha256) || !run.artifactBytes || !run.artifactRef)) {
    throw new Error(`Pass requires the full sequence and a verified artifact: ${run.runId}`);
  }
  if (run.outcome === 'blocked' && (run.events.at(-1)?.state !== 'blocked' || run.artifactSha256)) {
    throw new Error(`Blocked run cannot report a generated artifact: ${run.runId}`);
  }
  return run;
});

export const generationQualificationCatalog = {
  AndroidGenerationSemantics: semantics,
  AndroidGenerationKinetics: runs.flatMap(run => run.events.map((event, i) => ({
    ...event, runId: run.runId, sequence: i + 1, eventId: `${run.runId}/${i + 1}`,
  }))),
  AndroidGenerationDynamic: runs.map(({ events, ...run }) => ({
    ...run, elapsedMs: events.at(-1)!.elapsedMs,
  })),
};
