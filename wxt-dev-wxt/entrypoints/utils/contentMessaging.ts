import { browser } from "wxt/browser";
import { MessageRequest } from "@/entrypoints/types/messageRequest.ts";

export function onClaimMessage(handlers: {
    // Optional: Epic lists its games from the background only.
    getFreeGames?: () => void | Promise<void>;
    claimGames: () => void | Promise<void>;
}): void {
    browser.runtime.onMessage.addListener((request: MessageRequest) => {
        if (request.target !== "content") return;
        if (request.action === "getFreeGames") {
            void handlers.getFreeGames?.();
        } else if (request.action === "claimGames") {
            void handlers.claimGames();
        }
    });
}

// Tabs open in the background and pile up unless closed. Call this only when nothing further
// needs the tab, never after redirecting to a page the user must act on (GOG's redeem-code page,
// an account-linking redirect).
export async function closeCurrentTab(): Promise<void> {
    await browser.runtime.sendMessage({ target: "background", action: "closeTab" });
}
