// A skip/restore command spans the Steam retry marker and the skip record,
// each with its own storage write queue. Keep the whole command in arrival
// order so an older restore cannot clear a later Skip after awaiting Steam.
// Callers enqueue storage/log work only, never network or a claim run.
let messages: Promise<void> = Promise.resolve();

export function serializeSkippedGameMessage<T>(operation: () => Promise<T>): Promise<T> {
    const result = messages.then(operation);
    // Keep rejecting this command to its caller, while later commands proceed.
    messages = result.then(() => undefined, () => undefined);
    return result;
}
