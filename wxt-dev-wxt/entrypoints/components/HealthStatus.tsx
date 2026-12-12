import { MouseEvent, PointerEvent, useRef } from "react";
import { browser } from "wxt/browser";
import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { activeProblem, HealthError, healthKey, PlatformHealth } from "@/entrypoints/utils/health.ts";
import { canRetryClaim, healthHelp, healthLabel, healthTooltip } from "@/entrypoints/utils/popupText.ts";
import { openProblemReport } from "@/entrypoints/utils/problemReport.ts";
import Icon from "@/entrypoints/components/Icon.tsx";
import { t } from "@/entrypoints/utils/i18n.ts";
import { isListOnly, LIST_ONLY_KEY } from "@/entrypoints/utils/listOnly.ts";

interface HealthStatusProps {
    platform: Platforms;
}

// Shown next to a store's login status only while its list check or its
// latest claim failed (see health.ts), the newer problem first. Clicking it
// opens a dialog: what the problem means, what to try, the diagnostic and
// when it happened, and a prefilled report (see problemReport.ts). A hover
// tooltip alone went unseen: reports came without the error.
function HealthStatus({ platform }: HealthStatusProps) {
    const check = useStorageValue<PlatformHealth>(healthKey(platform, "check"));
    const claim = useStorageValue<PlatformHealth>(healthKey(platform, "claim"));
    // Live: a run started anywhere (alarm, "Claim now") disables "Try again".
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;
    // List-only mode has no "Try again": the game's card claims it again.
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    const dialogRef = useRef<HTMLDialogElement>(null);
    // Where the last press started: a text-selection drag that ends on the
    // backdrop must not close the dialog.
    const isPressOnBackdrop = useRef(false);
    const problem = newer(activeProblem(check), activeProblem(claim));
    if (!problem) return null;
    const isRetryable = canRetryClaim(platform, problem.problem, listOnly);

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
                    <h2 id={`health-title-${platform}`} className="health-dialog__title">
                        {platform}: {healthLabel(problem.problem)}
                    </h2>
                    <p className="health-dialog__help">{healthHelp(problem.problem, platform, listOnly)}</p>
                    <p className="health-dialog__detail">{healthTooltip(problem)}</p>
                    <div className="health-dialog__actions">
                        {isRetryable ? (
                            <>
                                <button type="button" className="btn btn-primary" onClick={retry} disabled={isClaiming}>
                                    {t("healthRetry")}
                                </button>
                                <button type="button" className="btn btn-secondary" onClick={close}>{t("dialogClose")}</button>
                            </>
                        ) : (
                            <>
                                <button type="button" className="btn btn-primary" onClick={report}>
                                    {t("reportProblem")}
                                </button>
                                <button type="button" className="btn btn-secondary" onClick={close}>{t("dialogClose")}</button>
                            </>
                        )}
                    </div>
                    {isRetryable && (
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
