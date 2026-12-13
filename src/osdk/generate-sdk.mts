import * as fs from 'node:fs/promises';
import { generateClientSdkVersionTwoPointZero, type WireOntologyDefinition } from '@osdk/generator';

import { interfaceKeyConflicts } from './interface-field.mts';

export { interfaceKeyConflicts, type InterfaceKeyConflict } from './interface-field.mts';
export type { WireOntologyDefinition };

export async function generateCheckedSdk(metadata: WireOntologyDefinition, userAgent: string, directory: string) {
  const conflicts = interfaceKeyConflicts(metadata);
  if (conflicts.length) {
    throw new Error('Cannot generate TypeScript OSDK with ambiguous interface keys: ' + JSON.stringify(conflicts));
  }
  await generateClientSdkVersionTwoPointZero(metadata, userAgent, {
    writeFile: fs.writeFile, readdir: fs.readdir,
    async mkdir(path, options) { await fs.mkdir(path, options); },
  }, directory, 'module');
}
