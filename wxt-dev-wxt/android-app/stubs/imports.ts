// WXT's `#imports` in the listing bundle: the check reaches storage only through modules it never calls.
const memory = new Map<string, unknown>();

export const storage = {
    getItem: async (key: string) => memory.get(key) ?? null,
    setItem: async (key: string, value: unknown) => { memory.set(key, value); },
    getItems: async (keys: string[]) => keys.map((key) => ({ key, value: memory.get(key) ?? null })),
    setItems: async (items: { key: string; value: unknown }[]) => { items.forEach(({ key, value }) => memory.set(key, value)); },
    watch: () => () => undefined,
};
