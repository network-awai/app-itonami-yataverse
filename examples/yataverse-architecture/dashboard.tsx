import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OsdkProvider, useOsdkObjects } from '@osdk/react';
import {
  YataverseComponent, YataverseFlow, YataverseFlowStep, YataverseMetric, YataverseSource,
} from '@yataverse/architecture-sdk';
import { client, revision } from '../osdk-snapshot-client';
import { basisCid, readback } from '@yataverse/snapshot-data';

const kinds = [
  { id: 'all', label: 'すべて' },
  { id: 'contract', label: '設計上限' },
  { id: 'readback', label: '本番観測' },
  { id: 'experiment', label: '再現実験' },
] as const;
type Kind = typeof kinds[number]['id'];

function displayValue(value: number, unit: string) {
  if (unit === 'bytes') {
    const scale = value >= 1024 * 1024 ? 1024 * 1024 : 1024;
    const magnitude = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 }).format(value / scale);
    return `${magnitude} ${scale === 1024 ? 'KiB' : 'MiB'}`;
  }
  const suffix: Record<string, string> = { blocks: 'ブロック', rows: '行', records: '件' };
  return `${value.toLocaleString('ja-JP')} ${suffix[unit] || unit}`;
}

function Dashboard() {
  const components = useOsdkObjects(YataverseComponent);
  const flows = useOsdkObjects(YataverseFlow);
  const steps = useOsdkObjects(YataverseFlowStep);
  const metrics = useOsdkObjects(YataverseMetric);
  const sources = useOsdkObjects(YataverseSource);
  const [flowId, selectFlow] = useState('write');
  const [stepId, selectStep] = useState<string>();
  const [kind, setKind] = useState<Kind>('all');
  const [componentQuery, setComponentQuery] = useState('');
  const results = [components, flows, steps, metrics, sources];
  if (results.some(result => result.error)) return <main className="message" role="alert">カタログを読み込めませんでした。</main>;
  if (!components.data || !flows.data || !steps.data || !metrics.data || !sources.data) {
    return <main className="message" role="status">カタログを読み込んでいます。</main>;
  }

  const allSources = sources.data;
  const allComponents = components.data;
  const allMetrics = metrics.data;
  const activeFlow = flows.data.find(flow => flow.flowId === flowId);
  const activeSteps = steps.data.filter(step => step.flowId === flowId).sort((a, b) => a.sequence - b.sequence);
  const activeStep = activeSteps.find(step => step.stepId === stepId) ?? activeSteps[0];
  const stepComponent = allComponents.find(component => component.componentId === activeStep?.componentId);
  const input = allMetrics.find(metric => metric.metricId === 'experiment-input')!.value;
  const packed = allMetrics.find(metric => metric.metricId === 'experiment-car')!.value;
  const retainedPercent = packed / input * 100;
  const reduction = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 1 }).format(100 - retainedPercent);
  const visibleMetrics = allMetrics.filter(metric => kind === 'all' || metric.kind === kind);
  const query = componentQuery.trim().toLocaleLowerCase('ja-JP');
  const visibleComponents = allComponents.filter(component =>
    `${component.label} ${component.summary} ${component.layer}`.toLocaleLowerCase('ja-JP').includes(query));

  function SourceLink({ id, children }: { id: string; children?: React.ReactNode }) {
    const record = allSources.find(source => source.sourceId === id);
    return record ? <a href={record.url}>{children ?? record.label}</a> : null;
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#overview"><span className="mark" aria-hidden="true">Y</span>Yataverse</a>
        <nav aria-label="セクション">
          <a href="#flow">データ経路</a>
          <a href="#components">構成要素</a>
          <a href="#efficiency">効率と上限</a>
          <a href="#sources">出典</a>
        </nav>
        <div className="sidebar-foot"><span>参照リビジョン</span><code>{revision.slice(0, 7)}</code></div>
      </aside>

      <main id="overview">
        <header className="hero">
          <div>
            <h1>Yataverse の<br />設計と保存</h1>
            <p className="hero-intro">データ経路、読み戻し、効率指標を確認できる設計カタログ。</p>
            <p className="basis">{readback ? '読戻した CAR の CID' : 'ローカル CAR の CID'} <code>{basisCid}</code></p>
          </div>
          <dl className="hero-counters">
            <div><dt>構成要素</dt><dd>{allComponents.length}</dd></div>
            <div><dt>データ経路</dt><dd>{flows.data.length}</dd></div>
            <div><dt>指標</dt><dd>{allMetrics.length}</dd></div>
          </dl>
        </header>

        <section id="flow" className="section">
          <header className="section-head"><h2>データ経路</h2><span className="small">段階を選んで処理と出典を確認</span></header>
          <div className="segmented" role="group" aria-label="データ経路">
            {flows.data.map(flow => <button key={flow.flowId} aria-pressed={flowId === flow.flowId}
              onClick={() => { selectFlow(flow.flowId); selectStep(undefined); }}>{flow.label}</button>)}
          </div>
          <div className="flow-panel">
            <code className="route">{activeFlow?.route}</code>
            <p>{activeFlow?.summary}</p>
            <ol className="flow-steps">
              {activeSteps.map(step => <li key={step.stepId}><button aria-pressed={activeStep?.stepId === step.stepId}
                onClick={() => selectStep(step.stepId)}><span>{step.sequence}</span>{step.label}</button></li>)}
            </ol>
            {activeStep && <div className="step-detail" aria-live="polite">
              <div><span className="small">{stepComponent?.label}</span><h3>{activeStep.label}</h3><p>{activeStep.summary}</p></div>
              {stepComponent && <SourceLink id={stepComponent.sourceId}>実装・仕様を開く ↗</SourceLink>}
            </div>}
          </div>
        </section>

        <section id="components" className="section">
          <header className="section-head">
            <h2>構成要素</h2>
            <label className="search">構成要素を検索 <input type="search" value={componentQuery}
              placeholder="例 B2、検証、SQL" onChange={event => setComponentQuery(event.target.value)} /></label>
          </header>
          <div className="component-grid">
            {visibleComponents.map(component => <article key={component.componentId} className="component">
              <span className="small">{component.layer}</span>
              <h3>{component.label}</h3><p>{component.summary}</p><SourceLink id={component.sourceId}>出典 ↗</SourceLink>
            </article>)}
          </div>
          {visibleComponents.length === 0 && <p role="status">検索条件に一致する構成要素はありません。</p>}
        </section>

        <section id="efficiency" className="section">
          <header className="section-head"><h2>効率と上限</h2></header>
          <article id="experiment" className="experiment-card">
            <div>
              <span className="small">再現実験 / UnixFS</span>
              <h3>同じ内容のファイルをまとめる</h3>
              <p>256 KiB のファイル3件のうち、2件が同一内容。ディレクトリとヘッダー込みの CAR サイズを比較。</p>
              <strong>{reduction}% <span>小さい CAR</span></strong>
            </div>
            <div className="bars">
              <div><span>入力ファイル合計</span><b>{displayValue(input, 'bytes')}</b></div>
              <div className="bar-track" aria-hidden="true"><i /></div>
              <div><span>生成 CAR</span><b>{displayValue(packed, 'bytes')}</b></div>
              <div className="bar-track saved" aria-hidden="true"><i style={{ width: `${retainedPercent}%` }} /></div>
            </div>
          </article>
          <div className="segmented metric-filter" role="group" aria-label="指標の根拠">
            {kinds.map(item => <button key={item.id} aria-pressed={kind === item.id}
              onClick={() => setKind(item.id)}>{item.label}</button>)}
          </div>
          <div className="table-region" tabIndex={0} role="region" aria-labelledby="metric-caption">
            <table>
              <caption id="metric-caption">保存と照会の指標</caption>
              <thead><tr><th scope="col">指標</th><th scope="col">値</th><th scope="col">根拠</th><th scope="col">対象と条件</th></tr></thead>
              <tbody>{visibleMetrics.map(metric => <tr key={metric.metricId}>
                <th scope="row">{metric.label}</th>
                <td className="numeric">{displayValue(metric.value, metric.unit)}</td>
                <td><span className={`tag ${metric.kind}`}>{kinds.find(item => item.id === metric.kind)?.label}</span></td>
                <td>{metric.scope} <SourceLink id={metric.sourceId}>出典 ↗</SourceLink></td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className="small unknown">サービス全体の重複排除率、p95 読み取り遅延、保存単価は未測定です。</p>
        </section>

        <section id="sources" className="section">
          <header className="section-head"><h2>出典</h2><span className="small">ソース、観測、実験</span></header>
          <ul className="source-list">{allSources.map(source => <li key={source.sourceId}>
            <SourceLink id={source.sourceId} /><code>{source.revision}</code>
          </li>)}</ul>
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<OsdkProvider client={client} enableDevTools={false}><Dashboard /></OsdkProvider>);
