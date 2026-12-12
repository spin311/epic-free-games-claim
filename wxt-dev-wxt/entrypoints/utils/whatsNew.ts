import {setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

// The popup's "What's new" card, shown once per release to users who updated.
// For a later release, change WHATS_NEW_VERSION and the lines below (and their
// messages): everyone who dismissed these notes then sees the new ones.
export const WHATS_NEW_VERSION = "4.2";
// The release whose notes were dismissed. A fresh install starts with the
// current one (see background's handleInstall), so only updates show the card;
// an update never writes it, so a user whose storage predates it sees the card.
export const WHATS_NEW_SEEN_KEY = "whatsNewSeen";
export const WHATS_NEW_URL = "https://svitspindler.com/free-game-claimer#whats-new";

export function shouldShowWhatsNew(seen: unknown): boolean {
    return seen !== WHATS_NEW_VERSION;
}

export async function markWhatsNewSeen(): Promise<void> {
    await setStorageItem(WHATS_NEW_SEEN_KEY, WHATS_NEW_VERSION);
}

export function whatsNewTitle(): string {
    return t("whatsNewTitle", WHATS_NEW_VERSION);
}

// One short line per change. A switch is named by its own message, so the card
// says exactly what Settings shows.
export function whatsNewLines(): string[] {
    return [
        t("whatsNewListOnly", t("listOnlySwitch")),
        t("whatsNewEpicOneByOne"),
        t("whatsNewSteamFixed"),
    ];
}
