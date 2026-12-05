import {setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {
    isReviewPromptAnswer,
    shouldShowReviewPrompt,
    getReviewUrl,
    type ReviewEnv,
} from "@/entrypoints/utils/reviewPrompt.ts";
import {shouldShowWhatsNew} from "@/entrypoints/utils/whatsNew.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

export type SponsorPromptAnswer = 'clicked' | 'dismissed';
export type PromptChoice = 'welcome' | 'whatsNew' | 'review' | 'sponsor' | null;

export const SPONSOR_PROMPT_KEY = 'sponsorPrompt';
export const SPONSOR_PROMPT_MIN_CLAIMED = 20;
export const SPONSOR_PROMPT_REVIEW_GAP_MS = 7 * 24 * 60 * 60 * 1000;
export const SPONSOR_MILESTONE_URL =
    "https://svitspindler.com/donate?src=epic-free-games-claim-milestone";

export interface PromptState {
    claimedCount: number;
    reviewAnswer: unknown;
    reviewAnsweredAt: unknown;
    sponsorAnswer: unknown;
    whatsNewSeen: unknown;
    welcomePending: unknown;
    now: number;
    env: ReviewEnv;
}

export function isSponsorPromptAnswer(value: unknown): value is SponsorPromptAnswer {
    return value === 'clicked' || value === 'dismissed';
}

/**
 * Which card, if any, the popup shows. One answer, so no two cards can ever
 * show together. The welcome card of a fresh install comes before all: it
 * stays until answered or the first claim ran. A release's "What's new"
 * comes next: it is shown once, and the asks wait for the next popup. The sponsor card waits 7 days after the
 * review answer when this build has a review card at all; a review answered
 * before the timestamp was recorded has no date and counts as old enough.
 */
export function choosePrompt(state: PromptState): PromptChoice {
    const {claimedCount, reviewAnswer, reviewAnsweredAt, sponsorAnswer, whatsNewSeen, welcomePending, now, env} = state;
    if (welcomePending === true) return 'welcome';
    if (shouldShowWhatsNew(whatsNewSeen)) return 'whatsNew';
    if (shouldShowReviewPrompt(claimedCount, reviewAnswer, env)) return 'review';
    if (isSponsorPromptAnswer(sponsorAnswer)) return null;
    if (!Number.isFinite(claimedCount) || claimedCount < SPONSOR_PROMPT_MIN_CLAIMED) return null;
    if (getReviewUrl(env) === null) return 'sponsor';
    if (!isReviewPromptAnswer(reviewAnswer)) return null;
    if (typeof reviewAnsweredAt !== 'number') return 'sponsor';
    return now - reviewAnsweredAt >= SPONSOR_PROMPT_REVIEW_GAP_MS ? 'sponsor' : null;
}

export async function saveSponsorAnswer(answer: SponsorPromptAnswer): Promise<void> {
    await setStorageItem(SPONSOR_PROMPT_KEY, answer);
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
