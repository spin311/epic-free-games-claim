import { describe, expect, it } from "vitest";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import {
  isAllowedGameImage,
  isAllowedRedeemUrl,
  isAllowedStoreUrl,
  isExtensionPageUrl,
  safeHttpsUrl,
  storePlatformForUrl,
} from "@/entrypoints/utils/safeUrl.ts";

describe("safeHttpsUrl", () => {
  it("accepts valid https URLs", () => {
    expect(safeHttpsUrl("https://store.epicgames.com/en-US/p/foo")).toBe("https://store.epicgames.com/en-US/p/foo");
    expect(safeHttpsUrl("  https://www.gog.com/en/redeem  ")).toBe("https://www.gog.com/en/redeem");
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "http://store.steampowered.com/",
    "file:///etc/passwd",
    "chrome-extension://abcdef/popup.html",
    "",
    "   ",
    null,
    undefined,
    42,
  ])("rejects %j", (url) => {
    expect(safeHttpsUrl(url)).toBeNull();
  });
});

describe("isExtensionPageUrl", () => {
  it("recognizes browser extension page origins", () => {
    expect(isExtensionPageUrl("chrome-extension://abcdef/popup.html")).toBe(true);
    expect(isExtensionPageUrl("moz-extension://1234-5678/popup.html")).toBe(true);
    expect(isExtensionPageUrl("safari-web-extension://1234/popup.html")).toBe(true);
  });

  it("rejects web and invalid URLs", () => {
    expect(isExtensionPageUrl("https://store.epicgames.com/")).toBe(false);
    expect(isExtensionPageUrl(undefined)).toBe(false);
    expect(isExtensionPageUrl("not-a-url")).toBe(false);
  });
});

describe("isAllowedStoreUrl", () => {
  it("accepts store URLs for their platform and regional Luna hosts", () => {
    expect(isAllowedStoreUrl("https://store.epicgames.com/en-US/p/game", Platforms.Epic)).toBe(true);
    expect(isAllowedStoreUrl("https://store.steampowered.com/app/123", Platforms.Steam)).toBe(true);
    expect(isAllowedStoreUrl("https://www.fab.com/listings/123", Platforms.Fab)).toBe(true);
    expect(isAllowedStoreUrl("https://www.gog.com/en/game/foo", Platforms.GOG)).toBe(true);
    expect(isAllowedStoreUrl("https://freebies.indiegala.com/leaper", Platforms.IndieGala)).toBe(true);
    expect(isAllowedStoreUrl("https://www.indiegala.com/library", Platforms.IndieGala)).toBe(true);
    expect(isAllowedStoreUrl("https://luna.amazon.de/claims/home", Platforms.PrimeGaming)).toBe(true);
    expect(isAllowedStoreUrl("https://gaming.amazon.com/home", Platforms.PrimeGaming)).toBe(true);
  });

  it("rejects cross-platform, off-origin, and non-https URLs", () => {
    expect(isAllowedStoreUrl("https://evil.example/p/game", Platforms.Epic)).toBe(false);
    expect(isAllowedStoreUrl("https://www.gog.com/en/game/foo", Platforms.Epic)).toBe(false);
    expect(isAllowedStoreUrl("http://store.epicgames.com/en-US/p/game", Platforms.Epic)).toBe(false);
    expect(isAllowedStoreUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("isAllowedRedeemUrl", () => {
  it("accepts store redeem URLs and Prime Gaming fallback details URLs", () => {
    expect(isAllowedRedeemUrl("https://www.gog.com/en/redeem", "GOG")).toBe(true);
    expect(isAllowedRedeemUrl("https://luna.amazon.co.uk/claims/foo/dp/bar/details", "GOG")).toBe(true);
    expect(isAllowedRedeemUrl("https://account.microsoft.com/billing/redeem", "Windows")).toBe(true);
    expect(isAllowedRedeemUrl("https://promo.legacygames.com/game-luna/", "Legacy")).toBe(true);
    expect(isAllowedRedeemUrl("https://store.steampowered.com/account/registerkey?key=A", "Steam")).toBe(true);
    expect(isAllowedRedeemUrl("https://www.indiegala.com/gift-bundle/abc", "IndieGala")).toBe(true);
  });

  it("rejects untrusted or mismatched redeem URLs", () => {
    expect(isAllowedRedeemUrl("javascript:alert(1)", "GOG")).toBe(false);
    expect(isAllowedRedeemUrl("https://evil.example/redeem", "GOG")).toBe(false);
    expect(isAllowedRedeemUrl("https://www.gog.com/en/redeem", "Windows")).toBe(false);
  });
});

describe("isAllowedGameImage", () => {
  it("accepts empty strings, local icon paths, and https URLs", () => {
    expect(isAllowedGameImage("")).toBe(true);
    expect(isAllowedGameImage("/icon/128.png")).toBe(true);
    expect(isAllowedGameImage("https://cdn.example.com/img.png")).toBe(true);
  });

  it("rejects traversal, javascript, and http image URLs", () => {
    expect(isAllowedGameImage("/icon/../secret.png")).toBe(false);
    expect(isAllowedGameImage("javascript:alert(1)")).toBe(false);
    expect(isAllowedGameImage("http://cdn.example.com/img.png")).toBe(false);
  });
});

describe("storePlatformForUrl", () => {
  it("maps allowed store URLs to their platform", () => {
    expect(storePlatformForUrl("https://store.epicgames.com/en-US/p/a")).toBe(Platforms.Epic);
    expect(storePlatformForUrl("https://luna.amazon.fr/claims/home")).toBe(Platforms.PrimeGaming);
    expect(storePlatformForUrl("https://evil.example/")).toBeNull();
  });
});
