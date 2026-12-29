import {setStorageItem, setStorageItems} from "@/entrypoints/hooks/useStorage.ts";
import {
    shouldShowReviewPrompt,
    type ReviewEnv,
} from "@/entrypoints/utils/reviewPrompt.ts";
import {shouldShowWhatsNew, WHATS_NEW_VERSION} from "@/entrypoints/utils/whatsNew.ts";
import {isSafari} from "@/entrypoints/utils/safari.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

// The App Store's rule 4.4 allows no marketing in an extension.
const mayAskForDonations = (): boolean => !isSafari();

export type SponsorPromptAnswer = 'clicked' | 'dismissed';
export type PromptChoice = 'welcome' | 'whatsNew' | 'review' | 'sponsor' | null;

export const SPONSOR_PROMPT_KEY = 'sponsorPrompt';
export const SPONSOR_PROMPT_ANSWERED_AT_KEY = 'sponsorPromptAnsweredAt';
// The claimed count at the last ask.
export const SPONSOR_PROMPT_CLAIMED_KEY = 'sponsorPromptClaimed';
// When each card first showed, so one nobody answers doesn't hold the place for good.
export const PROMPT_FIRST_SHOWN_KEY = 'promptFirstShown';
export const WHATS_NEW_SHOWN_KEY = `whatsNew@${WHATS_NEW_VERSION}`;

const DAY_MS = 24 * 60 * 60 * 1000;
export const SPONSOR_PROMPT_MIN_CLAIMED = 10;
export const SPONSOR_PROMPT_REVIEW_GAP_MS = 7 * DAY_MS;
export const SPONSOR_PROMPT_SHOWN_MS = 14 * DAY_MS;
export const SPONSOR_PROMPT_REPEAT_MS = 120 * DAY_MS;
// After Donate: whether it led to a donation isn't known, so it waits longer.
export const SPONSOR_PROMPT_THANKS_MS = 180 * DAY_MS;
export const SPONSOR_PROMPT_REPEAT_CLAIMED = 20;
export const REVIEW_PROMPT_SHOWN_MS = 30 * DAY_MS;
export const PROMPT_IGNORED_AFTER_MS = 3 * DAY_MS;
// The page's section with the ways to donate: its introduction comes first otherwise.
export const SPONSOR_MILESTONE_URL =
    "https://svitspindler.com/donate?src=epic-free-games-claim-milestone#how-to-donate";
export const WHATS_NEW_DONATE_URL =
    "https://svitspindler.com/donate?src=epic-free-games-claim-whats-new#how-to-donate";

