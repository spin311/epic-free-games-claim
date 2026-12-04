import { LoginState } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { t } from "@/entrypoints/utils/i18n.ts";
import { loginDisplay } from "@/entrypoints/utils/popupText.ts";

interface LoginStatusProps {
    state: LoginState;
    loginUrl: string;
    platform: Platforms;
    // Signed in, but the account itself can't claim (Prime Gaming without a
    // Prime membership): shown in place of "Logged in".
    accountWarning?: { label: string; title: string } | null;
}

// Only a confirmed `true` (a check or a visit to the store saw a signed-in
// session) shows "Logged in"; a confirmed `false` and "not checked yet" both
// offer "Log in", worded differently (see loginDisplay). The link only opens
// the sign-in page: the store's own page (or the popup's sign-in recheck)
// records the state, and nothing is claimed while the user is still signing in.
function LoginStatus({ state, loginUrl, accountWarning }: LoginStatusProps) {
    const display = loginDisplay(state, !!accountWarning);
    if (display === "accountWarning" && accountWarning) {
        return (
            <span className="login-status account-warning" title={accountWarning.title}>
                {accountWarning.label}
            </span>
        );
    }
    if (display === "signedIn" || display === "accountWarning") {
        return (
            <span className="login-status logged-in" title={t("loginLoggedInTooltip")}>
                {t("loginLoggedIn")}
            </span>
        );
    }

    const isSignedOut = display === "signedOut";
    return (
        <a
            className={`login-status ${isSignedOut ? "logged-out" : "unchecked"}`}
            href={loginUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={isSignedOut ? t("loginSignedOutTooltip") : t("loginUncheckedTooltip")}
        >
            {t("loginLogIn")}
        </a>
    );
}

export default LoginStatus;
