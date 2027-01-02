// @vitest-environment happy-dom
import {beforeEach, describe, expect, it} from "vitest";
import {readCatalogueLinks, readHorizonGames, redeemMetaGame} from "@/entrypoints/utils/metaGames.ts";

const urlOf = (slug: string) => `https://www.meta.com/en-gb/experiences/${slug}/123/`;
const card = (slug: string, title: string, state: string, kind = "App") =>
    `<div><a href="${urlOf(slug)}?x=1"><img src="https://img.test/${slug}.jpg"><span>Top seller</span></a><a href="${urlOf(slug)}?x=1">${title}</a><div>${kind}</div><span>${state}</span></div>`;
// A catalogue page's card, as seen on 2 Jan 2027: one link around everything.
const catalogueCard = (slug: string, title: string, state: string) =>
    `<div><a href="${urlOf(slug)}"><div><div><img src="https://img.test/${slug}.jpg"></div><div>Top rated</div></div><div><div>${title}</div><span><span>${state}</span><s>€13.99</s></span></div></a></div>`;
const seeAll = (id: number) => `<div><span>Heading</span><a href="https://www.meta.com/en-gb/experiences/section/${id}/">See all</a></div>`;
const read = () => readHorizonGames(document)?.map((g) => [g.title, g.claimed, g.link]);

beforeEach(() => {
    document.body.innerHTML = "";
});

describe("readHorizonGames", () => {
    it("reads every section's redeemable games, not the priced deals or the add-ons", () => {
        document.body.innerHTML = `<div><div>${card("gorn-2", "GORN 2", "Redeemed")}${card("kaiju", "Kaiju", "Redeem")}</div>
            <div>${seeAll(1)}${card("coaster", "Coaster", "Redeem")}</div>
            <div>${card("pack", "Pack", "Redeem", "Add-on • Requires Kaiju")}${card("deal", "Deal", "€7.99")}</div></div>`;
        expect(read()).toEqual([
            ["GORN 2", true, urlOf("gorn-2")],
            ["Kaiju", false, urlOf("kaiju")],
            ["Coaster", false, urlOf("coaster")],
        ]);
    });

    it("reads a catalogue page's cards, not its menu", () => {
        document.body.innerHTML = `<div><a href="https://www.meta.com/en-gb/experiences/view/77/">Games</a>
            <div>${catalogueCard("coaster", "Coaster", "Redeem")}${catalogueCard("ghost", "Ghost Town", "Redeemed")}</div></div>`;
        expect(read()).toEqual([["Coaster", false, urlOf("coaster")], ["Ghost Town", true, urlOf("ghost")]]);
    });

    it("is empty without a Redeem label, and null without cards", () => {
        document.body.innerHTML = `<div>${card("gorn-2", "GORN 2", "€19.99")}</div>`;
        expect(readHorizonGames(document)).toEqual([]);
        document.body.innerHTML = "<div>Something else</div>";
        expect(readHorizonGames(document)).toBeNull();
    });
});

describe("readCatalogueLinks", () => {
    it("leads to the sections with something to redeem, not to the deals or the menu's wishlist", () => {
        document.body.innerHTML = `<nav>${seeAll(3)}</nav><div><div>${seeAll(1)}${card("coaster", "Coaster", "Redeemed")}</div>
            <div>${seeAll(2)}${card("deal", "Deal", "€7.99")}</div></div>`;
        expect(readCatalogueLinks(document)).toEqual(["https://www.meta.com/en-gb/experiences/section/1/"]);
    });
});

describe("redeemMetaGame", () => {
    const related = `<a href="#"><span>Redeem</span></a>`;
    const onClick = (html: () => void) => document.querySelector('[role="button"]')!.addEventListener("click", html);

    it("presses the product's button, not a related card's label", async () => {
        document.body.innerHTML = `<div role="button"><span>Redeem</span></div>${related}`;
        onClick(() => { document.querySelector('[role="button"]')!.textContent = "Install"; });
        expect(await redeemMetaGame(document, 1000)).toBe("claimed");
    });

    it("reads an owned game, and a page with only related cards", async () => {
        document.body.innerHTML = `<div role="button">Install</div>${related}`;
        expect(await redeemMetaGame(document, 10)).toBe("owned");
        document.body.innerHTML = related;
        expect(await redeemMetaGame(document, 10)).toBe("failed");
    });

    it("never confirms a dialog that asks for money", async () => {
        let paid = false;
        document.body.innerHTML = `<div role="button">Redeem</div>`;
        onClick(() => {
            document.body.insertAdjacentHTML("beforeend", `<div role="dialog">Purchase for €19.99<button>Confirm</button></div>`);
            document.querySelector("button")!.addEventListener("click", () => { paid = true; });
        });
        expect(await redeemMetaGame(document, 1000)).toBe("failed");
        expect(paid).toBe(false);
    });
});