export interface PromptState {
    claimedCount: number;
    reviewAnswer: unknown;
    reviewAnsweredAt: unknown;
    sponsorAnswer: unknown;
    sponsorAnsweredAt: unknown;
    sponsorClaimed: unknown;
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
function isPastTime(at: unknown, now: number): at is number {
    return typeof at === 'number' && at <= now;
}

function firstShownAt(firstShown: unknown, card: string, now: number): number | null {
    const at = typeof firstShown === 'object' && firstShown !== null ? (firstShown as Record<string, unknown>)[card] : undefined;
    return isPastTime(at, now) ? at : null;
}

function isIgnored(firstShown: unknown, card: string, now: number, afterMs = PROMPT_IGNORED_AFTER_MS): boolean {
    const at = firstShownAt(firstShown, card, now);
    return at !== null && now - at >= afterMs;
}

// Unanswered, it shows for two weeks. After that or an answer it comes back once enough time
// has passed and the extension has claimed enough new games, so an unused one never asks again.
function isSponsorDue({claimedCount, sponsorAnswer, sponsorAnsweredAt, sponsorClaimed, firstShown, now}: PromptState): boolean {
    if (!mayAskForDonations()) return false;
    if (!Number.isFinite(claimedCount) || claimedCount < SPONSOR_PROMPT_MIN_CLAIMED) return false;
    const isAnswered = isSponsorPromptAnswer(sponsorAnswer);
    const answeredAt = isPastTime(sponsorAnsweredAt, now) ? sponsorAnsweredAt : null;
    if (isAnswered && answeredAt === null) return false;
    const shownAt = firstShownAt(firstShown, 'sponsor', now);
    if (!isAnswered && shownAt === null) return true;

    const wasAnsweredLast = isAnswered && (answeredAt ?? 0) >= (shownAt ?? 0);
    if (!wasAnsweredLast && now - (shownAt ?? 0) < SPONSOR_PROMPT_SHOWN_MS) return true;
    const wait = wasAnsweredLast && sponsorAnswer === 'clicked' ? SPONSOR_PROMPT_THANKS_MS : SPONSOR_PROMPT_REPEAT_MS;
    const lastAskedAt = Math.max(answeredAt ?? 0, shownAt ?? 0);
    const claimedThen = typeof sponsorClaimed === 'number' ? sponsorClaimed : 0;
    return now - lastAskedAt >= wait && claimedCount - claimedThen >= SPONSOR_PROMPT_REPEAT_CLAIMED;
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
    return isPastTime(answeredAt, now) && now - answeredAt < SPONSOR_PROMPT_REVIEW_GAP_MS;
}

/** Whether What's new has its own Donate link: not for someone it has hardly claimed for yet. */
export function whatsNewHasDonate(claimedCount: number): boolean {
    return mayAskForDonations() && claimedCount >= SPONSOR_PROMPT_MIN_CLAIMED;
}

/** The header's Donate button makes way for a card with its own, another ask and a new user's welcome. */
export function hidesDonateButton(choice: PromptChoice | undefined, claimedCount: number): boolean {
    if (!mayAskForDonations()) return true;
    if (choice === 'whatsNew') return whatsNewHasDonate(claimedCount);
    return choice !== null;
}

export async function notePromptShown(choice: PromptChoice, firstShown: unknown, claimedCount: number, now: number = Date.now()): Promise<void> {
    if (choice === null || choice === 'welcome') return;
    const card = choice === 'whatsNew' ? WHATS_NEW_SHOWN_KEY : choice;
    const shownAt = firstShownAt(firstShown, card, now);
    const startsOver = choice === 'sponsor' && shownAt !== null && now - shownAt >= SPONSOR_PROMPT_SHOWN_MS;
    if (shownAt !== null && !startsOver) return;
    const known = typeof firstShown === 'object' && firstShown !== null ? firstShown : {};
    await setStorageItems({
        [PROMPT_FIRST_SHOWN_KEY]: {...known, [card]: now},
        ...(choice === 'sponsor' && {[SPONSOR_PROMPT_CLAIMED_KEY]: claimedCount}),
    });
}

export async function saveSponsorAnswer(answer: SponsorPromptAnswer, claimedCount: number, now: number = Date.now()): Promise<void> {
    await setStorageItems({
        [SPONSOR_PROMPT_KEY]: answer,
        [SPONSOR_PROMPT_ANSWERED_AT_KEY]: now,
        [SPONSOR_PROMPT_CLAIMED_KEY]: claimedCount,
    });
}

/** Versions before 4.4 stored an answer without its time, so its wait starts at the first opening since. */
export async function dateOldSponsorAnswer(answer: unknown, answeredAt: unknown, claimedCount: number, now: number = Date.now()): Promise<void> {
    if (!isSponsorPromptAnswer(answer) || isPastTime(answeredAt, now)) return;
    await saveSponsorAnswer(answer, claimedCount, now);
}

/** Stores 'clicked' BEFORE opening the tab: the popup can close as it opens. */
export async function sponsorAndOpen(
    claimedCount: number, openTab: (url: string) => Promise<unknown>, url: string = SPONSOR_MILESTONE_URL,
): Promise<void> {
    try {
        await saveSponsorAnswer('clicked', claimedCount);
    } catch (error) {
        console.error('Could not store the sponsor answer', error);
    }
    await openTab(withSiteLanguage(url));
}
