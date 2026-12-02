import os from 'node:os';

// The three @osdk/maker definitions this server is pinned to. They live in
// workspaces that other agents use; they are read, hashed and copied, never
// written.
export interface OntologySource {
  id: string;
  label: string;
  path: string;
  displayName: string;
  description: string;
}

const workspaces = process.env.YATAVERSE_OSDK_WORKSPACES ?? `${os.homedir()}/github/workspaces`;

export const SOURCES: OntologySource[] = [
  {
    id: 'pc-7735hs-shipment',
    label: 'kanji/pc-7735hs-shipment-ontology',
    path: `${workspaces}/kanji/pc-7735hs-shipment-ontology/ontology.mts`,
    displayName: 'PC-7735HS shipment and job ledger',
    description: 'Kanji desktop shipment, phase, resource and job-control ontology',
  },
  {
    id: 'bot-execution',
    label: 'shared/bot-execution-ontology',
    path: `${workspaces}/shared/bot-execution-ontology/ontology.mts`,
    displayName: 'Bot execution gate',
    description: 'Shared pre-flight execution admission, lease and receipt ontology',
  },
  {
    id: 'storage-worktree',
    label: 'kanji/storage-worktree-ontology',
    path: `${workspaces}/kanji/storage-worktree-ontology/ontology.mts`,
    displayName: 'Storage and worktree hygiene',
    description: 'Host storage headroom, consumers, worktree retirement and SSD placement ontology',
  },
];
