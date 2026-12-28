import {useState} from "react";
import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {
    PENDING_REDEMPTIONS_STORAGE_KEY,
    PendingRedemption,
    pendingRedemptionKey,
    removePendingRedemption,
} from "@/entrypoints/utils/pendingRedemptions.ts";
import Icon from "@/entrypoints/components/Icon.tsx";
import {t} from "@/entrypoints/utils/i18n.ts";
import {pendingReasonText} from "@/entrypoints/utils/popupText.ts";
import {safeHttpsUrl} from "@/entrypoints/utils/safeUrl.ts";

const TASK_REDEEM_PLATFORMS = new Set(["GOG", "Windows", "Legacy"]);

function codelessText(entry: PendingRedemption): { hint: string; link: string } {
    return entry.platform === "IndieGala"
        ? { hint: t("pendingIndieGalaKeyNotRead"), link: t("pendingOpenOnIndieGala") }
        : { hint: t("pendingAmazonCodeNotRead"), link: t("pendingOpenOnAmazon") };
}

// Codes the redeem content scripts couldn't submit (signed out, a captcha,
// already used).
function PendingRedemptions() {
    const pending = useStorageValue<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY) ?? [];
    const [copiedCode, setCopiedCode] = useState<string | null>(null);

    if (pending.length === 0) return null;

    async function handleCopy(code: string) {
        try {
            await navigator.clipboard.writeText(code);
            setCopiedCode(code);
            setTimeout(() => setCopiedCode((current) => (current === code ? null : current)), 1500);
        } catch (error: unknown) {
            console.error("[popup] clipboard copy failed:", error);
        }
    }

    // Only this entry goes, so a code saved while the popup was open stays.
    function handleDismiss(key: string) {
        void removePendingRedemption(key);
    }

    function handleRetry(entry: PendingRedemption, url: string) {
        void browser.runtime.sendMessage({
            target: "background",
            action: "startRedeemTab",
            data: { platform: entry.platform, code: entry.code, title: entry.title, url },
        });
    }

    return (
        <div className="pending-redemptions">
            <p className="pending-redemptions-title">{t("pendingTitle")}</p>
            {pending.map((entry) => {
                const key = pendingRedemptionKey(entry);
                const codeless = codelessText(entry);
                const reason = pendingReasonText(entry);
                const safeUrl = safeHttpsUrl(entry.redeemUrl);
                const isTaskRetry = Boolean(entry.code && safeUrl && TASK_REDEEM_PLATFORMS.has(entry.platform));
                return (
                    <div className="pending-redemption" key={key}>
                        <div className="pending-redemption-info">
                            <p className="pending-redemption-title">
                                <span className="pending-redemption-name" translate="no" dir="auto">{entry.title}</span>
                                <span className="pending-redemption-platform"> {t("pendingStore", entry.platform)}</span>
                            </p>
                            {entry.code
                                ? <code className="pending-redemption-code" dir="ltr">{entry.code}</code>
                                : <p className="hint">{codeless.hint}</p>}
                            {reason && <p className="hint">{reason}</p>}
                        </div>
                        <div className="pending-redemption-actions">
                            {entry.code && (
                                <button type="button" onClick={() => handleCopy(entry.code)}>
                                    {copiedCode === entry.code ? t("pendingCopied") : t("pendingCopy")}
                                </button>
                            )}
                            {isTaskRetry && safeUrl ? (
                                <button type="button" onClick={() => handleRetry(entry, safeUrl)}>
                                    {t("pendingTryAgain")}
                                </button>
                            ) : safeUrl && (
                                <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                                    {entry.code ? t(entry.platform === "Steam" ? "pendingActivate" : "pendingTryAgain") : codeless.link}
                                </a>
                            )}
                            <button type="button" onClick={() => handleDismiss(key)} aria-label={t("pendingDismiss")}>
                                <Icon name="close"/>
                            </button>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

export default PendingRedemptions;
