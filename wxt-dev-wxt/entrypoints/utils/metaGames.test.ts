// @vitest-environment happy-dom
import {beforeEach, describe, expect, it} from "vitest";
import {readMonthlyGames, redeemMetaGame} from "@/entrypoints/utils/metaGames.ts";

const card = (slug: string, title: string, state: string) => {
    const href = `https://www.meta.com/en-gb/experiences/${slug}/123/?x=1`;
    return `<div><a href="${href}"><img src="https://img.test/${slug}.jpg"><span>Top seller</span></a><a href="${href}">${title}</a><div>App <b></b></div><span>${state}</span></div>`;
};
const page = (cards: string) =>
    `<div><div><div><span>Monthly games</span></div><div>${cards}</div></div><div>${card("catalogue", "Catalogue", "Redeem")}</div></div>`;

beforeEach(() => {
    document.body.innerHTML = "";
});

describe("readMonthlyGames", () => {
    it("reads the monthly cards only, with what is left to redeem", () => {
        document.body.innerHTML = page(card("gorn-2", "GORN 2", "Redeemed") + card("kaiju", "Kaiju", "Redeem"));
        expect(readMonthlyGames(document)?.map((g) => [g.title, g.claimed, g.link])).toEqual([
            ["GORN 2", true, "https://www.meta.com/en-gb/experiences/gorn-2/123/"],
            ["Kaiju", false, "https://www.meta.com/en-gb/experiences/kaiju/123/"],
        ]);
    });

    it("leaves claimed unset without a Redeem label, and is null without the section", () => {
        document.body.innerHTML = page(card("gorn-2", "GORN 2", "€19.99"));
        expect(readMonthlyGames(document)?.[0].claimed).toBeUndefined();
        document.body.innerHTML = "<div>Something else</div>";
        expect(readMonthlyGames(document)).toBeNull();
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
