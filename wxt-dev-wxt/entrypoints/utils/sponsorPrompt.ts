import {setStorageItem, setStorageItems} from "@/entrypoints/hooks/useStorage.ts";
import {
    shouldShowReviewPrompt,
    type ReviewEnv,
} from "@/entrypoints/utils/reviewPrompt.ts";
import {shouldShowWhatsNew, WHATS_NEW_VERSION} from "@/entrypoints/utils/whatsNew.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

export type SponsorPromptAnswer = 'clicked' | 'dismissed';
export type PromptChoice = 'welcome' | 'whatsNew' | 'review' | 'sponsor' | null;

export const SPONSOR_PROMPT_KEY = 'sponsorPrompt';
export const SPONSOR_PROMPT_ANSWERED_AT_KEY = 'sponsorPromptAnsweredAt';
// When each card first showed, so one nobody answers doesn't hold the place for good.
export const PROMPT_FIRST_SHOWN_KEY = 'promptFirstShown';
export const WHATS_NEW_SHOWN_KEY = `whatsNew@${WHATS_NEW_VERSION}`;

const DAY_MS = 24 * 60 * 60 * 1000;
export const SPONSOR_PROMPT_MIN_CLAIMED = 10;
export const SPONSOR_PROMPT_REVIEW_GAP_MS = 7 * DAY_MS;
export const SPONSOR_PROMPT_SHOWN_MS = 14 * DAY_MS;
export const SPONSOR_PROMPT_REPEAT_MS = 365 * DAY_MS;
export const REVIEW_PROMPT_SHOWN_MS = 30 * DAY_MS;
export const PROMPT_IGNORED_AFTER_MS = 3 * DAY_MS;
// The page's section with the ways to donate: its introduction comes first otherwise.
export const SPONSOR_MILESTONE_URL =
    "https://svitspindler.com/donate?src=epic-free-games-claim-milestone#how-to-donate";

export interface PromptState {
    claimedCount: number;
    reviewAnswer: unknown;
    reviewAnsweredAt: unknown;
    sponsorAnswer: unknown;
    sponsorAnsweredAt: unknown;
    firstShown: unknown;
    whatsNewSeen: unknown;
    welcomePending: unknown;
    now: number;
    env: ReviewEnv;
}

export function isSponsorPromptAnswer(value: unknown): value is SponsorPromptAnswer {
    return value === 'clicked' || value === 'dismissed';
}

// A time in the future (the clock was set back) counts as none.
function firstShownAt(firstShown: unknown, card: string, now: number): number | null {
    const at = typeof firstShown === 'object' && firstShown !== null ? (firstShown as Record<string, unknown>)[card] : undefined;
    return typeof at === 'number' && at <= now ? at : null;
}

function isIgnored(firstShown: unknown, card: string, now: number, afterMs = PROMPT_IGNORED_AFTER_MS): boolean {
    const at = firstShownAt(firstShown, card, now);
    return at !== null && now - at >= afterMs;
}

// Unanswered, it shows for two weeks. Answered or not, it asks again only after a year.
function isSponsorDue({claimedCount, sponsorAnswer, sponsorAnsweredAt, firstShown, now}: PromptState): boolean {
    if (!Number.isFinite(claimedCount) || claimedCount < SPONSOR_PROMPT_MIN_CLAIMED) return false;
    const shownAt = firstShownAt(firstShown, 'sponsor', now);
    const shownFor = shownAt === null ? 0 : now - shownAt;
    if (shownFor >= SPONSOR_PROMPT_SHOWN_MS && shownFor < SPONSOR_PROMPT_REPEAT_MS) return false;
    if (!isSponsorPromptAnswer(sponsorAnswer)) return true;
    return typeof sponsorAnsweredAt === 'number' && now - sponsorAnsweredAt >= SPONSOR_PROMPT_REPEAT_MS;
}

/**
 * One answer, so no two cards ever show together, and the review and donation
 * asks stay a week apart. A review answer stored without a date counts as old enough.
 */
export function choosePrompt(state: PromptState): PromptChoice {
    const {claimedCount, reviewAnswer, reviewAnsweredAt, sponsorAnsweredAt, whatsNewSeen, welcomePending, firstShown, now, env} = state;
    if (welcomePending === true) return 'welcome';
    if (shouldShowWhatsNew(whatsNewSeen) && !isIgnored(firstShown, WHATS_NEW_SHOWN_KEY, now)) return 'whatsNew';

    const sponsorDue = isSponsorDue(state);
    if (shouldShowReviewPrompt(claimedCount, reviewAnswer, env) && !isIgnored(firstShown, 'review', now, REVIEW_PROMPT_SHOWN_MS)) {
        if (sponsorDue && isIgnored(firstShown, 'review', now)) return 'sponsor';
        return isWithinGap(sponsorAnsweredAt, now) ? null : 'review';
    }
    return sponsorDue && !isWithinGap(reviewAnsweredAt, now) ? 'sponsor' : null;
}

function isWithinGap(answeredAt: unknown, now: number): boolean {
    return typeof answeredAt === 'number' && answeredAt <= now && now - answeredAt < SPONSOR_PROMPT_REVIEW_GAP_MS;
}

/** The header's Donate button makes way for another ask and a new user's welcome, not for news. */
export function hidesDonateButton(choice: PromptChoice | undefined): boolean {
    return choice !== null && choice !== 'whatsNew';
}

export async function notePromptShown(choice: PromptChoice, firstShown: unknown, now: number = Date.now()): Promise<void> {
    if (choice === null || choice === 'welcome') return;
    const card = choice === 'whatsNew' ? WHATS_NEW_SHOWN_KEY : choice;
    const shownAt = firstShownAt(firstShown, card, now);
    const startsOver = choice === 'sponsor' && shownAt !== null && now - shownAt >= SPONSOR_PROMPT_REPEAT_MS;
    if (shownAt !== null && !startsOver) return;
    const known = typeof firstShown === 'object' && firstShown !== null ? firstShown : {};
    await setStorageItem(PROMPT_FIRST_SHOWN_KEY, {...known, [card]: now});
}

export async function saveSponsorAnswer(answer: SponsorPromptAnswer, now: number = Date.now()): Promise<void> {
    await setStorageItems({[SPONSOR_PROMPT_KEY]: answer, [SPONSOR_PROMPT_ANSWERED_AT_KEY]: now});
}

/** Stores 'clicked' BEFORE opening the tab: the popup can close as it opens. */
export async function sponsorAndOpen(openTab: (url: string) => Promise<unknown>): Promise<void> {
    try {
        await saveSponsorAnswer('clicked');
    } catch (error) {
        console.error('Could not store the sponsor answer', error);
    }
    await openTab(withSiteLanguage(SPONSOR_MILESTONE_URL));
}
