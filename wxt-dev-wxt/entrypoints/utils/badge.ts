// Chrome (MV3) exposes `browser.action`; Firefox (MV2) only `browser.browserAction`. Using the
// wrong one throws during popup render and blanks the popup.

interface BadgeTextDetails {
    text: string;
}

interface BadgeColorDetails {
    color: string;
}

export interface ActionApi {
    setBadgeText(details: BadgeTextDetails): Promise<void> | void;
    setBadgeBackgroundColor(details: BadgeColorDetails): Promise<void> | void;
}

export interface ActionNamespaces {
    action?: ActionApi;
    browserAction?: ActionApi;
}

export function resolveActionApi(namespaces: ActionNamespaces): ActionApi | undefined {
    return namespaces.action ?? namespaces.browserAction;
}

// The badge is decoration: a browser with neither namespace must not break a claim run.
function getActionApi(): ActionApi | undefined {
    const api = resolveActionApi(browser as unknown as ActionNamespaces);
    if (!api) {
        console.warn("[badge] no action/browserAction namespace available; skipping badge update");
    }
    return api;
}

export async function setBadgeText(text: string): Promise<void> {
    await getActionApi()?.setBadgeText({ text });
}

export async function setBadgeBackgroundColor(color: string): Promise<void> {
    await getActionApi()?.setBadgeBackgroundColor({ color });
}
