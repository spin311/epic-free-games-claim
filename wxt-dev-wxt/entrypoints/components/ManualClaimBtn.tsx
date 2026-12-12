import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {MessageRequest} from "@/entrypoints/types/messageRequest.ts";
import {isListOnly, LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {manualRunLabel} from "@/entrypoints/utils/popupText.ts";

export function ManualClaimBtn() {
    // Live and read-only: only background.ts writes it, for automatic
    // (alarm-triggered) runs too. useStorage never saw the run start while the
    // popup was open, so the button stayed clickable during it.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;
    // "Check now" in list-only mode, where the run it starts only lists.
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
