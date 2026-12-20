import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { OsdkProvider, useOsdkObjects } from '@osdk/react';
import { AndroidDesktopAcceptanceTarget, AndroidDesktopSurface, AndroidLauncherRegistration, AndroidDesktopReferenceMapping, AndroidPreviewSetupStep, AndroidNativeDesignBinding, AndroidPreviewNavigationPolicy, AndroidThemeChoice } from '@awai/desktop-sdk';
import { client } from '../../osdk-snapshot-client';
import { NativeSetup, ThemeOptions } from './native-setup';
import { InitialAppUx } from './initial-app-ux';

const brandAsset = document.querySelector<HTMLTemplateElement>('#brand-asset')?.content.querySelector('img')?.src;

const conversations = [
  { id: 'home', bot: 'Manimani', title: 'Home Chat', status: '待機中', subject: 'デスクトップの受け入れ確認', body: '画面の重なり、作業への復帰、接続先の識別を確認します。', notes: ['左から Bots と会話を選択', '別画面から同じ作業に戻る', 'フッターから接続状態を確認'] },
  { id: 'qa', bot: 'Manimani', title: 'Launcher QA', status: '要対応', subject: '全幅画面の重なり', body: '設定画面を開いたときに、左端の文字や戻る操作を隠さないことを確認します。', notes: ['1280×720 と 1920×1080', '重なりの許容値は 0 px', '修正版の Android 向け検証は未実施'] },
  { id: 'review', bot: 'Awai QA', title: '接続管理の確認', status: '未読', subject: 'アカウント・ホストの識別', body: '同名のホストや同じプロバイダーの接続を選んだとき、選択対象を間違えないことを確認します。', notes: ['同一プロバイダーに2接続', '同番号のポートを別ホストで確認', '未取得の状態を件数0と区別'] },
] as const;
const accounts = [
  { id: 'private', name: '開発アカウント', provider: 'サンプルプロバイダー', state: '接続済み' },
  { id: 'qa', name: '検証アカウント', provider: 'サンプルプロバイダー', state: '接続済み' },
  { id: 'archive', name: '旧検証アカウント', provider: 'サンプルプロバイダー', state: '期限切れ' },
];
const hosts = [
  { id: 'local', name: 'ローカル', type: 'この端末', state: '接続済み' },
  { id: 'lab', name: '検証ホスト', type: 'リモート', state: '接続済み' },
  { id: 'standby', name: '待機ホスト', type: 'リモート', state: '未取得' },
];
const ports = [
  { id: 'preview', host: 'local', number: 4173, purpose: 'プレビュー', scope: 'ワークスペース' },
  { id: 'lab-preview', host: 'lab', number: 4173, purpose: 'QA プレビュー', scope: 'ワークスペース' },
  { id: 'metrics', host: 'lab', number: 9090, purpose: 'メトリクス', scope: 'その他' },
];
type Route = 'bots' | 'accounts' | 'ports' | 'hosts' | 'comparison' | 'initial-app-ux' | 'apps' | 'settings' | 'lock';
const routeNames: Record<Route, string> = { bots: 'Bots', accounts: 'アカウント', ports: 'Ports', hosts: 'Hosts', comparison: '参照比較', 'initial-app-ux': '初期アプリ評価', apps: 'すべてのアプリ', settings: '設定', lock: '画面ロック' };

