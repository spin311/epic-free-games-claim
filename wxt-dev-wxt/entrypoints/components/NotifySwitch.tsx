import {useState} from "react";
import {browser} from "wxt/browser";
import {setStorageItem, useStorage} from "@/entrypoints/hooks/useStorage.ts";
import {useNotificationsPermission} from "@/entrypoints/hooks/useNotificationsPermission.ts";
import {NOTIFY_NEW_GAMES_KEY, PENDING_NOTIFICATIONS_REQUEST_KEY, toggleNotifications} from "@/entrypoints/utils/newGameNotice.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

// On only with the browser's permission as well: the switch asks for it when turned on.
function NotifySwitch() {
    const [notify, setNotify] = useStorage<boolean>(NOTIFY_NEW_GAMES_KEY, false);
    const mayNotify = useNotificationsPermission();
    const [hasFailed, setHasFailed] = useState(false);

    function handleChange(checked: boolean) {
        const outcome = toggleNotifications(checked, setNotify, browser.permissions,
            (request) => void setStorageItem(PENDING_NOTIFICATIONS_REQUEST_KEY, request), mayNotify);
        setHasFailed(false);
        void outcome.then((result) => setHasFailed(result === "failed"));
    }

    return (
        <div className="list-only">
            <label className="setting-label">
                <input type="checkbox" role="switch" className="switch" checked={notify && mayNotify === true}
                       aria-describedby="notify-new-games-hint" onChange={e => handleChange(e.target.checked)}/>
                {t("notifyNewGamesSwitch")}
            </label>
            <p className="hint switch-hint" id="notify-new-games-hint">{t("notifyNewGamesHint")}</p>
            {hasFailed && <p className="hint hint-warn switch-hint" role="alert">{t("notificationsRequestFailed")}</p>}
        </div>
    );
}

export default NotifySwitch;
