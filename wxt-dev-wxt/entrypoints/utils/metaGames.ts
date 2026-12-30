import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {realClick, wait} from "@/entrypoints/utils/helpers.ts";

// The Horizon+ subscription's monthly games, redeemable only in their month. Not the catalogue, which a
// subscriber plays without redeeming for as long as a title is in it.

export const META_GAMES_KEY = "metaGames";
export const META_LAST_CHECK_KEY = "metaLastCheck";
// The labels are read in English: the site redirects to the visitor's own English locale.
export const META_URL = "https://www.meta.com/en-gb/experiences/meta-horizon-plus/";

const PRODUCT_PATH = /\/experiences\/[^/]+\/\d+\/?$/;
const HEADING = "monthly games";
// A dialog that says any of this is never confirmed.
const PAID_DIALOG = /\b(buy|purchase|pay|payment|checkout|place order|subscribe|upgrade)\b/i;
const CONFIRM_LABEL = /^(redeem|confirm)$/i;
const POLL_MS = 500;
const PAGE_TIMEOUT_MS = 20_000;

const textOf = (element: Element) => (element.textContent ?? "").trim();
const leaves = (root: ParentNode) => [...root.querySelectorAll("*")].filter((element) => element.children.length === 0);

function productLinks(root: Element): HTMLAnchorElement[] {
    return [...root.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((link) => PRODUCT_PATH.test(new URL(link.href).pathname));
}

// Null while the section isn't on the page: not loaded yet, or the page changed. `claimed` stays unset when
// a card says neither "Redeem" nor "Redeemed" (signed out, or no subscription).
export function readMonthlyGames(doc: Document): FreeGame[] | null {
    let section: Element | null = leaves(doc.body).find((element) => textOf(element).toLowerCase() === HEADING) ?? null;
    // The first ancestor with a product link holds the monthly cards only.
    while (section && productLinks(section).length === 0) section = section.parentElement;
    if (!section || section === doc.body) return null;

    const games = new Map<string, FreeGame>();
    for (const anchor of productLinks(section)) {
        const link = new URL(anchor.href);
        link.search = "";
        // A card can have several links (image, title): read the whole card around them.
        let card: Element = anchor;
        while (card.parentElement && card.parentElement !== section
        && new Set(productLinks(card.parentElement).map((other) => new URL(other.href).pathname)).size === 1) {
            card = card.parentElement;
        }
        const texts = leaves(card).map(textOf).filter(Boolean);
        // The title is a link of its own; the image's link holds only a badge ("Top seller").
        const title = productLinks(card).filter((other) => other.children.length === 0).map(textOf).find(Boolean);
        if (!title) continue;
        const state = texts.find((text) => /^redeem(ed)?$/i.test(text))?.toLowerCase();
        games.set(link.pathname, {
            title,
            platform: Platforms.Meta,
            link: link.href,
            img: card.querySelector("img")?.src ?? "",
            ...(state && {claimed: state === "redeemed"}),
        });
    }
    return [...games.values()];
}

// A real button only: related games further down carry "Redeem" labels inside links.
function findButton(root: ParentNode, label: RegExp): HTMLElement | null {
    const buttons = [...root.querySelectorAll<HTMLElement>('button, [role="button"]')];
    return buttons.find((button) => label.test(textOf(button))) ?? null;
}

// "owned": Meta shows "Install" instead of "Redeem". "failed": no button, or "Install" never came.
export type MetaClaimOutcome = "claimed" | "owned" | "failed";

export async function redeemMetaGame(doc: Document, timeoutMs: number = PAGE_TIMEOUT_MS): Promise<MetaClaimOutcome> {
    const poll = async <T>(read: () => T | null): Promise<T | null> => {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
            const value = read();
            if (value !== null || Date.now() >= deadline) return value;
            await wait(POLL_MS);
        }
    };

    const button = await poll(() => findButton(doc, /^redeem$/i) ?? findButton(doc, /^install$/i));
    if (!button) return "failed";
    if (/^install$/i.test(textOf(button))) return "owned";
    await realClick(button);

    const confirmed = new Set<Element>();
    const installed = await poll(() => {
        const dialog = doc.querySelector('[role="dialog"]');
        if (dialog && !PAID_DIALOG.test(textOf(dialog))) {
            const confirm = findButton(dialog, CONFIRM_LABEL);
            if (confirm && !confirmed.has(confirm)) {
                confirmed.add(confirm);
                confirm.click();
            }
        }
        return findButton(doc, /^install$/i);
    });
    return installed ? "claimed" : "failed";
}
