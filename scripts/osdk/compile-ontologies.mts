// Compile the pinned @osdk/maker ontology.mts sources into the compact models
// that the loopback OSDK server serves. A vendored entry whose file is .json
// holds maker IR that is already compiled (Yataverse item 889) and skips maker.
//
//   node --import ./scripts/osdk/deps-fallback.mts scripts/osdk/compile-ontologies.mts [<id>] [--check | --pin-criteria]
//
// --pin-criteria writes the sha256 of the action criteria into the vendored
// PROVENANCE.json (AWAI-4323). Without it a source whose criteria differ from
// the pinned ones is refused, so read the change before you pin it.
//
// Each source is read, hashed and copied byte for byte into
// .agent-output/osdk-src/<id>/ (scratch, not committed) so that its
// `@osdk/maker` import resolves to the same maker instance as this script.
// The source folders are never written. Maker runs once per source in a child
// process because its ontology state is a module singleton.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { criteriaOfIr, criteriaOfModel, pinCriteria } from '../../src/osdk/criteria-digest.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { residentCheckoutFor } from '../../src/osdk/resident.mts';
import { SOURCES } from '../../src/osdk/sources.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const check = process.argv.includes('--check');
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

// The resident server's checkout serves whatever src/osdk/fixtures holds.
// Recompiling there replaces the served models with unreviewed ones, so only
// --check may run in it (Yataverse item 521).
const resident = process.argv[2] === '--child' || check ? undefined : residentCheckoutFor(root);
if (resident) {
  console.error(`osdk:compile refuses to write models in ${root}: it is the resident server's checkout (${resident.plist}).`);
  console.error('Compile in a task worktree, merge the models through a PR, then move this checkout to the merged commit and reload the server.');
  process.exit(2);
}

if (process.argv[2] === '--child') {
  // Child mode: compile one copied source with the maker CLI entry point.
  const [, , , input, output, apiNamespace] = process.argv;
  const maker = await import('@osdk/maker');
  await maker.default(['node', 'maker', '-i', input, '-o', output, '-s', path.join(path.dirname(output), 'snapshots'),
    ...(apiNamespace ? ['--apiNamespace=' + apiNamespace] : [])]);
  const { preserveMakerLinks } = await import('./preserve-maker-links.mts');
  const ir = JSON.parse(readFileSync(output, 'utf8'));
  if (preserveMakerLinks(ir.ontology)) writeFileSync(output, JSON.stringify(ir, null, 2) + '\n');
  // A source may export acceptanceCases for the osdk:accept smoke (AWAI-4331).
  // They are not part of the model. Maker has already loaded this module, so
  // the import returns that instance and defines nothing a second time.
  const casesFile = path.join(path.dirname(output), 'acceptance-cases.json');
  rmSync(casesFile, { force: true });
  if (/^export const acceptanceCases\b/m.test(readFileSync(input, 'utf8'))) {
    const { acceptanceCases } = await import(pathToFileURL(input).href);
    writeFileSync(casesFile, JSON.stringify(acceptanceCases, null, 2) + '\n');
  }
  process.exit(0);
}

let makerVersion = 'unknown';
try {
  const pkgUrl = import.meta.resolve('@osdk/maker');
  let dir = path.dirname(fileURLToPath(pkgUrl));
  while (!existsSync(path.join(dir, 'package.json')) || JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).name !== '@osdk/maker') dir = path.dirname(dir);
  makerVersion = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
} catch { /* version stays unknown */ }

