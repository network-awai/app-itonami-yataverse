import { createRoot } from 'react-dom/client';
import { OsdkProvider, useOsdkObjects } from '@osdk/react';
import { AndroidShipmentCheckpoint, AndroidSource } from '@yataverse/android-shipment-sdk';
import { client, revision } from '../osdk-snapshot-client';

function ShipmentDashboard() {
  const checkpoints = useOsdkObjects(AndroidShipmentCheckpoint);
  const sources = useOsdkObjects(AndroidSource);
  const loading = checkpoints.isLoading || sources.isLoading;
  const failure = checkpoints.error || sources.error;
  const rows = checkpoints.data ?? [];
  const sourceById = new Map(sources.data?.map(source => [source.sourceId, source] as const));

  return (
    <main>
      <header className="hero">
        <div>
          <h1>7735HS の出荷状況</h1>
          <p className="hero-intro">記録日 <time dateTime={revision}>{revision}</time></p>
        </div>
      </header>
      <div aria-busy={loading}>
        {failure && <p role="alert">出荷記録の読み込みに失敗しました。</p>}
        {loading && <p>出荷記録を読み込んでいます。</p>}
        {!failure && !loading && rows.length === 0 && <p>出荷記録はありません。</p>}
        {!failure && !loading && [
          { id: 'os', title: 'OS と配布基盤', columns: ['対象', '成果物', '公開', '実機受入', '出典'] },
          { id: 'app', title: '標準アプリ', columns: ['対象', '成果物', '公開', '実機受入', '出典'] },
          { id: 'ota', title: 'OTA の安全対策', columns: ['検査', '結果', '残作業', '実機での確認', '出典'] },
        ].map(group => (
          <section className="section" key={group.id} aria-labelledby={group.id}>
            <header className="section-head"><h2 id={group.id}>{group.title}</h2></header>
            <div className="table-region" tabIndex={0} role="region" aria-labelledby={group.id}>
              <table aria-labelledby={group.id}>
                <thead>
                  <tr>{group.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.filter(row => row.group === group.id).map(row => {
                    const source = sourceById.get(row.sourceId);
                    return (
                      <tr key={row.$primaryKey}>
                        <th scope="row">{row.label}<br /><code>{row.subject}</code></th>
                        <td>{row.artifact}</td><td>{row.publication}</td><td>{row.device}</td>
                        <td>{source ? <a href={source.url}>{source.label}</a> : '出典未取得'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

createRoot(document.getElementById('app')!).render(
  <OsdkProvider client={client}><ShipmentDashboard /></OsdkProvider>,
);
