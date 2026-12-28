import { describe, expect, it } from "vitest";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { filterValidClaimFreeGames, isAuthorizedMessage } from "@/entrypoints/utils/messageAuth.ts";

describe("isAuthorizedMessage", () => {
  it("allows popup-only actions from extension pages and rejects content script tabs", () => {
    expect(isAuthorizedMessage("claim", undefined, { url: "chrome-extension://id/popup.html" } as never)).toBe(true);
    expect(isAuthorizedMessage("claim", undefined, undefined)).toBe(true);
    expect(isAuthorizedMessage("claim", undefined, { tab: { id: 1 }, url: "https://store.epicgames.com/p/a" } as never)).toBe(false);
    expect(isAuthorizedMessage("claimListedGame", {}, { tab: { id: 1 }, url: "https://freebies.indiegala.com/" } as never)).toBe(false);
    expect(isAuthorizedMessage("updateActive", {}, { url: "https://evil.example/" } as never)).toBe(false);
  });

  it("enforces store origin on content-script actions", () => {
    expect(isAuthorizedMessage("epicClaimed", undefined, { tab: { id: 1 }, url: "https://store.epicgames.com/en-US/p/foo" } as never)).toBe(true);
    expect(isAuthorizedMessage("epicClaimed", undefined, { tab: { id: 1 }, url: "https://freebies.indiegala.com/foo" } as never)).toBe(false);

    expect(isAuthorizedMessage("reportHealth", { platform: Platforms.Steam }, { tab: { id: 2 }, url: "https://store.steampowered.com/app/10" } as never)).toBe(true);
    expect(isAuthorizedMessage("reportHealth", { platform: Platforms.Epic }, { tab: { id: 2 }, url: "https://store.steampowered.com/app/10" } as never)).toBe(false);

    expect(isAuthorizedMessage("claimFreeGames", {}, { tab: { id: 3 }, url: "https://www.gog.com/en/" } as never)).toBe(true);
    expect(isAuthorizedMessage("claimFreeGames", {}, { tab: { id: 3 }, url: "https://promo.legacygames.com/game-luna/" } as never)).toBe(false);
  });

  it("validates startRedeemTab and takeRedeemTask senders", () => {
    expect(isAuthorizedMessage("startRedeemTab", {}, { tab: { id: 5 }, url: "https://luna.amazon.de/claims/a/dp/b/details" } as never)).toBe(true);
    expect(isAuthorizedMessage("startRedeemTab", {}, { url: "moz-extension://id/popup.html" } as never)).toBe(true);
    expect(isAuthorizedMessage("startRedeemTab", {}, { tab: { id: 5 }, url: "https://www.gog.com/en/" } as never)).toBe(false);

    expect(isAuthorizedMessage("takeRedeemTask", { platform: "GOG" }, { tab: { id: 5 }, url: "https://www.gog.com/en/redeem" } as never)).toBe(true);
    expect(isAuthorizedMessage("takeRedeemTask", { platform: "Windows" }, { tab: { id: 5 }, url: "https://www.microsoft.com/store/purchase/buynowui/redeemnow" } as never)).toBe(true);
    expect(isAuthorizedMessage("takeRedeemTask", { platform: "Windows" }, { tab: { id: 5 }, url: "https://www.microsoft.com/store/purchase/buynowui/checkout" } as never)).toBe(false);
    expect(isAuthorizedMessage("takeRedeemTask", { platform: "Legacy" }, { tab: { id: 5 }, url: "https://promo.legacygames.com/x-luna/" } as never)).toBe(true);
    expect(isAuthorizedMessage("takeRedeemTask", { platform: "GOG" }, { url: "https://www.gog.com/en/redeem" } as never)).toBe(false);
  });

  it("rejects unknown actions and untrusted closeTab senders", () => {
    expect(isAuthorizedMessage("unknownAction", {}, undefined)).toBe(false);
    expect(isAuthorizedMessage("closeTab", undefined, { tab: { id: 1 }, url: "https://evil.example/" } as never)).toBe(false);
    expect(isAuthorizedMessage("closeTab", undefined, { tab: { id: 1 }, url: "https://store.steampowered.com/app/1" } as never)).toBe(true);
  });
});

describe("filterValidClaimFreeGames", () => {
  it("keeps valid games matching the sender platform and drops cross-store or unsafe URLs", () => {
    const validSteam = { title: "Game A", platform: Platforms.Steam, link: "https://store.steampowered.com/app/10", img: "" };
    const spoofedEpic = { title: "Game B", platform: Platforms.Epic, link: "https://store.epicgames.com/en-US/p/b", img: "" };
    const evilLink = { title: "Game C", platform: Platforms.Steam, link: "https://evil.example/app/10", img: "" };
    const badImg = { title: "Game D", platform: Platforms.Steam, link: "https://store.steampowered.com/app/11", img: "javascript:alert(1)" };

    expect(filterValidClaimFreeGames([validSteam, spoofedEpic, evilLink, badImg], "https://store.steampowered.com/search/"))
      .toEqual([validSteam]);
  });

  it("allows mixed valid platforms when no senderUrl is passed (unit tests)", () => {
    const steam = { title: "S", platform: Platforms.Steam, link: "https://store.steampowered.com/app/1", img: "" };
    const gog = { title: "G", platform: Platforms.GOG, link: "https://www.gog.com/en/game/g", img: "/icon/128.png" };
    const evil = { title: "E", platform: Platforms.GOG, link: "javascript:alert(1)", img: "" };

    expect(filterValidClaimFreeGames([steam, gog, evil], undefined)).toEqual([steam, gog]);
  });
});