// Repository-owned maker definitions.
const LOCAL_SOURCES = [
  {
    id: 'disk-research',
    label: 'examples/disk-research',
    path: path.join(root, 'examples/disk-research/ontology.mts'),
    displayName: 'Disk format and filesystem research',
    description: 'Measurements, publication readback and unmeasured items',
    out: path.join(root, 'examples/disk-research/model.json'),
  },
  {
    id: 'android-module-control',
    label: 'examples/android-module-control',
    path: path.join(root, 'examples/android-module-control/ontology.mts'),
    displayName: 'Android module control',
    description: 'Awai 7735HS Android module policies and validation requests',
    out: path.join(root, 'examples/android-module-control/model.json'),
  },
  {
    id: 'yataverse-architecture',
    label: 'examples/yataverse-architecture',
    path: path.join(root, 'examples/yataverse-architecture/ontology.mts'),
    displayName: 'Yataverse architecture',
    description: 'Storage design, verification paths, and evidence-bound efficiency metrics',
    out: path.join(root, 'examples/yataverse-architecture/yataverse-architecture.model.json'),
  },
  {
    id: 'yataverse-commerce',
    label: 'examples/yataverse-commerce',
    path: path.join(root, 'examples/yataverse-commerce/ontology.mts'),
    displayName: 'Yataverse storage commerce',
    description: 'Storage agreements, pricing, costs, invoices, and payment reconciliation',
    out: path.join(root, 'examples/yataverse-commerce/model.json'),
  },
  {
    id: 'android-os-development',
    label: 'examples/android-os',
    path: path.join(root, 'examples/android-os/ontology.mts'),
    displayName: 'Android OS development',
    description: 'Source-backed AOSP and Awai OS engineering knowledge',
    out: path.join(root, 'examples/android-os/android-os-development.model.json'),
  },
  {
    id: 'awai-7735hs-distribution',
    label: 'examples/android-os/shipment-ontology',
    path: path.join(root, 'examples/android-os/shipment-ontology.mts'),
    displayName: 'Awai 7735HS distribution',
    description: 'Source-linked OTA, signed app repository, and physical acceptance checkpoints',
    out: path.join(root, 'examples/android-os/shipment.model.json'),
  },
  {
    id: 'awai-signing-custody',
    label: 'examples/android-os/signing-ontology',
    path: path.join(root, 'examples/android-os/signing-ontology.mts'),
    displayName: 'Awai signing key custody',
    description: 'Signing keys, the stores that hold them, what each key may sign, and the signatures made',
    out: path.join(root, 'examples/android-os/signing.model.json'),
  },
  {
    id: 'awai-fleet-ota',
    label: 'examples/android-os/fleet-ota-ontology',
    path: path.join(root, 'examples/android-os/fleet-ota-ontology.mts'),
    displayName: 'Awai 7735HS fleet setup and OTA debug',
    description: 'Units, image, installer, hosts, services, KVM operations, stages, reports, measurements, blockers, owner decisions and observations',
    out: path.join(root, 'examples/android-os/fleet-ota.model.json'),
  },
  {
    id: 'awai-release-history',
    label: 'examples/android-os/release-history-ontology',
    path: path.join(root, 'examples/android-os/release-history-ontology.mts'),
    displayName: 'Awai 7735HS first release history',
    description: 'Procedure steps, dated observations, boot diagnostic scenarios and OTA preflight findings from the first 7735HS install',
    out: path.join(root, 'examples/android-os/release-history.model.json'),
  },
  {
    id: 'awai-secure-boot',
    label: 'examples/android-os/secure-boot-ontology',
    path: path.join(root, 'examples/android-os/secure-boot-ontology.mts'),
    displayName: 'Awai 7735HS Secure Boot trust architecture',
    description: 'Keys, firmware variables, signed boot artifacts, unit trust states, premises, threats, controls, checks, signings and owner decisions',
    out: path.join(root, 'examples/android-os/secure-boot.model.json'),
  },
  {
    id: 'awai-device-operations',
    label: 'examples/android-os/device-operations-ontology',
    path: path.join(root, 'examples/android-os/device-operations-ontology.mts'),
    displayName: 'Awai 7735HS screens and unattended procedures',
    description: 'Firmware, boot loader and diagnostic screens, their items and readings, procedures, steps, runs and hypotheses',
    out: path.join(root, 'examples/android-os/device-operations.model.json'),
  },
  {
    id: 'source-android-ja',
    label: 'examples/source-android-ja',
    path: path.join(root, 'examples/source-android-ja/ontology.mts'),
    displayName: 'source.android.com (?hl=ja) redistributable pack',
    description: 'Compliant redistributable AOSP ontology/search pack pointers, licenses, and re-crawl guardrails',
    out: path.join(root, 'examples/source-android-ja/source-android-ja.model.json'),
  },
  {
    id: 'delete-probe',
    label: 'test/osdk/fixtures/delete-probe',
    path: path.join(root, 'test/osdk/fixtures/delete-probe/ontology.mts'),
    displayName: 'Delete probe',
    description: 'Test-only ontology with a delete action',
    out: path.join(root, 'test/osdk/fixtures/delete-probe.model.json'),
  },
  {
    id: 'oneof-probe',
    label: 'test/osdk/fixtures/oneof-probe',
    path: path.join(root, 'test/osdk/fixtures/oneof-probe/ontology.mts'),
    displayName: 'oneOf probe',
    description: 'Test-only ontology with closed allowedValues (oneOf) action parameters',
    out: path.join(root, 'test/osdk/fixtures/oneof-probe.model.json'),
  },
  {
    id: 'yataverse-plane',
    label: 'ontology/yataverse-plane',
    path: path.join(root, 'ontology/yataverse-plane/ontology.mts'),
    displayName: 'Yataverse Plane Ontology',
    description: 'Canonical Yataverse snapshot, receipt, Ontology SQL workbench query, retention policy, and confirmation policy ontology',
    out: path.join(root, 'ontology/yataverse-plane/yataverse-model.json'),
  },
];

