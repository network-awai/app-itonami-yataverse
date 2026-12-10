const $ = (id) => document.getElementById(id);
const visibleStages = ['build', 'transfer', 'sign', 'verify', 'firmware', 'nvme', 'ota-build', 'ota-canary',
  'ota-publish', 'app-stage', 'repo-sign', 'app-canary', 'app-publish'];
const firmwareOrder = new Map(['firmware-trust', 'firmware-tpm', 'firmware-persist', 'firmware-link', 'firmware-hil']
  .map((id, index) => [id, index]));
const stateLabels = { active: 'ビルド中', failed: 'ビルド停止', succeeded: 'target-files 検証済み',
  activating: '起動中', waiting: '計測待ち', inactive: 'ビルド停止中', unknown: '状態不明' };
const format = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 1 });
const clock = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', timeStyle: 'medium' });
const eventClock = new Intl.DateTimeFormat('ja-JP',
  { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const eventStates = {
  running: '開始', packaging: '梱包', failed: '失敗', interrupted: '中断', rollback: '差し戻し',
  succeeded: '完了', waiting: '待機中', 'build-verified': '署名前の収録を照合済み',
  'observed-lower-bound': '観測した下限', 'completed-phase': '区間の観測', sampled: '測定',
  blocked: '保留', pending: '未確認', partial: '部分確認', 'source-reviewed': 'ソースを照合済み',
};
let currentHistory = [];
let timeline = [];
let retriesOnly = false;
let renderedFirmware;
const gib = (mib) => format.format(mib / 1024);
function rate(kib) {
  return kib < 0 ? '—' : `${format.format(kib / 1024)} MiB/s`;
}
function bar(id, value) {
  const element = $(id);
  if (value >= 0) element.value = value;
  else element.removeAttribute('value');
}
function resource(id, used, total) {
  $(id).textContent = used < 0 || total <= 0 ? '—' : `${gib(used)} / ${gib(total)} GiB`;
  $(`${id}-detail`).textContent = used < 0 || total <= 0 ? '計測待ち' : `空き ${gib(total - used)} GiB`;
  bar(`${id}-bar`, used >= 0 && total > 0 ? used * 100 / total : -1);
}
function draw(history) {
  const canvas = $('chart');
  const w = Math.round(canvas.clientWidth);
  const h = Math.round(canvas.clientHeight);
  const ratio = window.devicePixelRatio || 1;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const limit = Math.max(1024, ...history.flatMap((sample) => [sample.readKiBps, sample.writeKiBps]));
  const left = 49;
  const end = h - 13;
  ctx.font = '11px system-ui';
  ctx.fillStyle = '#a6baca';
  ctx.strokeStyle = '#294252';
  for (let line = 0; line <= 3; line++) {
    const y = 8 + line * (end - 8) / 3;
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(w, y); ctx.stroke();
    ctx.fillText(`${format.format(limit * (3 - line) / 3072)}`, 2, y + 4);
  }
  ctx.fillText('MiB/s', 2, h);
  for (const [key, color] of [['readKiBps', '#66ddd2'], ['writeKiBps', '#9bb3fc']]) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    let connected = false;
    history.forEach((sample, i) => {
      if (sample[key] < 0) { connected = false; return; }
      const x = left + (w - left) * (60 - history.length + i) / 59;
      const y = end - (end - 8) * sample[key] / limit;
      if (connected) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      connected = true;
    });
    ctx.stroke();
  }
}
function showTimeline() {
  const retryStates = new Set(['failed', 'interrupted', 'rollback']);
  const list = timeline.filter((event) => !retriesOnly || retryStates.has(event.state) || event.retry);
  $('timeline').replaceChildren(...list.map((event) => {
    const row = document.createElement('li');
    row.dataset.state = event.state;
    const time = document.createElement('time');
    time.dateTime = event.recordedAt;
    time.textContent = eventClock.format(new Date(event.recordedAt));
    const title = document.createElement('strong');
    const status = event.retry ? '再実行' : (eventStates[event.state] || event.state);
    title.textContent = `${event.stageLabel} · ${status} · ${event.attempt}`;
    const detail = document.createElement('p');
    detail.textContent = event.detail;
    row.append(time, title, detail);
    return row;
  }));
}
function showHosts(hosts) {
  const labels = { '21mbp': '21mbp', comet: 'Comet', '7735hs': '7735HS' };
  const statusLabels = { observed: '計測中', limited: '接続・部分計測', unavailable: '取得不可', waiting: '計測待ち' };
  $('hosts').replaceChildren(...Object.entries(labels).map(([id, label]) => {
    const pulse = hosts.find((row) => row.pulseId === id);
    const card = document.createElement('article');
    const heading = document.createElement('h3');
    const status = document.createElement('span');
    const readings = document.createElement('dl');
    const note = document.createElement('p');
    heading.textContent = label;
    heading.className = 'label';
    const recent = pulse && Date.now() - Date.parse(pulse.sampledAt) < 20000;
    status.className = 'tag';
    status.textContent = recent ? (statusLabels[pulse.state] || pulse.state) : '計測待ち・最終値';
    const capacity = (used, total) => used >= 0 && total > 0 ? `${gib(used)} / ${gib(total)} GiB` : '—';
    for (const [label, value] of [
      ['CPU', pulse?.cpuBasisPoints >= 0 && pulse.state !== 'waiting' ? `${format.format(pulse.cpuBasisPoints / 100)}%` : '—'],
      ['RAM', capacity(pulse?.ramUsedMiB, pulse?.ramTotalMiB)],
      ['ディスク', capacity(pulse?.diskUsedMiB, pulse?.diskTotalMiB)],
      ['読 / 書', pulse && pulse.readKiBps >= 0 && pulse.writeKiBps >= 0 && pulse.state !== 'waiting'
        ? `${rate(pulse.readKiBps)} / ${rate(pulse.writeKiBps)}` : '—'],
    ]) {
      const term = document.createElement('dt');
      const reading = document.createElement('dd');
      term.textContent = label;
      reading.textContent = value;
      readings.append(term, reading);
    }
    note.className = 'muted';
    note.textContent = pulse?.step || '計測待ち';
    card.append(heading, status, readings, note);
    return card;
  }));
}
function showFirmware(stages, attempts, sources) {
  const requirements = stages.filter((stage) => stage.stageId.startsWith('firmware-'))
    .sort((a, b) => (firmwareOrder.get(a.stageId) ?? Infinity) - (firmwareOrder.get(b.stageId) ?? Infinity));
  const firmwareAttempts = attempts.filter((attempt) => attempt.stageId.startsWith('firmware-'))
    .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
  const release = (firmwareAttempts.find((attempt) => attempt.scope === 'product') ?? firmwareAttempts[0])?.releaseId;
  const latestByStage = new Map();
  for (const attempt of firmwareAttempts) {
    if (attempt.releaseId !== release) continue;
    const latest = latestByStage.get(attempt.stageId);
    if (!latest || (attempt.scope === 'product' && latest.scope !== 'product')
        || (attempt.scope === latest.scope && Date.parse(attempt.recordedAt) > Date.parse(latest.recordedAt))) {
      latestByStage.set(attempt.stageId, attempt);
    }
  }
  const accepted = requirements.filter((stage) => {
    const attempt = latestByStage.get(stage.stageId);
    return attempt?.scope === 'product' && attempt.status === 'succeeded';
  }).length;
  const summary = requirements.length ? `${accepted} / ${requirements.length} 件 受入済み` : '要件データ未登録';
  const snapshot = JSON.stringify([requirements, [...latestByStage], sources]);
  if (snapshot === renderedFirmware) return summary;
  renderedFirmware = snapshot;
  if ($('firmware-summary').textContent !== summary) $('firmware-summary').textContent = summary;
  const candidate = $('firmware-candidate');
  candidate.hidden = !release;
  candidate.textContent = release ? `受入記録の候補 ${release}` : '';
  const progress = $('firmware-progress');
  progress.hidden = requirements.length === 0;
  progress.max = requirements.length || 1;
  progress.value = accepted;
  $('firmware-requirements').replaceChildren(...requirements.map((stage) => {
    const attempt = latestByStage.get(stage.stageId);
    const row = document.createElement('li');
    const header = document.createElement('div');
    header.className = 'spread';
    const heading = document.createElement('h3');
    heading.textContent = stage.label;
    const status = document.createElement('span');
    status.className = 'tag';
    status.textContent = !attempt ? '受入記録なし'
      : attempt.status === 'succeeded' ? (attempt.scope === 'product' ? '受入済み' : '試験環境で確認')
        : (eventStates[attempt.status] || attempt.status);
    header.append(heading, status);
    const criteria = document.createElement('p');
    criteria.textContent = stage.acceptance;
    row.append(header, criteria);
    if (attempt) {
      const evidence = document.createElement('p');
      evidence.className = 'muted';
      evidence.textContent = attempt.outcome;
      row.append(evidence);
      const source = sources[attempt.sourceId];
      if (source?.url?.startsWith('https://')) {
        const link = document.createElement('a');
        link.href = source.url;
        link.textContent = source.label;
        row.append(link);
      }
    }
    return row;
  }));
  return summary;
}
function render({ pulse, reachable, stages, history, unit, host, releaseHistory = [], firmwareSources = {},
  events = [], hosts = [] }) {
  $('unit').textContent = `${host} · ${unit.replace('.service', '')}`;
  $('reach').textContent = reachable ? 'ライブ' : '接続待ち・最終値';
  $('reach').classList.toggle('live', reachable);
  if (pulse.sampledAt && (reachable || history.length)) {
    $('sample-time').dateTime = pulse.sampledAt;
    $('sample-time').textContent = `${clock.format(new Date(pulse.sampledAt))} JST`;
  }
  $('step').textContent = pulse.step || '';
  const measured = pulse.total > 0 && pulse.state === 'active';
  $('progress-text').textContent = measured ? `${format.format(pulse.done * 100 / pulse.total)}%` : (stateLabels[pulse.state] || pulse.state);
  const verified = pulse.state === 'succeeded';
  const verifiedDetail = unit.startsWith('awai-3064-os-only-')
    ? '署名前の OS 本体 target-files を生成。ビルド番号と組み込み Store を照合済み。'
    : '標準アプリ6本と特権インストーラーを target-files から確認。';
  $('ninja').hidden = !measured && !verified;
  $('progress-detail').textContent = measured
    ? `Ninja タスク ${pulse.done.toLocaleString()} / ${pulse.total.toLocaleString()} · 現在のビルド工程`
    : verified ? verifiedDetail
      : 'Ninja の総タスク数を取得できると、現在の工程の進行率を表示します。';
  if (measured || verified) bar('ninja', verified ? 100 : pulse.done * 100 / pulse.total);
  $('cpu').textContent = pulse.cpuBasisPoints >= 0 ? `${format.format(pulse.cpuBasisPoints / 100)}%` : '—';
  bar('cpu-bar', pulse.cpuBasisPoints < 0 ? -1 : pulse.cpuBasisPoints / 100);
  resource('ram', pulse.ramUsedMiB, pulse.ramTotalMiB);
  resource('disk', pulse.diskUsedMiB, pulse.diskTotalMiB);
  $('read').textContent = `読み出し ${rate(pulse.readKiBps)}`;
  $('write').textContent = `書き込み ${rate(pulse.writeKiBps)}`;
  currentHistory = history;
  draw(history);
  showHosts(hosts);
  const firmwareSummary = showFirmware(stages, releaseHistory, firmwareSources);
  const rows = visibleStages.flatMap((id) => stages.filter((stage) => stage.stageId === id));
  const stageLabels = Object.fromEntries(stages.map((stage) => [stage.stageId, stage.label]));
  const liveEvents = events.slice().sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  const historical = releaseHistory.map((entry) => ({
    stageId: entry.stageId, state: entry.status, attempt: entry.releaseId,
    detail: entry.outcome, recordedAt: entry.recordedAt,
  }));
  const displayedStages = rows.map((stage) => {
    const li = document.createElement('li');
    if (stage.stageId === 'firmware') {
      const link = document.createElement('a');
      link.href = '#firmware-gate';
      link.className = 'stage-link';
      link.textContent = stage.label;
      const tag = document.createElement('span');
      tag.className = 'stage-state';
      tag.textContent = firmwareSummary;
      li.append(link, tag);
      return li;
    }
    li.textContent = stage.label;
    const live = liveEvents.find((event) => event.stageId === stage.stageId);
    if (['running', 'packaging'].includes(live?.state)
        || (!live && stage.stageId === 'build' && pulse.state === 'active')) li.className = 'current';
    const prior = historical.filter((event) => event.stageId === stage.stageId)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
    const tag = document.createElement('span');
    tag.className = 'stage-state';
    tag.textContent = live ? `今回 · ${eventStates[live.state] || live.state}`
      : prior ? `初回候補 · ${eventStates[prior.state] || prior.state}` : '実行記録なし';
    li.append(tag);
    return li;
  });
  const stageList = $('stages');
  if (stageList.children.length !== displayedStages.length
      || displayedStages.some((row, index) => !row.isEqualNode(stageList.children[index]))) {
    stageList.replaceChildren(...displayedStages);
  }
  timeline = [...liveEvents, ...historical]
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
    .map((event) => ({ ...event, stageLabel: stageLabels[event.stageId] || event.stageId,
      retry: event.state === 'running' && /-r\d+\.service$/.test(event.attempt) }));
  showTimeline();
}
async function refresh() {
  try {
    const response = await fetch('/api/pulse', { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('snapshot unavailable');
    render(await response.json());
  } catch {
    $('reach').textContent = '接続待ち・最終値';
    $('reach').classList.remove('live');
  } finally {
    setTimeout(refresh, 2500);
  }
}
window.addEventListener('resize', () => draw(currentHistory));
for (const [id, retry] of [['show-all', false], ['show-retries', true]]) {
  $(id).addEventListener('click', () => {
    retriesOnly = retry;
    $('show-all').setAttribute('aria-pressed', String(!retry));
    $('show-retries').setAttribute('aria-pressed', String(retry));
    showTimeline();
  });
}
void refresh();
