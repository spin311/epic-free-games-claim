import { MouseEvent, useRef } from "react";
import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { activeProblem, HealthError, healthKey, PlatformHealth } from "@/entrypoints/utils/health.ts";
import { healthHelp, healthLabel, healthTooltip } from "@/entrypoints/utils/popupText.ts";
import { openProblemReport } from "@/entrypoints/utils/problemReport.ts";
import { t } from "@/entrypoints/utils/i18n.ts";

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
    const dialogRef = useRef<HTMLDialogElement>(null);
    const problem = newer(activeProblem(check), activeProblem(claim));
    if (!problem) return null;

    const close = () => dialogRef.current?.close();
    // A click on the backdrop lands on the dialog element itself.
    const closeOnBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget) close();
    };

    return (
        <>
            <button type="button" className="health-status" title={t("healthOpenDetails")}
                    aria-haspopup="dialog" onClick={() => dialogRef.current?.showModal()}>
                ⚠ {healthLabel(problem.problem)}
            </button>
            <dialog ref={dialogRef} className="health-dialog" aria-labelledby={`health-title-${platform}`}
                    onClick={closeOnBackdrop}>
                <h2 id={`health-title-${platform}`} className="health-dialog__title">
                    {platform}: {healthLabel(problem.problem)}
                </h2>
                <p className="health-dialog__help">{healthHelp(problem.problem, platform)}</p>
                <p className="health-dialog__detail">{healthTooltip(problem)}</p>
                <div className="health-dialog__actions">
                    <button type="button" className="btn btn-primary"
                            onClick={() => void openProblemReport({ platform, problem: problem.problem })}>
                        {t("reportProblem")}
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={close}>{t("dialogClose")}</button>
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
