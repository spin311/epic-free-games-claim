import {setStorageItems} from "@/entrypoints/hooks/useStorage.ts";

export type ReviewPromptAnswer = 'rated' | 'dismissed';

export const REVIEW_PROMPT_KEY = 'reviewPrompt';
export const REVIEW_PROMPT_ANSWERED_AT_KEY = 'reviewPromptAnsweredAt';
export const REVIEW_PROMPT_MIN_CLAIMED = 3;

const CHROME_STORE_ID = 'mndghaafpgiinfecbbbcppppiblmjepk';
const EDGE_STORE_ID = 'gbalfnahflaihgdommibmfopogdgcnjn';
const OPERA_STORE_ID = 'kdpjfdliondhdcphmnbeipkjfeikdoej';
const FIREFOX_REVIEW_URL = 'https://addons.mozilla.org/firefox/addon/free-game-claime-steam-epic/reviews/';
const CHROMIUM_REVIEW_URLS = new Map([
    [CHROME_STORE_ID, `https://chromewebstore.google.com/detail/free-game-claimer-for-ste/${CHROME_STORE_ID}/reviews`],
    [EDGE_STORE_ID, `https://microsoftedge.microsoft.com/addons/detail/free-game-claimer/${EDGE_STORE_ID}`],
    [OPERA_STORE_ID, `https://addons.opera.com/extensions/details/app_id/${OPERA_STORE_ID}`],
]);

export interface ReviewEnv {
    isFirefox: boolean;
    extensionId: string;
}

/** null when the store this copy came from can't be told, as for an unpacked dev build. */
export function getReviewUrl({ isFirefox, extensionId }: ReviewEnv): string | null {
    if (isFirefox) return FIREFOX_REVIEW_URL;
    return CHROMIUM_REVIEW_URLS.get(extensionId) ?? null;
}

export function isReviewPromptAnswer(value: unknown): value is ReviewPromptAnswer {
    return value === 'rated' || value === 'dismissed';
}

/** Ask once: any stored answer hides the card for good. */
export function shouldShowReviewPrompt(claimedCount: number, answer: unknown, env: ReviewEnv): boolean {
    if (isReviewPromptAnswer(answer)) return false;
    if (!Number.isFinite(claimedCount) || claimedCount < REVIEW_PROMPT_MIN_CLAIMED) return false;
    return getReviewUrl(env) !== null;
}

// The timestamp (ms) feeds the sponsor milestone's gap after the review ask.
export async function saveReviewAnswer(answer: ReviewPromptAnswer, now: number = Date.now()): Promise<void> {
    await setStorageItems({[REVIEW_PROMPT_KEY]: answer, [REVIEW_PROMPT_ANSWERED_AT_KEY]: now});
}

/**
 * Stores 'rated' BEFORE opening the review tab: the popup can close the moment
 * the tab takes focus, which would drop a write issued after it.
 */
export async function rateAndOpenReviewPage(url: string, openTab: (url: string) => Promise<unknown>): Promise<void> {
    try {
        await saveReviewAnswer('rated');
    } catch (error) {
        // A failed write must not eat the click; the card may just ask again.
        console.error('Could not store the review answer', error);
    }
    await openTab(url);
}