const allSources: Array<(typeof SOURCES)[number] & { out?: string }> = [...SOURCES, ...LOCAL_SOURCES];
const pinning = process.argv.includes('--pin-criteria');
const selector = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const selected = selector ? allSources.filter((source) => source.id === selector) : allSources;
if (!selected.length) throw new Error(`Unknown ontology source: ${selector}`);

let failed = false;
for (const source of selected) {
  const bytes = readFileSync(source.path);
  const digest = sha256(bytes);
  const scratch = path.join(root, '.agent-output', 'osdk-src', source.id);
  mkdirSync(scratch, { recursive: true });
  // A vendored folder may hold the entry's relative-import closure (Yataverse
  // item 543); copy every file with its layout so those imports resolve.
  let copy = path.join(scratch, 'ontology.mts');
  if (source.vendoredRoot) {
    const relativeEntry = path.relative(source.vendoredRoot, source.path);
    for (const file of readdirSync(source.vendoredRoot, { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || file.name === 'PROVENANCE.json') continue;
      const from = path.join(file.parentPath, file.name);
      const to = path.join(scratch, path.relative(source.vendoredRoot, from));
      mkdirSync(path.dirname(to), { recursive: true });
      writeFileSync(to, readFileSync(from));
    }
    copy = path.join(scratch, relativeEntry);
  }
  writeFileSync(copy, bytes);
  let irText: string;
  let ir: any;
  let matchesFolderIr: boolean | null = null;
  const irEntry = source.path.endsWith('.json');
  if (irEntry) {
    // Already-compiled maker ontology IR (Yataverse item 889): a Kanji S-form
    // export carries it in "ontologyIr" with its RID and counts, which must
    // agree with this registry entry; the IR is then compiled as maker output.
    irText = bytes.toString('utf8');
    const document = JSON.parse(irText);
    ir = { ontology: document.ontologyIr ?? document.ontology ?? document };
    if (document.ontologyIr) {
      const expectedRid = `ri.ontology.yataverse.ontology.${source.id}`;
      if (document.apiName !== source.id || document.ontologyRid !== expectedRid) throw new Error(`${source.id}: export names ${document.apiName} / ${document.ontologyRid}, expected ${source.id} / ${expectedRid}`);
    }
  } else {
    const irPath = path.join(scratch, 'ontology.ir.json');
    execFileSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--child', copy, irPath, ...(source.apiNamespace ? [source.apiNamespace] : [])], { stdio: ['ignore', 'ignore', 'inherit'] });
    irText = readFileSync(irPath, 'utf8');
    ir = JSON.parse(irText);
    const folderIr = path.join(path.dirname(source.path), 'ontology.json');
    if (existsSync(folderIr)) matchesFolderIr = JSON.stringify(JSON.parse(readFileSync(folderIr, 'utf8')).ontology) === JSON.stringify(ir.ontology);
  }
  const model = fromMakerIr(ir, {
    id: source.id,
    displayName: source.displayName,
    description: source.description,
    source: { label: source.label, path: `${source.label}/${irEntry ? path.basename(source.path) : 'ontology.mts'}`, sha256: digest, makerVersion: irEntry ? 'n/a (compiled IR)' : makerVersion, irSha256: sha256(irText), matchesFolderIr },
  });
  const pin = pinCriteria(criteriaOfModel(model));
  if (pin.sha256 !== pinCriteria(criteriaOfIr(ir)).sha256) throw new Error(`${source.id}: the compiled action criteria differ from the maker IR`);
  const provenanceFile = source.vendoredRoot && path.join(source.vendoredRoot, 'PROVENANCE.json');
  if (provenanceFile && existsSync(provenanceFile)) {
    const provenance = JSON.parse(readFileSync(provenanceFile, 'utf8'));
    if (pinning && selector && !check) writeFileSync(provenanceFile, JSON.stringify({ ...provenance, actionCriteria: pin }, null, 2) + '\n');
    else if (provenance.actionCriteria && provenance.actionCriteria.sha256 !== pin.sha256) {
      throw new Error(`${source.id}: action criteria are ${pin.sha256} (${pin.criteria}), PROVENANCE.json pins ${provenance.actionCriteria.sha256} (${provenance.actionCriteria.criteria}); read the change, then run pnpm osdk:compile ${source.id} --pin-criteria`);
    }
  }
  if (irEntry) {
    const document = JSON.parse(irText);
    const counts = { objectTypes: Object.keys(model.objectTypes).length, directedLinks: model.links.length, actionTypes: Object.keys(model.actionTypes).length };
    const declared = { objectTypes: document.objectTypeCount, directedLinks: document.linkTypeCount, actionTypes: document.actionTypeCount };
    for (const key of Object.keys(counts) as Array<keyof typeof counts>) {
      if (declared[key] !== undefined && declared[key] !== counts[key]) throw new Error(`${source.id}: compiled ${counts[key]} ${key}, export declares ${declared[key]}`);
    }
  }
  const summaryFile = path.join(path.dirname(source.path), 'yataverse-model.json');
  const summary = !irEntry && source.vendoredRoot && existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, 'utf8')) : undefined;
  if (summary?.schemaVersion === 'yataverse.osdk-model.v1') {
    // A vendored maker source with a yataverse.osdk-model.v1 summary (Yataverse
    // item 930): the summary pins the source sha256 and names every object,
    // link and action type, and the compiled model must agree with it exactly.
    const expectedRid = `ri.ontology.yataverse.ontology.${source.id}`;
    if (summary.apiName !== source.id || summary.ontologyRid !== expectedRid) throw new Error(`${source.id}: summary names ${summary.apiName} / ${summary.ontologyRid}, expected ${source.id} / ${expectedRid}`);
    if (summary.ontologyMtsSha256 !== digest) throw new Error(`${source.id}: summary pins ontology.mts ${summary.ontologyMtsSha256}, vendored copy is ${digest}`);
    const compiled = {
      objectTypes: Object.keys(model.objectTypes).sort(),
      linkTypes: [...new Set(model.links.map((link) => link.linkTypeId))].sort(),
      actionTypes: Object.keys(model.actionTypes).sort(),
    };
    for (const key of Object.keys(compiled) as Array<keyof typeof compiled>) {
      const declared = [...summary[key]].sort();
      if (JSON.stringify(declared) !== JSON.stringify(compiled[key])) throw new Error(`${source.id}: compiled ${key} ${compiled[key].join(', ')} differ from the summary's ${declared.join(', ')}`);
    }
  }
  const out = source.out ?? path.join(root, 'src', 'osdk', 'fixtures', `${source.id}.model.json`);
  const text = JSON.stringify(model, null, 2) + '\n';
  if (check) {
    const current = existsSync(out) ? readFileSync(out, 'utf8') : '';
    const same = current === text;
    if (!same) failed = true;
    console.log(`${source.id}: ${same ? 'up to date' : 'STALE'} (source sha256 ${digest})`);
  } else {
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log(`${source.id}: ${Object.keys(model.objectTypes).length} object types, ${model.links.length} directed links, ${Object.keys(model.actionTypes).length} actions; source sha256 ${digest}; folder IR match ${matchesFolderIr}`);
  }
}
if (failed) process.exit(1);
