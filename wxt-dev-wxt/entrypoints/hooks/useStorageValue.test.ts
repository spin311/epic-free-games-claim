import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {act, createElement} from "react";
import {createRoot, type Root} from "react-dom/client";
import {fakeBrowser} from "wxt/testing";
import {storage} from "#imports";
import {useStorageValue} from "./useStorage";

function pending<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return {promise, resolve};
}

function Reading({itemKey}: {itemKey: string}) {
    const value = useStorageValue<string>(itemKey);
    return createElement("output", null, value ?? "unset");
}

describe("useStorageValue subscription ordering", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        fakeBrowser.reset();
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    async function render(itemKey = "observed") {
        await act(async () => root.render(createElement(Reading, {itemKey})));
    }

    it("uses the initial value when no newer storage event arrives", async () => {
        await fakeBrowser.storage.local.set({observed: "initial"});
        await render();
        expect(container.textContent).toBe("initial");
    });

    it("keeps a newer event when an older initial read resolves later", async () => {
        const first = pending<string | null>();
        vi.spyOn(storage, "getItem").mockReturnValueOnce(first.promise);
        await render();
        await act(async () => { await fakeBrowser.storage.local.set({observed: "new confirmation"}); });
        expect(container.textContent).toBe("new confirmation");

        await act(async () => first.resolve("old listing"));
        expect(container.textContent).toBe("new confirmation");
    });

    it("keeps a removal event when the initial read still contains the removed value", async () => {
        await fakeBrowser.storage.local.set({observed: "skipped"});
        const first = pending<string | null>();
        vi.spyOn(storage, "getItem").mockReturnValueOnce(first.promise);
        await render();
        await act(async () => { await fakeBrowser.storage.local.remove("observed"); });
        expect(container.textContent).toBe("unset");

        await act(async () => first.resolve("skipped"));
        expect(container.textContent).toBe("unset");
    });

    it("ignores an old key's late read after subscribing to another key", async () => {
        await fakeBrowser.storage.local.set({second: "current key"});
        const first = pending<string | null>();
        vi.spyOn(storage, "getItem").mockReturnValueOnce(first.promise);
        await render("first");
        await render("second");
        expect(container.textContent).toBe("current key");

        await act(async () => first.resolve("previous key"));
        expect(container.textContent).toBe("current key");
        await act(async () => { await fakeBrowser.storage.local.set({first: "late event"}); });
        expect(container.textContent).toBe("current key");
    });
});
