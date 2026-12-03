const $ = (id) => document.getElementById(id);
const visibleStages = ['build', 'sign', 'verify', 'nvme', 'ota-build', 'ota-canary', 'ota-publish', 'app-stage', 'app-publish'];
const stateLabels = { active: 'ビルド中', failed: 'ビルド停止', succeeded: 'target-files 検証済み',
  activating: '起動中', waiting: '計測待ち', inactive: 'ビルド停止中', unknown: '状態不明' };
const format = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 1 });
const clock = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', timeStyle: 'medium' });
let currentHistory = [];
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
function render({ pulse, reachable, stages, history, unit, host }) {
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
  $('ninja').hidden = !measured && !verified;
  $('progress-detail').textContent = measured
    ? `Ninja タスク ${pulse.done.toLocaleString()} / ${pulse.total.toLocaleString()} · 現在のビルド工程`
    : verified ? '標準アプリ6本と特権インストーラーを target-files から確認。'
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
  const rows = visibleStages.flatMap((id) => stages.filter((stage) => stage.stageId === id));
  $('stages').replaceChildren(...rows.map((stage) => {
    const li = document.createElement('li');
    li.textContent = stage.label;
    if (stage.stageId === 'build' && pulse.state === 'active') li.className = 'current';
    return li;
  }));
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
void refresh();
