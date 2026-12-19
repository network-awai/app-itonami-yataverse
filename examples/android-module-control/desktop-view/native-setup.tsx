import { useEffect, useRef, useState } from 'react';

export type ThemeChoice = { themeId: string; name: string; description: string; colorScheme: string; position: number };
type Step = { stepId: string; name: string; description: string; action: string; position: number;
  previousId: string; nextId: string; condition: string; nativeGap: string };
type NavigationPolicy = { name: string; controls: string };
const languages = { '日本語': ['日本'], 'English (United States)': ['United States', 'United Kingdom', 'Canada', 'Australia'] } as const;
type Language = keyof typeof languages;
const fixtures = {
  bluetooth_setup: ['検索結果なし', 'キーボードをペア設定'],
  sim_missing: ['SIM 未検出', 'SIM を検出'],
  restore: ['バックアップを復元', '提供元から戻る'],
  device_specific: ['端末設定を開く', '端末設定から戻る'],
  biometric_settings: ['生体認証を登録', '登録を取り消す'],
} as const;

type Binding = { bindingId: string; canonicalName: string };

export function ThemeOptions({ choices, value, onChange }: {
  choices: readonly ThemeChoice[]; value: string; onChange: (id: string) => void;
}) {
  return <fieldset className="preview-choices">
    <legend>配色</legend>
    {[...choices].sort((a, b) => a.position - b.position).map(choice =>
      <label key={choice.themeId} className="choice-row">
        <input type="radio" name="appearance" checked={value === choice.themeId} onChange={() => onChange(choice.themeId)} />
        <span><strong>{choice.name}</strong><small>{choice.description}</small></span>
      </label>)}
  </fieldset>;
}

