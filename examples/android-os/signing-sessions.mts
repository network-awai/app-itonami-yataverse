import { readFile } from 'node:fs/promises';

const states = ['authenticated', 'signing', 'completed', 'failed', 'expired'] as const;

export type SigningSession = {
  sessionId: string;
  baselineId: string;
  inputSha256: string;
  scope: 'os-target-files-and-full-ota';
  state: typeof states[number];
  authenticationObservedAt: string;
  observedAt: string;
  maximumRuntimeSeconds: number;
};

function validInstant(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

export function signingSessionRows(sessions: SigningSession[], baselines: { baselineId: string }[]) {
  const baselineIds = new Set(baselines.map(row => row.baselineId));
  const seen = new Set<string>();
  return sessions.map(row => {
    const { sessionId, baselineId, inputSha256, scope, state, authenticationObservedAt, observedAt, maximumRuntimeSeconds } = row;
    if (typeof sessionId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,95}$/.test(sessionId) || seen.has(sessionId)
        || !baselineIds.has(baselineId) || typeof inputSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(inputSha256)
        || scope !== 'os-target-files-and-full-ota' || !states.includes(state)
        || !validInstant(authenticationObservedAt) || !validInstant(observedAt)
        || Date.parse(authenticationObservedAt) > Date.parse(observedAt)
        || !Number.isSafeInteger(maximumRuntimeSeconds) || maximumRuntimeSeconds <= 0) {
      throw new Error('Invalid signing-session observation');
    }
    seen.add(sessionId);
    // Allow only public metadata into the OSDK object even when input has extra fields.
    return { sessionId, baselineId, inputSha256, scope, state, authenticationObservedAt, observedAt, maximumRuntimeSeconds };
  });
}

export async function loadSigningSessions(paths: string[]): Promise<SigningSession[]> {
  return Promise.all(paths.map(async path => JSON.parse(await readFile(path, 'utf8'))));
}
