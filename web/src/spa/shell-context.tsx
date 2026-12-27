// AWAI-4700: Shared SPA shell context so Observatory, Position Map, and
// Workbench coordinate inside one 42px top bar and synchronized Paper/Night theme.
import { createContext, useContext } from 'react';
import type { YataverseTheme } from '../atg/theme.mjs';

export interface SpaShellContextValue {
  readonly inSpaShell: boolean;
  readonly theme: YataverseTheme;
  readonly toggleTheme: () => void;
  readonly headerRightTarget: HTMLDivElement | null;
}

export const SpaShellContext = createContext<SpaShellContextValue>({
  inSpaShell: false,
  theme: 'paper',
  toggleTheme: () => {},
  headerRightTarget: null,
});

export function useSpaShell(): SpaShellContextValue {
  return useContext(SpaShellContext);
}
