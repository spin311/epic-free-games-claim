// Quality gate: a free game is claimed only if it clears the user's minimum positive percentage.
// A store page shows several disagreeing percentages (recent, viewer's language, all languages,
// and the appreviews API, which counts all purchase types). The gate uses the all-languages
// lifetime score, Steam's headline number. It is only on the page, so the page is the primary
// source and the API the fallback when the page can't be parsed (age gate, markup change).
import { parse } from 'node-html-parser';
import { MessageKey, t } from '@/entrypoints/utils/i18n.ts';

export type SteamReviewSummary = {
    total_positive?: number;
    total_negative?: number;
    total_reviews?: number;
} | null | undefined;

export interface ReviewTier {
    threshold: number;
    // Presets can share a label (40/50/60 all sit in "Mixed"): the threshold identifies a preset.
    labelKey: MessageKey;
}

// Strictest first. Thresholds are unique, so the number alone keys the dropdown.
export const STEAM_REVIEW_TIERS: readonly ReviewTier[] = [
    { threshold: 90, labelKey: 'steamRatingVeryPositive' },
    { threshold: 80, labelKey: 'steamRatingVeryPositive' },
    { threshold: 70, labelKey: 'steamRatingMostlyPositive' },
    { threshold: 60, labelKey: 'steamRatingMixed' },
    { threshold: 50, labelKey: 'steamRatingMixed' },
    { threshold: 40, labelKey: 'steamRatingMixed' },
    { threshold: 20, labelKey: 'steamRatingMostlyNegative' },
] as const;

const MIN_PERCENT = 0;
const MAX_PERCENT = 100;

// Blank for a number that is no preset, which the UI shows as "Custom", not "Any".
export function findTierLabelForThreshold(threshold: number | null): string {
    if (threshold === null) return '';
    const tier = STEAM_REVIEW_TIERS.find((candidate) => candidate.threshold === threshold);
    return tier ? t(tier.labelKey) : '';
}

// A stored number no preset uses: the dropdown shows "Custom", not "Any".
export function isCustomThreshold(threshold: number | null): boolean {
    return threshold !== null && !STEAM_REVIEW_TIERS.some((tier) => tier.threshold === threshold);
}

export function parseSteamAppId(url: string): number | null {
    const match = /\/app\/(\d+)/.exec(url);
    return match ? Number(match[1]) : null;
}

// `null` means a reviewless game, which is not 0%.
export function calculatePositivePercent(summary: SteamReviewSummary): number | null {
    const total = summary?.total_reviews ?? 0;
    const positive = summary?.total_positive ?? 0;
    if (!Number.isFinite(total) || total <= 0) return null;
    return (positive / total) * 100;
}

export function meetsPositiveThreshold(percent: number | null, threshold: number | null): boolean {
    if (threshold === null) return true;   // gate off
    if (percent === null) return false;    // confirmed reviewless → cannot clear the bar
    return percent >= threshold;
}

// The tooltip's prose is localized, so only the leading digits are matched.
function firstPercentIn(tooltip: string | undefined): number | null {
    const match = /(\d{1,3})\s*%/.exec(tooltip ?? '');
    if (!match) return null;
    const percent = Number(match[1]);
    return percent >= MIN_PERCENT && percent <= MAX_PERCENT ? percent : null;
}

export function parsePagePositivePercent(html: string): number | null {
    if (!html) return null;
    const root = parse(html);

    // Multi-language games carry a "Total reviews in all languages" box.
    const total = root.querySelector('.outlier_totals.global .game_review_summary');
    const fromTotal = firstPercentIn(total?.getAttribute('data-tooltip-html'));
    if (fromTotal !== null) return fromTotal;

    // Without that box the single "All Reviews" row (`.all`, unlike the recent row) is the figure.
    const allRow = root.querySelector('.user_reviews_summary_row:has(.subtitle.all)')
        ?? root.querySelectorAll('.user_reviews_summary_row')
            .find((row) => !!row.querySelector('.subtitle.all'));
    return firstPercentIn(allRow?.getAttribute('data-tooltip-html'));
}

function appPageUrl(appId: number): string {
    return `https://store.steampowered.com/app/${appId}/`;
}

// Throws on transport failure; null when the page carried no parsable score.
export async function fetchPagePositivePercent(appId: number): Promise<number | null> {
    const response = await fetch(appPageUrl(appId));
    if (!response.ok) {
        throw new Error(`Steam app page HTTP ${response.status} for app ${appId}`);
    }
    return parsePagePositivePercent(await response.text());
}

// Only a page problem falls through to the API; an API failure propagates.
export async function resolvePositivePercent(appId: number): Promise<number | null> {
    try {
        const fromPage = await fetchPagePositivePercent(appId);
        if (fromPage !== null) return fromPage;
        console.warn(`[reviews] app ${appId}: no score on the store page — trying the API`);
    } catch (error: unknown) {
        console.warn(`[reviews] app ${appId}: store page unreadable — trying the API:`, error);
    }
    return fetchSteamPositivePercent(appId);
}

function appReviewsUrl(appId: number): string {
    return `https://store.steampowered.com/appreviews/${appId}` +
        `?json=1&language=all&purchase_type=all&num_per_page=0`;
}

// Throws on failure, so "no reviews" (null) differs from "couldn't ask".
export async function fetchSteamPositivePercent(appId: number): Promise<number | null> {
    const response = await fetch(appReviewsUrl(appId));
    if (!response.ok) {
        throw new Error(`Steam appreviews HTTP ${response.status} for app ${appId}`);
    }
    const data = await response.json();
    if (data?.success !== 1) {
        throw new Error(`Steam appreviews reported success=${data?.success} for app ${appId}`);
    }
    return calculatePositivePercent(data.query_summary);
}

// Fails open on our own failures (bad link, network, Steam outage): free promos are
// time-limited, so a failed lookup must not cost the user a game. Fails closed only on a
// verdict Steam gave: a 0-review game can't clear a bar the user set.
export async function shouldClaimSteamGame(link: string, threshold: number | null): Promise<boolean> {
    if (threshold === null) return true;

    const appId = parseSteamAppId(link);
    if (appId === null) {
        console.warn(`[reviews] no appid in "${link}" — claiming without a review check`);
        return true;
    }

    try {
        const percent = await resolvePositivePercent(appId);
        const allowed = meetsPositiveThreshold(percent, threshold);
        const shown = percent === null ? 'no reviews' : `${percent.toFixed(1)}% positive`;
        console.log(`[reviews] app ${appId}: ${shown} vs ${threshold}% → ${allowed ? 'claim' : 'skip'}`);
        return allowed;
    } catch (error: unknown) {
        console.error(`[reviews] lookup failed for app ${appId} — claiming anyway:`, error);
        return true;
    }
}
