import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { realClick } from "@/entrypoints/utils/helpers.ts";

// Epic keeps some sign-ins only until the browser closes: its EPIC_SESSION_AP cookie is then a session cookie,
// while the account stays remembered for 13 months. Its sign-in page shows "Welcome back", and a click on the
// account signs in again without a password (#567, read live Dec 30 2026).
export const EPIC_ACCOUNT_SELECT_KEY = "epicAccountSelect";
// The account the user last clicked on that page: the one to select when Epic remembers several.
export const EPIC_CHOSEN_ACCOUNT_KEY = "epicChosenAccount";
// Set when the user signs out themself, until they sign in again.
export const EPIC_USER_SIGNED_OUT_KEY = "epicUserSignedOut";
export const EPIC_SELECT_FAILED_AT_KEY = "epicSelectFailedAt";

const EPIC_SELECT_OUTCOMES = ["selected", "severalAccounts", "noAccount", "needsUser"] as const;
export type EpicSelectOutcome = typeof EPIC_SELECT_OUTCOMES[number];

export function parseEpicSelectOutcome(value: unknown): EpicSelectOutcome | null {
    return EPIC_SELECT_OUTCOMES.find((outcome) => outcome === value) ?? null;
}

export type AccountCard = { accountId: string; element: HTMLElement };

const CARD_SELECTOR = '[role="button"][id^="account-"]';
const POLL_INTERVAL_MS = 250;
// A background tab's timers fire once a second, so these count polls, not time.
const CARDS_MAX_POLLS = 40;
const LEAVE_MAX_POLLS = 60;

function accountIdOf(card: Element): string {
    return card.id.slice("account-".length);
}

export function readAccountCards(doc: Document): AccountCard[] {
    return Array.from(doc.querySelectorAll<HTMLElement>(CARD_SELECTOR))
        .map((element) => ({ accountId: accountIdOf(element), element }));
}

// Never a guess: the wrong account would get the games.
export function pickAccountCard(cards: readonly AccountCard[], chosenId: unknown): AccountCard | null {
    if (typeof chosenId === "string") return cards.find((card) => card.accountId === chosenId) ?? null;
    return cards.length === 1 ? cards[0] : null;
}

type SignInPage = {
    doc: Document;
    path: string;
    isSignInTab: () => Promise<boolean>;
    report: (outcome: EpicSelectOutcome) => Promise<void>;
    wait: (ms: number) => Promise<unknown>;
    // The script's own click is no choice of the user's.
    isUserClick?: (event: Event) => boolean;
};

export async function runEpicSignInPage({ doc, path, isSignInTab, report, wait, isUserClick = (event) => event.isTrusted }: SignInPage): Promise<void> {
    if ((await getStorageItem<boolean>(EPIC_ACCOUNT_SELECT_KEY)) !== true) return;
    if (/^\/id\/logout(\/|$)/.test(path)) {
        await setStorageItem(EPIC_USER_SIGNED_OUT_KEY, true);
        return;
    }
    rememberUserChoice(doc, isUserClick);
    if (!(await isSignInTab())) return;

    const cards = await waitForAccountCards(doc, wait);
    if (cards.length === 0) return report("noAccount");
    const card = pickAccountCard(cards, await getStorageItem<string>(EPIC_CHOSEN_ACCOUNT_KEY));
    if (!card) return report("severalAccounts");
    await report("selected");
    realClick(card.element);
    // Epic leaves for the store within seconds, which ends this script.
    for (let poll = 0; poll < LEAVE_MAX_POLLS; poll++) await wait(POLL_INTERVAL_MS);
    await report("needsUser");
}

function rememberUserChoice(doc: Document, isUserClick: (event: Event) => boolean): void {
    doc.addEventListener("click", (event) => {
        if (!isUserClick(event) || !(event.target instanceof Element)) return;
        const card = event.target.closest(CARD_SELECTOR);
        const isOther = event.target.closest("#use-different-account") !== null;
        if (!card && !isOther) return;
        saveUserChoice(card ? accountIdOf(card) : null)
            .catch((e: unknown) => console.error("Saving the chosen Epic account failed:", e));
    }, true);
}

// Asked again at the click: the switch may have gone off while the page was open.
async function saveUserChoice(accountId: string | null): Promise<void> {
    if ((await getStorageItem<boolean>(EPIC_ACCOUNT_SELECT_KEY)) === true) await setStorageItem(EPIC_CHOSEN_ACCOUNT_KEY, accountId);
}

// Two equal reads, so a list still rendering isn't taken for its first account alone.
async function waitForAccountCards(doc: Document, wait: SignInPage["wait"]): Promise<AccountCard[]> {
    let previous = "";
    for (let poll = 0; poll < CARDS_MAX_POLLS; poll++) {
        const cards = readAccountCards(doc);
        const key = cards.map((card) => card.accountId).join();
        if (key !== "" && key === previous) return cards;
        previous = key;
        await wait(POLL_INTERVAL_MS);
    }
    return [];
}