export function NativeSetup({ steps, bindings, brandAsset, themes, theme, selectTheme, navigationPolicy, onFinish, onExit }: {
  steps: readonly Step[]; bindings: readonly Binding[]; brandAsset?: string;
  themes: readonly ThemeChoice[]; theme: string; selectTheme: (id: string) => void;
  navigationPolicy: NavigationPolicy; onFinish: () => void; onExit: () => void;
}) {
  const [stepId, setStepId] = useState('welcome');
  const [language, setLanguage] = useState<Language>('日本語');
  const [region, setRegion] = useState('日本');
  const [allHardware, setAllHardware] = useState(false);
  const [network, setNetwork] = useState('');
  const [clock, setClock] = useState({ date: '', time: '', zone: 'Asia/Tokyo', use24Hour: true });
  const [recovery, setRecovery] = useState(false);
  const [lock, setLock] = useState('');
  const [wifiLocation, setWifiLocation] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, string>>({});
  const skipLock = useRef<HTMLDialogElement>(null);
  const [location, setLocation] = useState(false);
  const [metrics, setMetrics] = useState(false);
  const [textSize, setTextSize] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const activeSteps = [...steps].sort((a, b) => a.position - b.position).filter(item => allHardware || !item.condition);
  const index = activeSteps.findIndex(row => row.stepId === stepId);
  const step = activeSteps[index];
  const previous = activeSteps[index - 1];
  const next = activeSteps[index + 1];
  const fixture = fixtures[stepId as keyof typeof fixtures];
  function markOutcome(result: string) {
    setOutcomes(current => ({ ...current, [stepId]: result }));
  }
  function advance() {
    if (next) setStepId(next.stepId);
    else onFinish();
  }
  const nativeName = bindings.find(row => row.bindingId === `setupwizard-${stepId}`)?.canonicalName.split('.').at(-1);
  useEffect(() => { heading.current?.focus(); }, [stepId]);
  if (!step) return <main role="alert">セットアップの定義を読み込めませんでした。</main>;

  return <main className="setup-screen" data-readable={textSize || undefined}>
    <header className="setup-header">
      <span className="brand"><img className="mark" alt="" src={brandAsset} />Awai OS Meiji</span>
      <label className="host-select">端末見本
        <select value={allHardware ? 'all' : 'pc'} onChange={event => {
          const all = event.target.value === 'all';
          setAllHardware(all);
          setStepId(all ? 'bluetooth_setup' : 'welcome');
        }}>
          <option value="pc">標準 PC</option><option value="all">条件付き画面も表示</option>
        </select>
      </label>
      <button className="secondary" onClick={onExit}>プレビューを閉じる</button>
    </header>
    <div className="setup-layout">
      <section className="setup-intro" aria-label="Awai OS">
        <img className="setup-mark" alt="" src={brandAsset} />
        <p className="eyebrow">Awai OS Meiji</p>
        <p className="setup-display">{stepId === 'welcome' ? <>あなたの場所を、<br />ここから。</> : 'この端末を設定する'}</p>
      </section>
      <section className="setup-panel" aria-labelledby="setup-title">
        <div className="step-caption"><span>初期設定</span><span>{index + 1} / {activeSteps.length}</span></div>
        <progress className="setup-progress" aria-label="セットアップ進捗" value={index + 1} max={activeSteps.length} />
        <h1 id="setup-title" tabIndex={-1} ref={heading}>{step.name}</h1>
        <p className="setup-description">{step.description}</p>
        {stepId === 'welcome' && <div className="setup-links">
          <button className="setup-link" onClick={() => setStepId('locale')}>言語を変更 <span>{language} →</span></button>
          <button className="setup-link" onClick={() => help.current?.showModal()}>ユーザー補助 <span>→</span></button>
        </div>}
        {stepId === 'locale' && <fieldset className="preview-choices"><legend>言語と地域</legend>
          {(Object.keys(languages) as Language[]).map(item => <label className="choice-row" key={item}>
            <input type="radio" name="language" checked={language === item}
              onChange={() => { setLanguage(item); setRegion(languages[item][0]); }} />{item}
          </label>)}
          <label className="host-select">地域<select value={region} onChange={event => setRegion(event.target.value)}>
            {languages[language].map(item => <option key={item}>{item}</option>)}
          </select></label>
        </fieldset>}
        {stepId === 'network_setup' && <fieldset className="preview-choices"><legend>接続例</legend>
          <button className="setup-link" onClick={() => setNetwork('接続例 A に接続済み')}>接続例 A に接続</button>
          <button className="setup-link" onClick={() => setNetwork('接続例 B に接続できません。別の接続を選択するか、再試行してください。')}>接続例 B に接続／再試行</button>
          <p role="status">{network}</p>
        </fieldset>}
        {stepId === 'datetime' && <fieldset className="preview-choices"><legend>日時を変更</legend>
          <label className="host-select">日付<input type="date" value={clock.date} onChange={event => setClock({ ...clock, date: event.target.value })} /></label>
          <label className="host-select">時刻<input type="time" value={clock.time} onChange={event => setClock({ ...clock, time: event.target.value })} /></label>
          <label className="host-select">タイムゾーン<select value={clock.zone} onChange={event => setClock({ ...clock, zone: event.target.value })}>
            {['Asia/Tokyo', 'UTC', 'America/Los_Angeles'].map(zone => <option key={zone}>{zone}</option>)}
          </select></label>
          <label className="choice-row"><input type="checkbox" checked={clock.use24Hour} onChange={event => setClock({ ...clock, use24Hour: event.target.checked })} />24時間表示</label>
        </fieldset>}
        {fixture && <div className="setup-links">
          {fixture.map(action => <button key={action} className="setup-link" onClick={() => markOutcome(action)}>{action}</button>)}
          <p role="status">{outcomes[stepId] ? `操作例 · ${outcomes[stepId]}` : ''}</p>
        </div>}
        {stepId === 'location_settings' && <div className="setup-links">
          <label className="choice-row"><input type="checkbox" checked={location} onChange={e => setLocation(e.target.checked)} />位置情報を使う</label>
          <label className="choice-row"><input type="checkbox" checked={location && wifiLocation} disabled={!location} onChange={e => setWifiLocation(e.target.checked)} />Wi-Fi のスキャンを利用する</label>
        </div>}
        {stepId === 'recovery_update' && <label className="choice-row"><input type="checkbox" checked={recovery} onChange={event => setRecovery(event.target.checked)} />OS 更新時にリカバリーも更新する</label>}
        {stepId === 'lineage_settings' && <label className="choice-row"><input type="checkbox" checked={metrics} onChange={e => setMetrics(e.target.checked)} />診断データの共有を選択する</label>}
        {stepId === 'lockscreen_settings' && <fieldset className="preview-choices"><legend>ロック方式</legend>
          {['PIN', 'パターン', 'パスワード'].map(item => <label className="choice-row" key={item}>
            <input type="radio" name="lock-method" checked={lock === item} onChange={() => { setLock(item); markOutcome(''); }} />{item}
          </label>)}
          {lock && <button className="setup-link" onClick={() => markOutcome(`${lock} の確認画面 · Android の入力画面に引き継ぐ想定です。`)}>確認画面を試す</button>}
          <p role="status">{outcomes[stepId] ?? ''}</p>
        </fieldset>}
        {stepId === 'theme_settings' && <ThemeOptions choices={themes} value={theme} onChange={selectTheme} />}
        {stepId === 'navigation_settings' && <div className="detail-card">
          <h2>{navigationPolicy.name}</h2>
          <ul className="steps">{navigationPolicy.controls.split('・').map(label => <li key={label}>{label}</li>)}</ul>
        </div>}
        {stepId === 'finish' && <dl className="detail-list">
          <div><dt>言語・地域</dt><dd>{language} · {region}</dd></div>
          <div><dt>外観</dt><dd>{themes.find(item => item.themeId === theme)?.name}</dd></div>
          <div><dt>ナビゲーション</dt><dd>{navigationPolicy.name}</dd></div>
          <div><dt>ネットワーク</dt><dd>{network.startsWith('接続例 A') ? '接続例 A' : 'オフライン'}</dd></div>
        </dl>}
        <div className="setup-actions">
          {previous && <button className="secondary" onClick={() => setStepId(previous.stepId)}>戻る</button>}
          {stepId === 'network_setup' && <button className="secondary" onClick={() => { setNetwork(''); advance(); }}>オフラインで続行</button>}
          {stepId === 'lockscreen_settings' && <button className="secondary" onClick={() => skipLock.current?.showModal()}>設定せずに続行</button>}
          {stepId !== 'lockscreen_settings' || lock ? <button className="primary" onClick={advance}
            disabled={stepId === 'network_setup' && !network.startsWith('接続例 A')}>{step.action}</button> : null}
        </div>
        <details className="setup-description"><summary>Android での確認項目</summary><p>{step.nativeGap}</p></details>
        <footer className="setup-source"><span>操作プレビュー</span><code>{nativeName}</code></footer>
      </section>
    </div>
    <dialog ref={skipLock} aria-labelledby="skip-lock-title">
      <form method="dialog" className="dialog-head">
        <h2 id="skip-lock-title">画面ロックを設定せずに進みますか？</h2>
        <button className="secondary">戻る</button>
      </form>
      <div className="setup-actions"><button className="primary" onClick={() => { skipLock.current?.close(); setLock(''); advance(); }}>スキップ</button></div>
    </dialog>
    <dialog ref={help} aria-labelledby="preview-help-title">
      <form method="dialog" className="dialog-head">
        <h2 id="preview-help-title">ユーザー補助</h2><button className="secondary">閉じる</button>
      </form>
      <label className="choice-row"><input type="checkbox" checked={textSize} onChange={e => setTextSize(e.target.checked)} />初期設定の文字を大きくする</label>
    </dialog>
  </main>;
}
