import {setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

// Shown once per release to users who updated: a new WHATS_NEW_VERSION shows the
// new lines to everyone who dismissed the old ones.
export const WHATS_NEW_VERSION = "4.3";
// A fresh install stores the current version (handleInstall), so only updates show the card;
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

// A setting is named by its own message, so the card says exactly what Settings shows.
export function whatsNewLines(): string[] {
    return [
        t("whatsNewSkipGames", t("skipRulesTitle")),
        t("whatsNewSkippedCard"),
        t("whatsNewNoStuckCheck"),
    ];
}
