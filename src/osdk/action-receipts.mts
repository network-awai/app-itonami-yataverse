// Internal completion evidence only. Never persist credentials, inputs, outputs or failure payloads.
export type ActionStatus = 'running' | 'succeeded' | 'failed' | 'interrupted';
export type ActionReceipt = { id: string; status: ActionStatus; started: number };
const limit = 256;
export const ACTION_RUN_MS = 120_000;

// Completed entries can be evicted under pressure. An in-flight entry always keeps its slot.
export function admitAction(receipts: ActionReceipt[], id: string, now: number): ActionReceipt[] | undefined {
  if (receipts.some(item => item.id === id)) return;
  const next = receipts.slice();
  if (next.length >= limit) {
    const index = next.findIndex(item => item.status !== 'running');
    if (index < 0) return;
    next.splice(index, 1);
  }
  next.push({ id, status: 'running', started: now });
  return next;
}

export function finishAction(receipts: ActionReceipt[], id: string, status: 'succeeded' | 'failed'): ActionReceipt[] | undefined {
  const index = receipts.findIndex(item => item.id === id && item.status === 'running');
  if (index < 0) return;
  const next = receipts.slice();
  next[index] = { ...next[index], status };
  return next;
}

// A restarted loopback server has no live work. Workers use a deadline to fence late commits.
export function interruptActions(receipts: ActionReceipt[], through: number): ActionReceipt[] {
  return receipts.map(item => item.status === 'running' && item.started <= through
    ? { ...item, status: 'interrupted' } : item);
}
