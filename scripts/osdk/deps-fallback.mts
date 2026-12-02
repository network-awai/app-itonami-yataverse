// Read-only dependency fallback for hosts where `pnpm install` is gated.
//
// Usage: node --import ./scripts/osdk/deps-fallback.mts <entry>
// with YATAVERSE_OSDK_DEPS_FROM=<directory that contains node_modules>.
//
// A bare specifier that this worktree cannot resolve is retried as if it were
// imported from <dir>/package.json. Nothing is written, linked or installed in
// that directory. Without the variable the hook does nothing, so CI and normal
// installs use this worktree's own node_modules.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const from = process.env.YATAVERSE_OSDK_DEPS_FROM;
if (from) {
  const parentURL = pathToFileURL(path.join(path.resolve(from), 'package.json')).href;
  const bare = (specifier: string) => !/^(\.|\/|[a-z][a-z0-9+.-]*:)/i.test(specifier);
  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (!bare(specifier) || (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND')) throw error;
        return nextResolve(specifier, { ...context, parentURL });
      }
    },
  });
}
