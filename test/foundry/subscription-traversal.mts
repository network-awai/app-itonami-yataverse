import assert from 'node:assert/strict';

type SubscriptionTarget = {
  subscribe(listener: {
    onSuccessfulSubscription(): void;
    onChange(): void;
    onOutOfDate(): void;
    onError(error: unknown): void;
  }): { unsubscribe(): unknown };
};

// A readable Object Set may still be ineligible for live updates.
// Verify the SDK callback, including the terminal flag and wire error.
export async function assertUnsupportedSubscription(set: SubscriptionTarget) {
  let subscription: ReturnType<SubscriptionTarget['subscribe']> | undefined;
  try {
    const error = await new Promise<unknown>((resolve, reject) => {
      const unexpected = () => reject(new Error('Unexpected notification for an unsupported Object Set'));
      subscription = set.subscribe({
        onSuccessfulSubscription: unexpected, onChange: unexpected, onOutOfDate: unexpected, onError: resolve,
      });
    });
    assert.deepEqual(error, { subscriptionClosed: true, error: [{ error: 'UnsupportedObjectSet', args: [] }] });
  } finally {
    await subscription?.unsubscribe();
  }
}
