import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {MessageRequest} from "@/entrypoints/types/messageRequest.ts";
import {isListOnly, LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {manualRunLabel} from "@/entrypoints/utils/popupText.ts";

export function ManualClaimBtn() {
    // Live and read-only: background.ts sets it for alarm-triggered runs too, which a
    // useStorage copy would miss while the popup is open.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));

    return (
        <button type="button" className="btn btn-secondary claim-now" onClick={claimGames} disabled={isClaiming}>
            {manualRunLabel(listOnly, isClaiming)}
        </button>
    );

    function claimGames() {
        sendMessage({action: 'claim', target: 'background'});
    }

    function sendMessage(request: MessageRequest) {
        browser.runtime.sendMessage(request);
    }
}
