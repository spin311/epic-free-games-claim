import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLinksInTabs } from "./androidLinks";

describe("openLinksInTabs", () => {
    let openTab: ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>>;
    let close: ReturnType<typeof vi.fn<() => void>>;
    let stop: () => void;

    beforeEach(() => {
        openTab = vi.fn(async () => undefined);
        close = vi.fn();
        stop = openLinksInTabs(document, openTab, close);
    });

    afterEach(() => {
        stop();
        document.body.innerHTML = "";
    });

    function link(html: string): HTMLElement {
        document.body.innerHTML = html;
        return document.body.firstElementChild as HTMLElement;
    }

    // Reads whether the handler took the click, then stops happy-dom from following the link.
    function click(target: Element): { defaultPrevented: boolean } {
        let defaultPrevented = false;
        const record = (event: Event): void => {
            defaultPrevented = event.defaultPrevented;
            event.preventDefault();
        };
        window.addEventListener("click", record, { once: true });
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        window.removeEventListener("click", record);
        return { defaultPrevented };
    }

    it("opens a new-tab link in a tab, then closes the popup", async () => {
        const anchor = link('<a href="https://store.steampowered.com/login/" target="_blank">Log in</a>');

        const event = click(anchor);

        expect(event.defaultPrevented).toBe(true);
        expect(openTab).toHaveBeenCalledExactlyOnceWith("https://store.steampowered.com/login/");
        await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    });

    it("handles a click on an element inside the link", () => {
        const anchor = link('<a href="https://www.gog.com/" target="_blank"><div><span>Title</span></div></a>');

        const event = click(anchor.querySelector("span")!);

        expect(event.defaultPrevented).toBe(true);
        expect(openTab).toHaveBeenCalledExactlyOnceWith("https://www.gog.com/");
    });

    it("handles a click on an icon inside the link", () => {
        const anchor = link('<a href="https://svitspindler.com/donate" target="_blank">Donate</a>');
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        svg.appendChild(path);
        anchor.prepend(svg);

        const event = click(path);

        expect(event.defaultPrevented).toBe(true);
        expect(openTab).toHaveBeenCalledExactlyOnceWith("https://svitspindler.com/donate");
    });

    it("leaves a link that opens in the same page alone", () => {
        const anchor = link('<a href="https://www.gog.com/">Same page</a>');

        const event = click(anchor);

        expect(event.defaultPrevented).toBe(false);
        expect(openTab).not.toHaveBeenCalled();
    });

    it("leaves a click another handler already took alone", () => {
        const anchor = link('<a href="https://www.gog.com/" target="_blank">Taken</a>');
        anchor.addEventListener("click", (event) => event.preventDefault());

        click(anchor);

        expect(openTab).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
    });

    it.each([
        ["mailto:someone@example.com"],
        ["javascript:void(0)"],
    ])("leaves a %s link alone", (href) => {
        const anchor = link(`<a href="${href}" target="_blank">Other</a>`);

        const event = click(anchor);

        expect(event.defaultPrevented).toBe(false);
        expect(openTab).not.toHaveBeenCalled();
    });

    it("keeps the popup open when the tab could not be opened", async () => {
        openTab.mockRejectedValueOnce(new Error("no tabs"));
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const anchor = link('<a href="https://www.gog.com/" target="_blank">GOG</a>');

        click(anchor);

        await vi.waitFor(() => expect(errors).toHaveBeenCalled());
        expect(close).not.toHaveBeenCalled();
        errors.mockRestore();
    });

    it("stops listening once stopped", () => {
        stop();
        const anchor = link('<a href="https://www.gog.com/" target="_blank">GOG</a>');

        click(anchor);

        expect(openTab).not.toHaveBeenCalled();
    });
});
