import { LoginState, markLoginLinkOpened } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { t } from "@/entrypoints/utils/i18n.ts";
import { loginDisplay } from "@/entrypoints/utils/popupText.ts";
import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { CARD_CLAIM_AT_KEY, isListOnly, isSignOutShown, LIST_ONLY_KEY } from "@/entrypoints/utils/listOnly.ts";

interface LoginStatusProps {
    state: LoginState;
    loginUrl: string;
    platform: Platforms;
    // Signed in, but the account itself can't claim (Prime Gaming without a
    // Prime membership): shown in place of "Logged in".
    accountWarning?: { label: string; title: string } | null;
}

// Only a confirmed `true` shows "Logged in". The link only opens the sign-in page: the store's page
// or the popup's recheck records the state (rechecked at every opening for a while after the link opens),
// so nothing is claimed while the user signs in.
function LoginStatus({ state, loginUrl, platform, accountWarning }: LoginStatusProps) {
    const display = loginDisplay(state, !!accountWarning);
    // In list-only mode a sign-out matters only for a card's Claim: the link stays, in the warning colour only then.
    const isWarned = isSignOutShown(
        isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY)), useStorageValue<unknown>(CARD_CLAIM_AT_KEY), platform, new Date());
    if (display === "accountWarning" && accountWarning) {
        return (
            <span className="login-status account-warning" title={accountWarning.title}>
                {accountWarning.label}
            </span>
        );
    }
    if (display === "signedIn") {
        return (
            <span className="login-status logged-in" title={t("loginLoggedInTooltip")}>
                {t("loginLoggedIn")}
            </span>
        );
    }

    const isSignedOut = display === "signedOut";
    return (
        <a
            className={`login-status ${isSignedOut && isWarned ? "logged-out" : "unchecked"}`}
            href={loginUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => markLoginLinkOpened(platform)}
            title={isSignedOut ? t("loginSignedOutTooltip") : t("loginUncheckedTooltip")}
        >
            {t("loginLogIn")}
        </a>
    );
}

export default LoginStatus;
