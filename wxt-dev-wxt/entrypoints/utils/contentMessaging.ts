import { browser } from "wxt/browser";
import { MessageRequest } from "@/entrypoints/types/messageRequest.ts";

export function onClaimMessage(handlers: {
    // Optional: Epic lists its games from the background only.
    getFreeGames?: () => void | Promise<void>;
    // `data` narrows the claim: the Android app sends the picked Prime Gaming titles.
    claimGames: (data?: unknown) => void | Promise<void>;
}): void {
    browser.runtime.onMessage.addListener((request: MessageRequest) => {
        if (request.target !== "content") return;
        if (request.action === "getFreeGames") {
            void handlers.getFreeGames?.();
        } else if (request.action === "claimGames") {
            void handlers.claimGames(request.data);
        }
    });
}

// Only when nothing further needs the tab: never on a page the user still has to act on (GOG's
// redeem-code page, an account-linking redirect).
export async function closeCurrentTab(): Promise<void> {
    await browser.runtime.sendMessage({ target: "background", action: "closeTab" });
}
