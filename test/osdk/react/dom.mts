// Headless browser environment for the @osdk/react-components conformance
// tests (Yataverse item 538): happy-dom globals at a loopback page origin, so
// requests to the OSDK server are cross-origin and go through real CORS
// preflights, plus a loader hook that turns the components' CSS imports into
// class-name proxies (Node cannot import .css).
import { registerHooks } from 'node:module';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

registerHooks({
  load(url, context, nextLoad) {
    if (/\.css(?:\?.*)?$/.test(url)) {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export default new Proxy({}, { get: (_target, key) => typeof key === "string" ? key : undefined });',
      };
    }
    return nextLoad(url, context);
  },
});

export const PAGE_ORIGIN = 'http://localhost:5173';

export function installDom(): () => Promise<void> {
  GlobalRegistrator.register({ url: `${PAGE_ORIGIN}/`, width: 1280, height: 900 });
  // React 19 act() support.
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom has no layout engine. Give elements a viewport-sized box so the
  // table virtualizer renders rows and asks for further pages.
  const proto = (globalThis as any).HTMLElement.prototype;
  for (const [name, value] of [['offsetHeight', 800], ['offsetWidth', 1200], ['clientHeight', 800], ['clientWidth', 1200]] as const) {
    Object.defineProperty(proto, name, { configurable: true, get: () => value });
  }
  (globalThis as any).Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, top: 0, left: 0, bottom: 800, right: 1200, width: 1200, height: 800, toJSON() { return this; } };
  };
  return () => GlobalRegistrator.unregister();
}
