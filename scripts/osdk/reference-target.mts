export type ComparisonTarget = { origin: string, token: string, ontology: string };

// Read only for an explicit comparison with an authorized synthetic ontology.
export function referenceTarget(env: NodeJS.ProcessEnv): ComparisonTarget {
  const { FOUNDRY_BASE_URL: base, FOUNDRY_TOKEN: token, FOUNDRY_ONTOLOGY_RID: ontology } = env;
  if (!base || !token?.trim() || !ontology || !/^ri\.ontology\.[\w-]+\.ontology\.[\w-]+$/.test(ontology)) {
    throw Error('Missing or invalid Foundry configuration');
  }
  const { origin, hostname, port } = new URL(base);
  if (!origin.startsWith('https://') || (base !== origin && base !== origin + '/')
      || port === '8788' || /(^|\.)gftd(\.|$)/i.test(hostname)) throw Error('Invalid Foundry origin');
  return { origin, token, ontology };
}
