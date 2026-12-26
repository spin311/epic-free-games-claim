import {useCallback, useEffect, useState} from "react";
import {browser} from '#imports';
import {getStorageItems} from "@/entrypoints/hooks/useStorage.ts";
import {REVIEW_PROMPT_ANSWERED_AT_KEY, REVIEW_PROMPT_KEY} from "@/entrypoints/utils/reviewPrompt.ts";
import {
    choosePrompt,
    dateOldSponsorAnswer,
    notePromptShown,
    PROMPT_FIRST_SHOWN_KEY,
    SPONSOR_PROMPT_ANSWERED_AT_KEY,
    SPONSOR_PROMPT_CLAIMED_KEY,
    SPONSOR_PROMPT_KEY,
    type PromptChoice,
} from "@/entrypoints/utils/sponsorPrompt.ts";
import {WELCOME_PENDING_KEY} from "@/entrypoints/utils/welcome.ts";
import {WHATS_NEW_SEEN_KEY} from "@/entrypoints/utils/whatsNew.ts";

export interface PromptChoiceState {
    // undefined until storage has been read, so no card flashes in and out.
    choice: PromptChoice | undefined;
    claimedCount: number;
    // Hides the card after an answer without re-deciding.
    answered: () => void;
}

export function usePromptChoice(): PromptChoiceState {
    const [choice, setChoice] = useState<PromptChoice | undefined>(undefined);
    const [claimedCount, setClaimedCount] = useState(0);

    useEffect(() => {
        void getStorageItems(["counter", REVIEW_PROMPT_KEY, REVIEW_PROMPT_ANSWERED_AT_KEY, SPONSOR_PROMPT_KEY,
            SPONSOR_PROMPT_ANSWERED_AT_KEY, SPONSOR_PROMPT_CLAIMED_KEY, PROMPT_FIRST_SHOWN_KEY, WHATS_NEW_SEEN_KEY, WELCOME_PENDING_KEY])
            .then((stored) => {
                const count = typeof stored.counter === "number" ? stored.counter : 0;
                setClaimedCount(count);
                const chosen = choosePrompt({
                    claimedCount: count,
                    reviewAnswer: stored[REVIEW_PROMPT_KEY],
                    reviewAnsweredAt: stored[REVIEW_PROMPT_ANSWERED_AT_KEY],
                    sponsorAnswer: stored[SPONSOR_PROMPT_KEY],
                    sponsorAnsweredAt: stored[SPONSOR_PROMPT_ANSWERED_AT_KEY],
                    sponsorClaimed: stored[SPONSOR_PROMPT_CLAIMED_KEY],
                    firstShown: stored[PROMPT_FIRST_SHOWN_KEY],
                    whatsNewSeen: stored[WHATS_NEW_SEEN_KEY],
                    welcomePending: stored[WELCOME_PENDING_KEY],
                    now: Date.now(),
                    env: {isFirefox: import.meta.env.FIREFOX === true, extensionId: browser.runtime.id},
                });
                setChoice(chosen);
                Promise.all([
                    notePromptShown(chosen, stored[PROMPT_FIRST_SHOWN_KEY], count),
                    dateOldSponsorAnswer(stored[SPONSOR_PROMPT_KEY], stored[SPONSOR_PROMPT_ANSWERED_AT_KEY], count),
                ]).catch((error) => console.error("Could not store when the card was shown", error));
            })
            .catch(() => setChoice(null));
    }, []);

    const answered = useCallback(() => setChoice(null), []);
    return {choice, claimedCount, answered};
}
