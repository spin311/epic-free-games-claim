import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {act, createElement} from "react";
import {createRoot, type Root} from "react-dom/client";
import {fakeBrowser} from "wxt/testing";
import {storage} from "#imports";
import {useStorage} from "./useStorage";

function pending<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return {promise, resolve};
}

function Setting({itemKey}: {itemKey: string}) {
    const [enabled, setEnabled] = useStorage<boolean>(itemKey, true);
    return createElement("button", {onClick: () => setEnabled((previous) => !previous)}, String(enabled));
}

describe("useStorage user edits and external updates", () => {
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

    async function render(itemKey = "active") {
        await act(async () => root.render(createElement(Setting, {itemKey})));
    }

    async function toggle() {
        await act(async () => container.querySelector("button")!.click());
    }

    it("reads saved settings without writing their snapshot back", async () => {
        await fakeBrowser.storage.local.set({active: false});
        const writes = vi.spyOn(storage, "setItem");
        await render();
        expect(container.textContent).toBe("false");
        expect(writes).not.toHaveBeenCalled();
    });

    it("does not persist a default merely because the popup opens", async () => {
        await render();
        expect(container.textContent).toBe("true");
        expect((await fakeBrowser.storage.local.get("active")).active).toBeUndefined();
    });

    it("keeps and saves a user edit made before the initial read resolves", async () => {
        const first = pending<boolean | null>();
        vi.spyOn(storage, "getItem").mockReturnValueOnce(first.promise);
        await render();
        await toggle();
        expect(container.textContent).toBe("false");
        expect((await fakeBrowser.storage.local.get("active")).active).toBe(false);
        await act(async () => first.resolve(true));
        expect(container.textContent).toBe("false");
        expect((await fakeBrowser.storage.local.get("active")).active).toBe(false);
    });

    it("tracks background changes and removals without writing them back", async () => {
        await render();
        const writes = vi.spyOn(storage, "setItem");
        await act(async () => { await fakeBrowser.storage.local.set({active: false}); });
        expect(container.textContent).toBe("false");
        await act(async () => { await fakeBrowser.storage.local.remove("active"); });
        expect(container.textContent).toBe("true");
        expect(writes).not.toHaveBeenCalled();
    });

    it("keeps a newer background event ahead of a stale initial read", async () => {
        const first = pending<boolean | null>();
        vi.spyOn(storage, "getItem").mockReturnValueOnce(first.promise);
        await render();
        await act(async () => { await fakeBrowser.storage.local.set({active: false}); });
        await act(async () => first.resolve(true));
        expect(container.textContent).toBe("false");
    });

    it("switches keys without copying the previous setting into the new key", async () => {
        await fakeBrowser.storage.local.set({active: false, second: true});
        await render();
        const writes = vi.spyOn(storage, "setItem");
        await render("second");
        expect(container.textContent).toBe("true");
        expect((await fakeBrowser.storage.local.get("second")).second).toBe(true);
        expect(writes).not.toHaveBeenCalled();
    });

    it("ignores the previous key's read after a key change", async () => {
        const first = pending<boolean | null>();
        vi.spyOn(storage, "getItem").mockReturnValueOnce(first.promise);
        await fakeBrowser.storage.local.set({second: false});
        await render();
        await render("second");
        await act(async () => first.resolve(true));
        expect(container.textContent).toBe("false");
        expect((await fakeBrowser.storage.local.get("second")).second).toBe(false);
    });

    it("applies functional edits to the most recent value in one render", async () => {
        await render();
        await act(async () => {
            container.querySelector("button")!.click();
            container.querySelector("button")!.click();
        });
        expect(container.textContent).toBe("true");
        expect((await fakeBrowser.storage.local.get("active")).active).toBe(true);
    });
});
