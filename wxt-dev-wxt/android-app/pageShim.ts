import { isLunaClaimsPage, readClaimedPrimeIds } from "@/android-app/primeClaimed.ts";
import { addFreeLicenseInMainWorld } from "@/entrypoints/utils/steamFreeLicense.ts";
import { isSteamAgeCheckPage, passAgeCheckInMainWorld } from "@/entrypoints/utils/steamAgeCheck.ts";

// In the Android app the extension's built page scripts run in a WebView page, with no extension around them.
// This stands in for the few extension APIs they call and passes each message on to the app.

export interface Catalog {
    [key: string]: { message: string; placeholders?: Record<string, { content: string }> };
}

export interface AppBridge {
    postMessage(text: string): void;
    onmessage: ((event: { data: string }) => void) | null;
}

export interface PageSettings {
    matches: readonly string[];
    messages: Catalog;
}

export type PageScript = (globals: { browser: unknown; chrome: unknown }) => void;

type Listener = (message: unknown, sender: unknown, respond: () => void) => void;
type Pending = { resolve(value: unknown): void; reject(error: Error): void };

const RUNTIME_ID = "free-game-claimer-android";

// The extension APIs offered below: buildAssets.mjs fails the app's build when a page script calls another.
export const OFFERED_APIS = [
    "runtime", "runtime.id", "runtime.sendMessage", "runtime.onMessage.addListener", "runtime.onMessage.removeListener", "i18n.getMessage", "storage",
] as const;

export function matchesPage(url: string, patterns: readonly string[]): boolean {
    return patterns.some((pattern) => {
        const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
        return new RegExp(`^${escaped}$`).test(url);
    });
}

export function readMessage(catalog: Catalog, key: string, substitutions?: string | string[]): string {
    const entry = catalog[key];
    if (!entry) return "";
    const values = substitutions === undefined ? [] : [substitutions].flat();
    const contents = new Map(Object.entries(entry.placeholders ?? {}).map(([name, { content }]) => [name.toLowerCase(), content]));
    return entry.message
        .replace(/\$([A-Za-z0-9_@]+)\$/g, (match, name: string) => contents.get(name.toLowerCase()) ?? match)
        .replace(/\$(\$|[1-9])/g, (_match, token: string) => (token === "$" ? "$" : values[Number(token) - 1] ?? ""));
}

function createApis(bridge: AppBridge, catalog: Catalog) {
    const pending = new Map<number, Pending>();
    const listeners = new Set<Listener>();
    let nextId = 1;

    // Taken before the page's own scripts can replace them, so they don't read or change what goes to the app.
    const { stringify, parse } = JSON;
    const send = bridge.postMessage.bind(bridge);
    const post = (message: object) => send(stringify(message));
    const ask = (kind: string, payload: object) => new Promise<unknown>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        post({ kind, id, ...payload });
    });

    bridge.onmessage = ({ data }) => {
        const message = parse(data) as { kind: string; id: number; response?: unknown; message?: unknown };
        if (message.kind === "reply") {
            // null stands for "no answer", which the extension's own messaging gives as undefined.
            pending.get(message.id)?.resolve(message.response ?? undefined);
            pending.delete(message.id);
        } else if (message.kind === "message") {
            listeners.forEach((listener) => listener(message.message, { id: RUNTIME_ID }, () => undefined));
        }
    };

    // Steam's two page functions run here: this already is the page's own world, where the extension's background
    // has to inject them.
    const answerInPage = (action: unknown, data: unknown): Promise<unknown> | null => {
        if (action === "steamAddFreeLicense") {
            const subId = Number((data as { subId?: unknown } | undefined)?.subId);
            return Promise.resolve(Number.isInteger(subId) ? addFreeLicenseInMainWorld(subId) : "failed");
        }
        if (action === "steamPassAgeCheck") {
            return Promise.resolve(isSteamAgeCheckPage(location.href) ? passAgeCheckInMainWorld() : "failed");
        }
        return null;
    };

    const events = <T>(known: Set<T>) => ({
        addListener: (listener: T) => { known.add(listener); },
        removeListener: (listener: T) => { known.delete(listener); },
        hasListener: (listener: T) => known.has(listener),
    });
    const local = {
        get: (keys?: string | string[] | null) => ask("storageGet", { keys: keys == null ? null : [keys].flat() }),
        set: (items: Record<string, unknown>) => ask("storageSet", { items }),
        remove: (keys: string | string[]) => ask("storageRemove", { keys: [keys].flat() }),
        onChanged: events(new Set<unknown>()),
    };
    const browser = {
        runtime: {
            id: RUNTIME_ID,
            sendMessage: (message: { action?: unknown; data?: unknown }) =>
                answerInPage(message.action, message.data) ?? ask("message", { message }),
            onMessage: events(listeners),
        },
        storage: { local, onChanged: events(new Set<unknown>()) },
        i18n: {
            getMessage: (key: string, substitutions?: string | string[]) => readMessage(catalog, key, substitutions),
            getUILanguage: () => navigator.language,
        },
    };
    return { browser, post };
}

async function reportClaimedPrime(browser: ReturnType<typeof createApis>["browser"]): Promise<void> {
    const ids = await readClaimedPrimeIds(location.origin);
    if (ids) await browser.runtime.sendMessage({ action: "primeClaimedOffers", data: { ids } });
}

// Called at document start, before the page's own scripts, in every frame of the store's sites.
export function startPage(settings: PageSettings, script: PageScript): void {
    const holder = window as unknown as { fgcBridge?: AppBridge };
    const bridge = holder.fgcBridge;
    // Out of reach for the page's own scripts. They share this script's world, so the app still trusts no message.
    Reflect.deleteProperty(holder, "fgcBridge");
    if (!bridge || window.top !== window || !matchesPage(location.href, settings.matches)) return;

    const { browser, post } = createApis(bridge, settings.messages);
    const run = () => {
        try {
            script({ browser, chrome: browser });
            post({ kind: "ready", url: location.href });
            if (isLunaClaimsPage(location.href)) void reportClaimedPrime(browser);
        } catch (error: unknown) {
            post({ kind: "scriptError", error: error instanceof Error ? error.message : String(error) });
        }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run, { once: true });
    else run();
}
