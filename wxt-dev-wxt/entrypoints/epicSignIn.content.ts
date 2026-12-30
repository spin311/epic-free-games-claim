import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import { runEpicSignInPage } from "@/entrypoints/utils/epicAccountSelect.ts";
import { wait } from "@/entrypoints/utils/helpers.ts";
import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun.ts";
import { runtimeContentScriptOptions } from "@/entrypoints/utils/runtimeContentScripts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions("epicSignIn");

// Acts only in the tab the background opened to sign in; in the user's own it notes which account they pick.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main() {
        if (!oncePerPageRun("_myEpicSignInContentScriptInjected" as keyof Window)) return;
        runEpicSignInPage({
            doc: document,
            path: location.pathname,
            isSignInTab: async () => (await browser.runtime.sendMessage({ target: "background", action: "epicSignInTask" })) === true,
            report: async (outcome) => {
                await browser.runtime.sendMessage({ target: "background", action: "epicSignInResult", data: { outcome } });
            },
            otherAccount: () => browser.runtime.sendMessage({ target: "background", action: "epicOtherAccountChosen" }),
            wait,
        }).catch((e: unknown) => console.error("[epicSignIn] failed:", e));
    },
});
