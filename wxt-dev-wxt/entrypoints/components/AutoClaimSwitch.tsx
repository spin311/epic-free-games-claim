import {setStorageItem, useStorage} from "@/entrypoints/hooks/useStorage.ts";
import {MessageRequest} from "@/entrypoints/types/messageRequest.ts";
import {ManualClaimBtn} from "@/entrypoints/components/ManualClaimBtn.tsx";
import {t} from "@/entrypoints/utils/i18n.ts";
import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {isListOnly, LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";

// Off pauses scheduled checks only; Claim now still works, so it sits on the same row.
function AutoClaimSwitch() {
    const [active, setActive] = useStorage<boolean>("active", true);
    // As "Claim now" reads "Check now": in list-only mode the scheduled checks only list.
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));

    // Awaited before messaging, as the setter's own write isn't: the
    // background reads `active` straight away to decide whether to check.
    async function toggleActive(next: boolean) {
        setActive(next);
        try {
            await setStorageItem("active", next);
        } catch (e) {
            console.error("Saving the auto-claim state failed:", e);
        }
        sendMessage({action: "updateActive", target: "background"});
    }

    function sendMessage(request: MessageRequest) {
        browser.runtime.sendMessage(request);
    }

    return (
        <div className="setting-row">
            <div className="switch-label">
                <label className="setting-label">
                    <input type="checkbox" role="switch" className="switch" checked={active}
                           onChange={e => void toggleActive(e.target.checked)}/>
                    {t(listOnly ? "autoCheckSwitch" : "autoClaimSwitch")}
                </label>
                {/* Outside the label: the switch's own off state already says it. */}
                {!active && <span className="setting-note" aria-hidden="true">{t("autoClaimPaused")}</span>}
            </div>
            <ManualClaimBtn/>
        </div>
    );
}

export default AutoClaimSwitch;
