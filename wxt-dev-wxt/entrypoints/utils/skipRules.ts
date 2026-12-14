import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import type {MessageKey} from "@/entrypoints/utils/i18n.ts";
import {meetsPositiveThreshold} from "@/entrypoints/utils/steamReviews.ts";
import {HIDDEN_GAMES_KEY, HiddenGame, isHiddenGame, readHiddenGames} from "@/entrypoints/utils/hiddenGames.ts";

// The rules decide only what runs claim: a skipped game stays listed and can be claimed from its card.
// A game hidden on its card is skipped too, but only unhiding it brings its Claim back.
export const SKIP_AI_KEY = "skipAiDisclosed";
export const SKIP_MATURE_KEY = "skipMature";
export const SKIP_TAGS_KEY = "skipTags";
// Kept from when the minimum rating was Steam's own setting.
export const MIN_RATING_KEY = "steamMinPositivePercent";
export const SKIP_RULE_KEYS = [SKIP_AI_KEY, SKIP_MATURE_KEY, SKIP_TAGS_KEY, MIN_RATING_KEY, HIDDEN_GAMES_KEY] as const;

// Steam's ids, from its search page's tag filter (Dec 13 2026). Nudity, sexual content and gore
// are left to the mature content rule, which reads Steam's content descriptors instead.
export const SKIP_TAGS = [
    {key: "horror", steamTagId: 1667, labelKey: "skipTagHorror"},
    {key: "anime", steamTagId: 4085, labelKey: "skipTagAnime"},
    {key: "visualNovel", steamTagId: 3799, labelKey: "skipTagVisualNovel"},
    {key: "datingSim", steamTagId: 9551, labelKey: "skipTagDatingSim"},
    {key: "earlyAccess", steamTagId: 493, labelKey: "skipTagEarlyAccess"},
    {key: "casual", steamTagId: 597, labelKey: "skipTagCasual"},
    {key: "puzzle", steamTagId: 1664, labelKey: "skipTagPuzzle"},
    {key: "simulation", steamTagId: 599, labelKey: "skipTagSimulation"},
    {key: "strategy", steamTagId: 9, labelKey: "skipTagStrategy"},
    {key: "sports", steamTagId: 701, labelKey: "skipTagSports"},
    {key: "racing", steamTagId: 699, labelKey: "skipTagRacing"},
    {key: "shooter", steamTagId: 1774, labelKey: "skipTagShooter"},
    {key: "survival", steamTagId: 1662, labelKey: "skipTagSurvival"},
    {key: "mmo", steamTagId: 128, labelKey: "skipTagMmo"},
] as const satisfies readonly {key: string; steamTagId: number; labelKey: MessageKey}[];

export type SkipTag = typeof SKIP_TAGS[number]["key"];

// Steam's five content descriptors (nudity or sexual content, violence or gore, adult only, frequent
// nudity, general mature content); any other id is something else.
const MATURE_DESCRIPTOR_IDS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5]);

export interface SkipRules {
    // Only while Steam's API is granted too: the disclosure comes from there.
    aiDisclosed: boolean;
    mature: boolean;
    minPositivePercent: number | null;
    tags: readonly SkipTag[];
    hidden: readonly HiddenGame[];
}

export const NO_SKIP_RULES: SkipRules = {aiDisclosed: false, mature: false, minPositivePercent: null, tags: [], hidden: []};

export type SkipReason =
    | {rule: "hidden"}
    | {rule: "ai"}
    | {rule: "mature"}
    | {rule: "rating"}
    | {rule: "tag"; tag: SkipTag};

function isSkipTag(value: unknown): value is SkipTag {
    return SKIP_TAGS.some((tag) => tag.key === value);
}

export function readSkipRules(stored: Partial<Record<string, unknown>>, hasAiAccess: boolean): SkipRules {
    const tags = Array.isArray(stored[SKIP_TAGS_KEY]) ? stored[SKIP_TAGS_KEY].filter(isSkipTag) : [];
    const rating = stored[MIN_RATING_KEY];
    return {
        aiDisclosed: stored[SKIP_AI_KEY] === true && hasAiAccess,
        mature: stored[SKIP_MATURE_KEY] === true,
        minPositivePercent: typeof rating === "number" && Number.isFinite(rating) ? rating : null,
        tags: [...new Set(tags)],
        hidden: readHiddenGames(stored[HIDDEN_GAMES_KEY]),
    };
}

export function hasSkipRules(rules: SkipRules): boolean {
    return rules.aiDisclosed || rules.mature || rules.minPositivePercent !== null || rules.tags.length > 0;
}

function tagIdOn(platform: Platforms, tag: SkipTag): number | undefined {
    return platform === Platforms.Steam ? SKIP_TAGS.find((entry) => entry.key === tag)?.steamTagId : undefined;
}

// Only what the store said counts: a game it told nothing about is claimed.
export function skipReason(game: FreeGame, rules: SkipRules): SkipReason | null {
    if (isHiddenGame(game, rules.hidden)) return {rule: "hidden"};
    const traits = game.traits;
    if (!traits || game.claimed === true) return null;
    if (rules.aiDisclosed && traits.aiDisclosure === true) return {rule: "ai"};
    if (rules.mature && (traits.contentDescriptorIds ?? []).some((id) => MATURE_DESCRIPTOR_IDS.has(id))) return {rule: "mature"};
    if (rules.minPositivePercent !== null && traits.positivePercent !== undefined
        && !meetsPositiveThreshold(traits.positivePercent, rules.minPositivePercent)) return {rule: "rating"};
    const tagIds = traits.tagIds ?? [];
    const tag = rules.tags.find((key) => {
        const id = tagIdOn(game.platform, key);
        return id !== undefined && tagIds.includes(id);
    });
    return tag ? {rule: "tag", tag} : null;
}

// English, for the activity log and problem reports.
export function describeSkipReason(reason: SkipReason): string {
    switch (reason.rule) {
        case "hidden": return "hidden in the popup";
        case "ai": return "AI disclosure";
        case "mature": return "mature content";
        case "rating": return "rating";
        case "tag": return `tag ${reason.tag}`;
    }
}
