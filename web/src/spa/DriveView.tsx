import { useState } from 'react';
import type { YataversePlatformAdapter } from './platform-adapter.mjs';

export interface DriveViewProps {
  readonly adapter: YataversePlatformAdapter;
}

export function DriveView(props: DriveViewProps) {
  const adapter = props.adapter;
  const [consentGranted, setConsentGranted] = useState(false);
  const [status, setStatus] = useState('No external operation requested.');
  const wnfsReady = adapter.storage.hasWnfsSync;
  const requestConsent = async () => {
    const granted = await adapter.consent.requestConsent('yataverse.store');
    setConsentGranted(granted);
    setStatus(granted ? 'Consent granted by broker. External operations may proceed.' : 'Consent refused. 0 network requests will be made.');
  };
  return (
    <main className="yv-spa-drive" data-testid="drive-view">
      <p className="yv-spa-drive-kicker">Device Custody · ADR-0093</p>
      <h1>Drive &amp; Private</h1>
      <p className="yv-spa-muted">Platform: {adapter.label}. Encrypted Drive, WNFS sync and Private Ontology stay on the device keystore (ADR-0093).</p>
      {wnfsReady ? (
        <section aria-label="Encrypted drive" className="yv-spa-card">
          <h2>Encrypted Drive</h2>
          <p>Local encrypted packs, WNFS sync, restore and evict are delegated to the Tauri WNFS backend and the kotoba client runtime consent broker.</p>
          <div className="yv-spa-actions">
            <button type="button" className="yv-spa-btn yv-spa-btn-primary" onClick={() => void requestConsent()}>Request broker consent</button>
            <button type="button" className="yv-spa-btn">Create folder</button>
            <button type="button" className="yv-spa-btn">Save note</button>
            <button type="button" className="yv-spa-btn">Import file</button>
            <button type="button" className="yv-spa-btn">Sync encrypted</button>
            <button type="button" className="yv-spa-btn">Restore</button>
            <button type="button" className="yv-spa-btn">Evict synced copy</button>
          </div>
          <p role="status">{status}</p>
          <p className="yv-spa-muted">Consent gate: {consentGranted ? 'granted' : 'refused (0 network requests)'}.</p>
        </section>
      ) : (
        <section aria-label="Browser read-only mode" className="yv-spa-card">
          <h2>Browser read-only mode</h2>
          <p>Browser read-only mode — install the Awai OS Yataverse app for local encrypted WNFS sync and Android Keystore.</p>
          <p className="yv-spa-muted">No local encryption is faked in the public web build. Private keys never leave the device keystore.</p>
          <p role="status">{status}</p>
        </section>
      )}
      <section aria-label="Private ontology" className="yv-spa-card">
        <h2>Private Ontology</h2>
        <p>Enrollment and recovery keys stay in the device keystore only and are never sent to prompts or servers.</p>
        <p className="yv-spa-danger">Key loss warning: if the device keystore item is lost, the private ontology cannot be recovered from the server.</p>
        <div className="yv-spa-actions">
          <button type="button" className="yv-spa-btn">Enroll private ontology</button>
          <button type="button" className="yv-spa-btn">Recover with recovery code</button>
        </div>
      </section>
    </main>
  );
}
