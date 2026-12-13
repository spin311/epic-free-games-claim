// The Chrome build (MV3) has `browser.action`, the Firefox build (MV2) only
// `browser.browserAction`: touching `browser.action` there throws.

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

// The badge is decoration: a browser offering neither namespace must not break a claim run
// or blank the popup.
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