function Desktop() {
  const surfaces = useOsdkObjects(AndroidDesktopSurface);
  const entries = useOsdkObjects(AndroidLauncherRegistration);
  const targets = useOsdkObjects(AndroidDesktopAcceptanceTarget);
  const mappings = useOsdkObjects(AndroidDesktopReferenceMapping);
  const navigationPolicies = useOsdkObjects(AndroidPreviewNavigationPolicy);
  const setupSteps = useOsdkObjects(AndroidPreviewSetupStep);
  const nativeBindings = useOsdkObjects(AndroidNativeDesignBinding);
  const themeChoices = useOsdkObjects(AndroidThemeChoice);
  const [setup, showSetup] = useState(() => location.hash === '#setup' || new URLSearchParams(location.search).has('setup'));
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'system');
  const [route, selectRoute] = useState<Route>('bots');
  const [threadId, selectThread] = useState<string>('home');
  const [search, setSearch] = useState('');
  const [area, selectArea] = useState('all');
  const [mappingId, selectMapping] = useState('navigation');
  const [details, showDetails] = useState(true);
  const [detailTab, selectDetailTab] = useState<'work' | 'design'>('work');
  const [pinnedThreadId, pinThread] = useState<string>();
  const [accountId, selectAccount] = useState('private');
  const [hostId, selectHost] = useState('local');
  const [portId, selectPort] = useState('preview');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string[]>>({});
  const dialog = useRef<HTMLDialogElement>(null);
  const conversation = conversations.find(item => item.id === threadId)!;
  const detailConversation = conversations.find(item => item.id === pinnedThreadId) ?? conversation;
  const account = accounts.find(item => item.id === accountId)!;
  const host = hosts.find(item => item.id === hostId)!;
  const activeSurface = surfaces.data?.find(item => item.surfaceId === route);
  const shownPorts = ports.filter(item => item.host === hostId);
  const port = shownPorts.find(item => item.id === portId) ?? shownPorts[0];
  const currentTargets = targets.data?.filter(item => item.surfaceId === route) ?? [];
  const visibleConversations = conversations.filter(item => `${item.bot} ${item.title}`.toLowerCase().includes(search.trim().toLowerCase()));

  function selectTheme(id: string, persist = true) {
    const choice = themeChoices.data?.find(item => item.themeId === id);
    if (!choice) return;
    setTheme(id);
    const root = document.documentElement;
    if (id === 'system') delete root.dataset.theme;
    else root.dataset.theme = id;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', choice.colorScheme);
    if (!persist) return;
    try {
      if (id === 'system') localStorage.removeItem('awai-preview-theme');
      else localStorage.setItem('awai-preview-theme', id);
    } catch { /* The selection still applies when storage is unavailable. */ }
  }

  const previousRoute = useRef(route);
  useEffect(() => {
    if (route === 'lock') document.getElementById('fullscreen-title')?.focus();
    if (previousRoute.current === 'lock' && route === 'settings') document.getElementById('screen-lock-entry')?.focus();
    previousRoute.current = route;
  }, [route]);

  useEffect(() => {
    if (!themeChoices.data) return;
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === 'awai-preview-theme') selectTheme(event.newValue ?? 'system', false);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [themeChoices.data]);

  function saveNote(event: FormEvent) {
    event.preventDefault();
    const note = drafts[threadId]?.trim();
    if (!note) return;
    setNotes(current => ({ ...current, [threadId]: [...(current[threadId] ?? []), note] }));
    setDrafts(current => ({ ...current, [threadId]: '' }));
  }

  if (surfaces.error || entries.error || targets.error || mappings.error || setupSteps.error || nativeBindings.error || themeChoices.error || navigationPolicies.error) return <main role="alert">OSDK の設計を読み込めませんでした。</main>;
  if (!surfaces.data || !entries.data || !targets.data || !mappings.data || !setupSteps.data || !nativeBindings.data || !themeChoices.data || !navigationPolicies.data) return <main role="status">OSDK の設計を読み込んでいます。</main>;

  const pcNavigation = navigationPolicies.data.find(policy => policy.navigationPolicyId === 'pc-three-button');
  if (!pcNavigation) return <main role="alert">PC のナビゲーション定義を読み込めませんでした。</main>;
  if (setup) return <NativeSetup navigationPolicy={pcNavigation} steps={setupSteps.data} bindings={nativeBindings.data} brandAsset={brandAsset}
    themes={themeChoices.data} theme={theme} selectTheme={selectTheme}
    onExit={() => showSetup(false)} onFinish={() => { selectRoute('bots'); showSetup(false); }} />;

  const mappingAreas = [...new Set(mappings.data.map(item => item.area))];
  const visibleMappings = mappings.data.filter(item => area === 'all' || item.area === area);
  const activeMapping = visibleMappings.find(item => item.mappingId === mappingId) ?? visibleMappings[0];
  const ownerLabels = { 'awai-launcher': 'Awai Launcher', 'awai-os': 'Awai OS', itonami: 'Itonami', manimani: 'Manimani' };
  const maturityLabels = { 'preview-verified': 'ビュー確認済み', 'preview-partial': '一部確認', 'design-only': '設計段階', 'platform-owned': 'OS 所管' };
  const hasRoute = (id: Route) => entries.data.some(entry => entry.route === id);
  const go = (id: Route) => { if (hasRoute(id)) selectRoute(id); };

  const fullscreen = route === 'lock';
  const showWorkDetail = details && (route === 'bots' || hasRoute(route) || route === 'comparison');
  return <div className="desktop">
    <header className="toolbar">
      <div className="brand"><img className="mark" alt="" src={brandAsset} />Awai Desktop</div>
      <div className="toolbar-context"><span>{routeNames[route]}</span>{route === 'bots' && <><span aria-hidden="true">/</span><span>{conversation.title}</span></>}</div>
      <button className="icon-label" aria-current={route === 'comparison' ? 'page' : undefined} onClick={() => selectRoute('comparison')}>参照比較</button>
      {route !== 'apps' && route !== 'settings' && route !== 'initial-app-ux' && !fullscreen && <button className="icon-label" aria-expanded={details} aria-controls="details" onClick={() => showDetails(!details)}>{details ? '詳細を閉じる' : '詳細を表示'}</button>}
    </header>

    <div className={fullscreen ? 'workspace fullscreen' : showWorkDetail ? 'workspace with-detail' : 'workspace'}>
      {!fullscreen && <aside className="sidebar" aria-label="ワークスペース">
        <nav className="native-entry" aria-label="左タスクバー">
          <h2>Awai Launcher</h2>
          <button aria-current={route === 'apps' ? 'page' : undefined} onClick={() => selectRoute('apps')}>すべてのアプリ</button>
          <button aria-current={route === 'settings' ? 'page' : undefined} onClick={() => selectRoute('settings')}>設定</button>
          <button aria-current={route === 'initial-app-ux' ? 'page' : undefined} onClick={() => selectRoute('initial-app-ux')}>初期アプリ評価</button>
        </nav>
        <button className="nav-button" aria-current={route === 'bots' ? 'page' : undefined} onClick={() => go('bots')}>Bots</button>
        <label className="search"><span>会話を検索</span><input type="search" placeholder="Bot または会話名" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <nav className="bot-list" aria-label="会話">
          {visibleConversations.map(item => <button key={item.id} className="thread" aria-current={route === 'bots' && item.id === threadId ? 'page' : undefined}
            onClick={() => { selectThread(item.id); go('bots'); }}>
            <span className={item.bot === 'Manimani' ? 'avatar bot-seal' : 'avatar'} aria-hidden="true">{item.bot === 'Manimani' ? '間' : item.bot[0]}</span><span className="thread-body"><strong>{item.title}</strong><small>{item.bot}</small></span><small className={`state state-${item.id}`}>{item.status}</small>
          </button>)}
          {!visibleConversations.length && <p className="empty">一致する会話はありません。</p>}
        </nav>
      </aside>}

      <main className="main-content">
        {route === 'apps' && <>
          <div className="content-head"><h1>すべてのアプリ</h1></div>
          <div className="rows" aria-label="プレビューアプリ一覧">
            <button className="row" onClick={() => go('bots')}>Manimani</button>
            <button className="row" onClick={() => selectRoute('settings')}>設定</button>
          </div>
        </>}
        {route === 'settings' && <>
          <div className="content-head"><h1>設定</h1></div>
          <section className="detail-card"><ThemeOptions choices={themeChoices.data} value={theme} onChange={selectTheme} /></section>
          <div className="rows">
            <button className="row" id="screen-lock-entry" onClick={() => selectRoute('lock')}>画面ロック <span aria-hidden="true">→</span></button>
            <button className="row" onClick={() => showSetup(true)}>初期設定を試す <span aria-hidden="true">→</span></button>
          </div>
        </>}
        {fullscreen && <>
          <div className="content-head"><h1 id="fullscreen-title" tabIndex={-1}>画面ロック</h1>
            <button className="secondary" onClick={() => selectRoute('settings')}>設定に戻る</button>
          </div>
          <div className="detail-card"><p>ここでは Android の全幅画面を確認できます。</p><p className="description">画面ロックの設定値は変更しません。</p></div>
        </>}
        {route === 'bots' && <>
          <div className="content-head"><div><p className="eyebrow">{conversation.bot}</p><h1>{conversation.title}</h1></div><span className={`state state-${threadId}`}>{conversation.status}</span></div>
          <section className="conversation" aria-label="会話内容">
            <div className="message"><h2>{conversation.subject}</h2><p>{conversation.body}</p></div>
            {(notes[threadId] ?? []).map((note, index) => <div key={index} className="message personal"><p>{note}</p></div>)}
          </section>
          <form className="composer" onSubmit={saveNote}>
            <label htmlFor="draft">作業メモ</label>
            <textarea id="draft" placeholder="この会話にメモを書く…" value={drafts[threadId] ?? ''}
              onChange={event => setDrafts({ ...drafts, [threadId]: event.target.value })} />
            <div className="composer-actions"><button className="primary" disabled={!drafts[threadId]?.trim()}>メモを追加</button></div>
          </form>
        </>}

        {route === 'accounts' && <>
          <div className="content-head"><div><p className="eyebrow">接続管理</p><h1>アカウント</h1></div></div>
          <div className="rows" aria-label="アカウント一覧">
            {accounts.map(item => <div className="row" key={item.id}>
              <div><strong>{item.name}</strong><p>{item.provider} · {item.state}</p></div>
              <button className="secondary" disabled={item.state !== '接続済み' || item.id === accountId} onClick={() => selectAccount(item.id)}>
                {item.id === accountId ? '選択中' : item.state === '期限切れ' ? '再認証が必要' : '選択'}
              </button>
            </div>)}
          </div>
        </>}

        {route === 'ports' && <>
          <div className="content-head"><div><p className="eyebrow">接続管理</p><h1>Ports</h1></div>
            <label className="host-select">対象ホスト<select value={hostId} onChange={event => selectHost(event.target.value)}>{hosts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          </div>
          {host.state === '未取得' ? <p className="empty">このホストのポートは未取得です。</p> :
            <div className="rows" aria-label="ポート一覧">{shownPorts.map(item => <button className="row selectable" key={item.id} aria-pressed={port?.id === item.id} onClick={() => selectPort(item.id)}>
              <span><strong><code>{item.number}/TCP</code></strong><span className="description">{item.purpose}</span></span><span className="state">{item.scope}</span>
            </button>)}</div>}
        </>}

        {route === 'initial-app-ux' && <InitialAppUx />}
        {route === 'comparison' && <>
          <div className="content-head"><div><p className="eyebrow">OSDK</p><h1>参照比較</h1></div>
            <label className="host-select">領域<select value={area} onChange={event => selectArea(event.target.value)}>
              <option value="all">すべて</option>{mappingAreas.map(item => <option key={item}>{item}</option>)}
            </select></label>
          </div>
          <p className="eyebrow">{visibleMappings.length}件 · Codex / ChatGPT・Orca・Awai Android OS</p>
          <div className="rows" aria-label="比較一覧">{visibleMappings.map(item => <button key={item.mappingId} className="row selectable"
            aria-pressed={activeMapping?.mappingId === item.mappingId} onClick={() => { selectMapping(item.mappingId); showDetails(true); }}>
              <span><strong>{item.name}</strong><span className="description">{item.area} · {ownerLabels[item.ownerId]}</span></span>
              <span className="state">{maturityLabels[item.maturity]}</span>
            </button>)}</div>
        </>}
        {route === 'hosts' && <>
          <div className="content-head"><div><p className="eyebrow">接続管理</p><h1>Hosts</h1></div></div>
          <div className="rows" aria-label="ホスト一覧">{hosts.map(item => <button className="row selectable" key={item.id} aria-pressed={hostId === item.id} onClick={() => selectHost(item.id)}>
            <span><strong>{item.name}</strong><span className="description">{item.type}</span></span><span className="state">{item.state}</span>
          </button>)}</div>
        </>}
      </main>

      {showWorkDetail && route === 'comparison' && activeMapping && <aside className="detail comparison-detail" id="details" aria-label="比較の詳細">
        <h2>{activeMapping.name}</h2>
        <dl>
          <dt>Codex / ChatGPT</dt><dd>{activeMapping.codexEvidence}</dd>
          <dt>Orca</dt><dd>{activeMapping.orcaEvidence}</dd>
          <dt>Awai の差分</dt><dd>{activeMapping.awaiGap}</dd>
          <dt>Android への実装方針</dt><dd>{activeMapping.androidContract}</dd>
          <dt>合格条件</dt><dd>{activeMapping.acceptance}</dd>
        </dl>
        <p><a href={activeMapping.codexSource} target="_blank" rel="noreferrer">OpenAI の資料</a><a href={activeMapping.orcaSource} target="_blank" rel="noreferrer">Orca の資料</a></p>
      </aside>}
      {showWorkDetail && route !== 'comparison' && <aside className="detail" id="details" aria-label="作業詳細">
        <div className="detail-tabs" role="group" aria-label="右ペインの表示">
          <button className="secondary" aria-pressed={detailTab === 'work'} onClick={() => selectDetailTab('work')}>詳細</button>
          <button className="secondary" aria-pressed={detailTab === 'design'} onClick={() => selectDetailTab('design')}>設計と基準</button>
        </div>
        {detailTab === 'work' && <div className="detail-card">
        <p className="eyebrow">{route === 'bots' ? pinnedThreadId ? '固定中の作業' : '現在の作業' : '選択中の接続'}</p>
        <h2>{route === 'bots' ? detailConversation.subject : route === 'accounts' ? account.name : route === 'ports' && port ? `${port.number}/TCP` : host.name}</h2>
        {route === 'bots' ? <ul className="steps">{detailConversation.notes.map(note => <li key={note}>{note}</li>)}</ul> :
          <dl className="detail-list">{(route === 'accounts' ? [['プロバイダー', account.provider], ['状態', account.state]] :
            route === 'ports' && port ? [['ホスト', host.name], ['区分', port.scope], ['観測', 'プレビュー用データ']] :
              [['種類', host.type], ['状態', host.state]]).map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>}
        {route === 'bots' && <button className="secondary" aria-pressed={Boolean(pinnedThreadId)}
          onClick={() => pinThread(pinnedThreadId ? undefined : threadId)}>{pinnedThreadId ? '固定を解除' : 'この作業を固定'}</button>}
        </div>}
        {detailTab === 'design' && <div className="detail-card design"><h3>OSDK 設計</h3><p>{activeSurface?.contract}</p><button className="secondary" onClick={() => dialog.current?.showModal()}>合格基準を見る</button></div>}
      </aside>}
    </div>

    <footer className="statusbar">
      <button aria-current={route === 'accounts' ? 'page' : undefined} onClick={() => go('accounts')}>アカウント <strong>{account.name}</strong></button>
      <span className="preview">プレビュー · サンプル接続</span>
      <div className="footer-right"><button aria-current={route === 'ports' ? 'page' : undefined} onClick={() => go('ports')}>Ports <strong>{host.state === '未取得' ? '未取得' : shownPorts.length}</strong></button><button aria-current={route === 'hosts' ? 'page' : undefined} onClick={() => go('hosts')}>Hosts <strong>{host.name}</strong></button></div>
    </footer>

    <dialog ref={dialog} aria-labelledby="criteria-title">
      <form method="dialog" className="dialog-head"><h2 id="criteria-title">{routeNames[route]} の合格基準</h2><button className="secondary" autoFocus>閉じる</button></form>
      <ul className="criteria">{currentTargets.map(target => <li key={target.targetId}><div><strong>{target.name}</strong><span>{target.operator === 'lte' ? '≤ ' : target.operator === 'gte' ? '≥ ' : ''}{target.targetValue} {target.unit}</span></div><p>{target.protocol}</p><small>Android 実測なし</small></li>)}</ul>
    </dialog>
  </div>;
}

createRoot(document.getElementById('app')!).render(<OsdkProvider client={client}><Desktop /></OsdkProvider>);
