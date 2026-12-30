import { MouseEvent, PointerEvent, useRef } from "react";
import { browser } from "wxt/browser";
import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { activeProblem, HealthError, healthKey, PlatformHealth } from "@/entrypoints/utils/health.ts";
import { canRetryClaim, healthHelp, healthLabel, healthTooltip } from "@/entrypoints/utils/popupText.ts";
import { openProblemReport } from "@/entrypoints/utils/problemReport.ts";
import Icon from "@/entrypoints/components/Icon.tsx";
import { t } from "@/entrypoints/utils/i18n.ts";
import { FAB_FREE_PAGE_URL } from "@/entrypoints/utils/fabGiveaway.ts";
import { primeOfferUrl } from "@/entrypoints/utils/primeGamingApi.ts";
import { isListOnly, LIST_ONLY_KEY } from "@/entrypoints/utils/listOnly.ts";

interface HealthStatusProps {
    platform: Platforms;
}

// A dialog rather than a hover tooltip: a tooltip alone went unseen, and
// reports came without the error.
function HealthStatus({ platform }: HealthStatusProps) {
    const check = useStorageValue<PlatformHealth>(healthKey(platform, "check"));
    const claim = useStorageValue<PlatformHealth>(healthKey(platform, "claim"));
    // Live, so a run started anywhere (alarm, "Claim now") disables "Try again".
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;
    // List-only mode has no "Try again": the game's card claims it again.
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    const dialogRef = useRef<HTMLDialogElement>(null);
    // Where the last press started: a text-selection drag that ends on the
    // backdrop must not close the dialog.
    const isPressOnBackdrop = useRef(false);
    const problem = newer(activeProblem(check), activeProblem(claim));
    if (!problem) return null;
    const isRetryable = canRetryClaim(platform, problem.problem, listOnly, problem.detailKey);
    // Only the user can accept Fab's agreement, so the dialog takes them there rather than to a bug report.
    const isFabTerms = problem.detailKey === "healthFabTerms";
    // The offer's page on Amazon is where its store's account gets linked.
    const linkUrl = problem.detailKey === "healthPrimeLinkAccount" ? primeOfferUrl(problem.game) : null;

    const close = () => dialogRef.current?.close();
    // The dialog element has no padding of its own (its content wrapper has),
    // so a press and click both on the element itself are on the backdrop.
    const notePress = (e: PointerEvent<HTMLDialogElement>) => {
        isPressOnBackdrop.current = e.target === e.currentTarget;
    };
    const closeOnBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
        if (isPressOnBackdrop.current && e.target === e.currentTarget) close();
    };
    const retry = () => {
        browser.runtime.sendMessage({ target: "background", action: "retryEpicClaim" })
            .catch((e: unknown) => console.error("Asking for Epic's claim again failed:", e));
        close();
    };

    const dismiss = () => {
        browser.runtime.sendMessage({ target: "background", action: "dismissHealthWarning", data: { platform, at: problem.at } })
            .catch((e: unknown) => console.error("Dismissing the warning failed:", e));
        close();
    };

    const report = () => void openProblemReport({ platform, problem: problem.problem });

    return (
        <>
            <button type="button" className="health-status" title={t("healthOpenDetails")}
                    aria-haspopup="dialog" onClick={() => dialogRef.current?.showModal()}>
                <Icon name="warning"/> {healthLabel(problem.problem)}
            </button>
            <dialog ref={dialogRef} className="health-dialog" aria-labelledby={`health-title-${platform}`}
                    onPointerDown={notePress} onClick={closeOnBackdrop}>
                <div className="health-dialog__body">
                    <div className="health-dialog__header">
                        <h2 id={`health-title-${platform}`} className="health-dialog__title">
                            {platform}: {healthLabel(problem.problem)}
                        </h2>
                        <button type="button" className="health-dialog__close" onClick={close}
                                aria-label={t("dialogClose")} title={t("dialogClose")}>
                            <Icon name="close"/>
                        </button>
                    </div>
                    <p className="health-dialog__help">{healthHelp(problem.problem, platform, listOnly, problem.detailKey)}</p>
                    <p className="health-dialog__detail">{healthTooltip(problem)}</p>
                    <div className="health-dialog__actions">
                        {isRetryable ? (
                            <button type="button" className="btn btn-primary" onClick={retry} disabled={isClaiming}>
                                {t("healthRetry")}
                            </button>
                        ) : isFabTerms ? (
                            <a className="btn btn-primary" href={FAB_FREE_PAGE_URL} target="_blank" rel="noopener noreferrer">
                                {t("healthOpenFab")}
                            </a>
                        ) : linkUrl ? (
                            <a className="btn btn-primary" href={linkUrl} target="_blank" rel="noopener noreferrer">
                                {t("gameOpenButton")}
                            </a>
                        ) : (
                            <button type="button" className="btn btn-primary" onClick={report}>
                                {t("reportProblem")}
                            </button>
                        )}
                        <button type="button" className="btn btn-secondary" onClick={dismiss}>{t("healthDismiss")}</button>
                    </div>
                    {(isRetryable || isFabTerms || linkUrl) && (
                        <p className="health-dialog__report">
                            {t("healthReportIfRepeats")}{" "}
                            <button type="button" className="link-button" onClick={report}>{t("healthReportIt")}</button>
                        </p>
                    )}
                </div>
            </dialog>
        </>
    );
}

function newer(a: HealthError | null, b: HealthError | null): HealthError | null {
    if (!a || !b) return a ?? b;
    return a.at >= b.at ? a : b;
}

export default HealthStatus;
