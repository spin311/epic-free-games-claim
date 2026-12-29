import {useState} from "react";
import {browser} from "wxt/browser";
import {setStorageItem, useStorage} from "@/entrypoints/hooks/useStorage.ts";
import {useNotificationsPermission} from "@/entrypoints/hooks/useNotificationsPermission.ts";
import {NOTIFY_NEW_GAMES_KEY, PENDING_NOTIFICATIONS_REQUEST_KEY, toggleNotifications} from "@/entrypoints/utils/newGameNotice.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {isSafari} from "@/entrypoints/utils/safari.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

const FREE_GAMES_URL = "https://svitspindler.com/free-games";

function FreeGamesLink() {
    return (
        <p className="switch-hint">
            <a href={withSiteLanguage(FREE_GAMES_URL)} className="free-games-link" target="_blank" rel="noopener noreferrer">
                {t("freeGamesPageLink")}
            </a>
        </p>
    );
}

// Safari has no notifications for extensions, so only the link stays there.
function NotifySwitch() {
    return isSafari() ? <FreeGamesLink/> : <NotifyToggle/>;
}

// On only with the browser's permission as well: the switch asks for it when turned on.
function NotifyToggle() {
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
        <div className="switch-row">
            <label className="setting-label">
                <input type="checkbox" role="switch" className="switch" checked={notify && mayNotify === true}
                       onChange={e => handleChange(e.target.checked)}/>
                {t("notifyNewGamesSwitch")}
            </label>
            <FreeGamesLink/>
            {hasFailed && <p className="hint hint-warn switch-hint" role="alert">{t("notificationsRequestFailed")}</p>}
        </div>
    );
}

export default NotifySwitch;
