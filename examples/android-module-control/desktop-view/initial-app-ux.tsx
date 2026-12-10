import { useState } from 'react';
import { useOsdkObjects } from '@osdk/react';
import { AndroidInitialAppUxMetric, AndroidInitialAppUxObservation, AndroidInitialAppUxSurface } from '@awai/desktop-sdk';

export function InitialAppUx() {
  const surfaces = useOsdkObjects(AndroidInitialAppUxSurface);
  const metrics = useOsdkObjects(AndroidInitialAppUxMetric);
  const observations = useOsdkObjects(AndroidInitialAppUxObservation);
  const [surfaceId, setSurfaceId] = useState('itonami');
  if (surfaces.error || metrics.error || observations.error) {
    return <p role="alert">アプリの評価を読み込めませんでした。</p>;
  }
  if (!surfaces.data || !metrics.data || !observations.data) return <p role="status">評価を読み込み中です。</p>;
  const surface = surfaces.data.find(item => item.surfaceId === surfaceId);
  if (!surface) return <p role="alert">選んだアプリの画面定義がありません。</p>;
  const history = observations.data.filter(item => item.surfaceId === surfaceId);
  const findings = metrics.data.flatMap(metric => {
    const entries = history.filter(item => item.metricId === metric.metricId);
    const latest = entries.find(item => item.stage === 'retest') ?? entries[0];
    return latest ? [latest] : [];
  });
  const passed = findings.filter(item => item.status === 'pass').length;

  return <section className="qa-app">
    <div className="content-head">
      <h1>初期アプリの品質</h1>
      <label className="host-select">アプリ
        <select value={surfaceId} onChange={event => setSurfaceId(event.target.value)}>
          {surfaces.data.map(item => <option key={item.surfaceId} value={item.surfaceId}>{item.name}</option>)}
        </select>
      </label>
    </div>
    <section className="qa-design" aria-labelledby="qa-design-title">
      <h2 id="qa-design-title">{surface.name} の画面設計</h2>
      <p>{surface.primaryTask}</p>
      <p>{surface.composition}</p>
      <p className="eyebrow">{surface.distribution}</p>
    </section>
    <p aria-live="polite">{findings.length}/{metrics.data.length} 指標を測定 · {passed} 合格 · {findings.length - passed} 不合格</p>
    <div className="qa-table" role="region" aria-labelledby="qa-table-caption" tabIndex={0}>
      <table>
        <caption id="qa-table-caption">Awai の受入指標</caption>
        <thead><tr><th scope="col">指標</th><th scope="col">基準</th><th scope="col">測定</th><th scope="col">判定と根拠</th></tr></thead>
        <tbody>
          {metrics.data.map(metric => {
            const observation = findings.find(item => item.metricId === metric.metricId);
            const baseline = observation?.stage === 'retest'
              ? history.find(item => item.metricId === metric.metricId && item.stage === 'baseline')
              : undefined;
            return <tr key={metric.metricId}>
              <th scope="row">{metric.name}</th>
              <td>{metric.threshold}{metric.unit}{metric.direction === 'at-least' ? '以上' : '以下'}</td>
              <td>{baseline && <>{baseline.value}{metric.unit} → </>}{observation ? `${observation.value}${metric.unit}` : '未測定'}</td>
              <td>{observation ? <>
                <strong>{observation.status === 'pass' ? '合格' : '不合格'}</strong>
                <p>{observation.finding}</p><small>{observation.screenshot} · {observation.environment}</small>
                {baseline && <small><br />初回の画像 {baseline.screenshot}</small>}
              </> : metric.protocol}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </section>;
}
