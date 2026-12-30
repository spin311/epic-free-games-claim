import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LOGIN_STATE_KEYS } from "@/entrypoints/utils/loginState.ts";
import { EPIC_USER_SIGNED_OUT_KEY, EPIC_SELECT_FAILED_AT_KEY } from "@/entrypoints/utils/epicAccountSelect.ts";
import { getStorageItem, setStorageItems } from "@/entrypoints/hooks/useStorage.ts";
import { EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY } from "@/entrypoints/utils/epicGames.ts";
import { updateStorageItem } from "@/entrypoints/utils/storageQueue.ts";

const SESSION = "epicClaimSession";
type Session = { generation: number; account?: string; signedOut?: boolean };

export async function epicClaimGeneration(): Promise<number> {
    return (await getStorageItem<Session>(SESSION))?.generation ?? 0;
}

// These are observations about the current library, not the public listing or the user's claim history.
// Keep attempt timestamps during sign-out for the run that may resume after signing in.
async function nextSession(current: Session | null, signedOut = false): Promise<Session> {
    await Promise.all([EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, ...(signedOut ? [] : ["epicClaimAttempts"])].map((key) =>
        updateStorageItem(key, () => null)));
    return { generation: (current?.generation ?? 0) + 1, ...(signedOut ? { signedOut: true } : {}) };
}

// onChanged delivers writes asynchronously; the event must still describe the store's state
// when it gets its turn. Otherwise a delayed sign-out can clear the newly signed-in account.
export async function epicSessionChange(
    change: "signOut" | "signIn" | "choose", stillCurrent: () => Promise<boolean> = async () => true,
): Promise<void> {
    await updateStorageItem<Session>(SESSION, async (current) => {
        if (!await stillCurrent()) return current;
        if (change === "signIn") {
            await setStorageItems({ [EPIC_USER_SIGNED_OUT_KEY]: null, [EPIC_SELECT_FAILED_AT_KEY]: null });
            return current?.signedOut ? nextSession(current) : current;
        }
        if (current?.signedOut) return current;
        return nextSession(current, change === "signOut");
    });
}

// A store tab owns only the observations it made before the account changed. The read/check/write
// and the reset share a queue, including after the extension's service worker restarts.
export async function inEpicClaimSession(generation: unknown, record: () => Promise<void>, allowSignedOut = false): Promise<boolean> {
    let accepted = false;
    await updateStorageItem<Session>(SESSION, async (current) => {
        // Messages from tabs opened before the extension updated have no generation.
        if ((generation === undefined ? 0 : generation) === (current?.generation ?? 0) && (allowSignedOut || !current?.signedOut)) {
            await record();
            accepted = true;
        }
        return current;
    });
    return accepted;
}

// Some store sessions switch without ever rendering a signed-out header. Compare only the
// signed-in header's display name, if exposed; neither the name nor sign-in credentials are saved.
export async function epicHeaderAccount(doc: Document): Promise<string | null> {
    const name = doc.querySelector('egs-navigation[isloggedin="true"]')?.getAttribute("displayname")?.trim();
    if (!name) return null;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function observeEpicAccount(generation: unknown, signedIn: unknown, account: unknown): Promise<number | null> {
    if (typeof signedIn !== "boolean") return null;
    const name = signedIn && typeof account === "string" && /^[0-9a-f]{64}$/.test(account) ? account : null;
    let observed: number | null = null;
    await updateStorageItem<Session>(SESSION, async (current) => {
        // Another page may already have reported this same account. A late observation of a
        // different one (or a signed-out header) must not switch the extension back.
        if (generation !== (current?.generation ?? 0) && (!name || name !== current?.account)) return current;
        let next = current;
        if (!signedIn && !current?.signedOut) next = await nextSession(current, true);
        else if (name && name !== current?.account) next = { ...await nextSession(current), account: name };
        // A checkout or the logout page can record a sign-out before onChanged gets to it.
        // Consume that boundary here, too, rather than relying on the delivery of the event.
        else if (signedIn && (current?.signedOut ||
            (await getStorageItem(LOGIN_STATE_KEYS[Platforms.Epic])) === false ||
            (await getStorageItem(EPIC_USER_SIGNED_OUT_KEY)) === true)) {
            next = await nextSession(current);
        }
        await setStorageItems({
            [LOGIN_STATE_KEYS[Platforms.Epic]]: signedIn,
            ...(signedIn ? { [EPIC_USER_SIGNED_OUT_KEY]: null, [EPIC_SELECT_FAILED_AT_KEY]: null } : {}),
        });
        observed = next?.generation ?? 0;
        return next;
    });
    return observed;
}
