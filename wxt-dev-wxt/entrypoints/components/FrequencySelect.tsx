import { ClaimFrequency, ClaimFrequencyLabelKeys } from "@/entrypoints/enums/claimFrequency.ts";
import { formatLocale, t } from "@/entrypoints/utils/i18n.ts";

interface FrequencySelectProps {
    value: ClaimFrequency;
    onChange: (value: ClaimFrequency) => void;
    // Every day only: the local hour (0-23) the check waits for, or null for any time.
    claimHour: number | null;
    onClaimHourChange: (hour: number | null) => void;
    isEpicOn: boolean;
}

const ANY_TIME = "any";
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

// In the browser's own clock format: "18:00" or "6:00 PM".
function hourLabel(hour: number): string {
    return new Date(2000, 0, 1, hour).toLocaleTimeString(formatLocale(), { hour: "numeric", minute: "2-digit" });
}

// The background's unlock check (scheduleUnlockCheck) runs only then.
function alsoChecksUnlocks(frequency: ClaimFrequency, isEpicOn: boolean): boolean {
    return isEpicOn && frequency !== ClaimFrequency.BROWSER_START;
}

// Each label and its dropdown form a pair that moves to its own line when a
// translation is too long for one row.
function FrequencySelect({ value, onChange, claimHour, onClaimHourChange, isEpicOn }: FrequencySelectProps) {
    return (
        <div className="schedule-row">
            <span className="schedule-pair">
                <label htmlFor="frequency-select">{t("scheduleCheckLabel")}</label>
                <select
                    id="frequency-select"
                    value={value}
                    onChange={(e) => onChange(e.target.value as ClaimFrequency)}
                    title={alsoChecksUnlocks(value, isEpicOn) ? t("scheduleFrequencyTooltip") : undefined}
                >
                    {Object.values(ClaimFrequency).map((frequency) => (
                        <option key={frequency} value={frequency}>
                            {t(ClaimFrequencyLabelKeys[frequency])}
                        </option>
                    ))}
                </select>
            </span>
            {value === ClaimFrequency.DAILY && (
                <span className="schedule-pair">
                    <label htmlFor="claim-hour-select">{t("scheduleAtLabel")}</label>
                    <select
                        id="claim-hour-select"
                        value={claimHour ?? ANY_TIME}
                        onChange={(e) => onClaimHourChange(e.target.value === ANY_TIME ? null : Number(e.target.value))}
                        title={t("scheduleHourTooltip")}
                    >
                        <option value={ANY_TIME}>{t("scheduleAnyTime")}</option>
                        {HOURS.map((hour) => (
                            <option key={hour} value={hour}>{hourLabel(hour)}</option>
                        ))}
                    </select>
                </span>
            )}
        </div>
    );
}

export default FrequencySelect;
