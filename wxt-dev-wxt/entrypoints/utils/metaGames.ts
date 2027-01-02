import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {realClick, wait} from "@/entrypoints/utils/helpers.ts";

// The games a Horizon+ subscription includes: the month's, redeemable only in their month, and the catalogues'.

export const META_GAMES_KEY = "metaGames";
export const META_LAST_CHECK_KEY = "metaLastCheck";
// The labels are read in English: the site redirects to the visitor's own English locale.
export const META_URL = "https://www.meta.com/en-gb/experiences/meta-horizon-plus/";

const PRODUCT_PATH = /\/experiences\/(?!section\/|view\/)[^/]+\/\d+\/?$/;
const SECTION_PATH = /\/experiences\/section\/\d+\/?$/;
// A dialog that says any of this is never confirmed.
const PAID_DIALOG = /\b(buy|purchase|pay|payment|checkout|place order|subscribe|upgrade)\b/i;
const CONFIRM_LABEL = /^(redeem|confirm)$/i;
const POLL_MS = 500;
const PAGE_TIMEOUT_MS = 20_000;

const textOf = (element: Element) => (element.textContent ?? "").trim();
const leaves = (root: ParentNode) => [...root.querySelectorAll("*")].filter((element) => element.children.length === 0);

function productLinks(root: Element): HTMLAnchorElement[] {
    return [...root.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((link) => PRODUCT_PATH.test(pathOf(link)));
}

const pathOf = (link: HTMLAnchorElement) => new URL(link.href).pathname;
const isState = (text: string) => /^redeem(ed)?$/i.test(text);

// A "Horizon+" card links its image and title apart; a catalogue card is one link around both. The image's
// block can hold a badge ("Top seller"), never the title.
function readTitle(card: Element, links: HTMLAnchorElement[]): string | undefined {
    const titleLink = links.filter((link) => link.children.length === 0).map(textOf).find(Boolean);
    if (titleLink) return titleLink;
    return [...links[0].children].filter((block) => !block.querySelector("img")).flatMap(leaves).map(textOf).find(Boolean);
}

// The games a subscriber redeems at no cost: a deal's card shows a price instead of "Redeem" or "Redeemed", as
// every card should when signed out or without the subscription. Add-ons are left out. Null while the page shows
// no cards: not loaded yet, or changed.
export function readHorizonGames(doc: Document): FreeGame[] | null {
    const anchors = productLinks(doc.body);
    if (anchors.length === 0) return null;
    const games = new Map<string, FreeGame>();
    for (const anchor of anchors) {
        let card: Element = anchor;
        while (card.parentElement && card.parentElement !== doc.body
        && new Set(productLinks(card.parentElement).map(pathOf)).size === 1) {
            card = card.parentElement;
        }
        const texts = leaves(card).map(textOf);
        const state = texts.find(isState)?.toLowerCase();
        const title = state && readTitle(card, card === anchor ? [anchor] : productLinks(card));
        if (!title || texts.some((text) => /^add-on\b/i.test(text))) continue;
        const link = new URL(anchor.href);
        link.search = "";
        games.set(link.pathname, {
            title,
            platform: Platforms.Meta,
            link: link.href,
            img: card.querySelector("img")?.src ?? "",
            claimed: state === "redeemed",
        });
    }
    return [...games.values()];
}

// The "See all" pages of the sections with something to redeem: the Horizon+ page shows three games of each.
// shortcut: such a page loads about 24 cards until scrolled, unredeemed first, so a longer backlog takes several
// days. Scroll it if Meta changes that order.
export function readCatalogueLinks(doc: Document): string[] {
    const sectionLinks = (root: ParentNode) =>
        [...root.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((link) => SECTION_PATH.test(pathOf(link)));
    return [...new Set(sectionLinks(doc).filter((link) => {
        let section: Element | null = link;
        while (section && productLinks(section).length === 0) section = section.parentElement;
        // The menu's Wishlist has the same kind of address, but no games of its own: its block is the whole page.
        return section !== null && sectionLinks(section).length === 1 && leaves(section).some((element) => isState(textOf(element)));
    }).map((link) => link.href))];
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
