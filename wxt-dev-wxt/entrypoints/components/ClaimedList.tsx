import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import PlatformFilter from "@/entrypoints/components/PlatformFilter.tsx";
import CardImage from "@/entrypoints/components/CardImage.tsx";
import {ALL_PLATFORMS, isShownByFilter, platformsWithGames} from "@/entrypoints/utils/platformFilter.ts";
import {CLAIM_HISTORY_KEY, claimHistoryCsv, ClaimRecord, groupByMonth, readClaimHistory, storeTotals} from "@/entrypoints/utils/claimHistory.ts";
import {readCounter} from "@/entrypoints/utils/helpers.ts";
import {claimedMetaLine} from "@/entrypoints/utils/popupText.ts";
import {formatLocale, t} from "@/entrypoints/utils/i18n.ts";

const EXPORT_FILE_NAME = "claimed-games.csv";

// The byte-order mark makes Excel read the titles as UTF-8.
function exportCsv(history: readonly ClaimRecord[]) {
    const url = URL.createObjectURL(new Blob(["﻿" + claimHistoryCsv(history)], {type: "text/csv;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = EXPORT_FILE_NAME;
    // Older Firefox ignores a click on a link outside the page.
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function ClaimedRow({record}: {record: ClaimRecord}) {
    const body = (
        <>
            <CardImage img={record.img ?? ""}/>
            <div className="game-body">
                <p className="game-title">{record.title}</p>
                <p className="game-meta">{claimedMetaLine(record)}</p>
            </div>
        </>
    );
    return (
        <li className="game-card claimed-card">
            {record.link
                ? <a className="game-link" href={record.link} target="_blank" rel="noopener noreferrer">{body}</a>
                : <div className="game-link">{body}</div>}
        </li>
    );
}

function ClaimedList() {
    const history = readClaimHistory(useStorageValue<unknown>(CLAIM_HISTORY_KEY));
    const counter = readCounter(useStorageValue<unknown>("counter"));
    const [visiblePlatforms, setVisiblePlatforms] = useStorage<Platforms[]>("claimedVisiblePlatforms", ALL_PLATFORMS);
    const chipPlatforms = platformsWithGames(history);
    const shown = history.filter((record) => isShownByFilter(record, chipPlatforms, visiblePlatforms));
    // The count includes claims from before the list existed.
    const hasUnlisted = counter > history.length;

    return (
        <div className="tab-content">
            {history.length === 0 && <p className="empty-state">{t("claimedEmpty")}</p>}
            {chipPlatforms.length > 1 && (
                <div className="filter-bar">
                    <PlatformFilter platforms={chipPlatforms} visiblePlatforms={visiblePlatforms}
                                    onChange={setVisiblePlatforms} totals={storeTotals(history)}/>
                </div>
            )}
            {groupByMonth(shown, formatLocale()).map((group) => (
                <section key={group.key} className="claimed-month" aria-label={group.label}>
                    <h2 className="section-heading">{group.label}</h2>
                    <ul className="game-list">
                        {group.records.map((record, index) => (
                            <ClaimedRow key={`${record.claimedAt}|${record.platform}|${record.store ?? ""}|${record.title}|${index}`} record={record}/>
                        ))}
                    </ul>
                </section>
            ))}
            {(hasUnlisted || history.length > 0) && (
                <div className="claimed-footer">
                    {hasUnlisted && <p className="hint">{t("claimedOlderNote")}</p>}
                    {history.length > 0 && (
                        <button type="button" className="link-button" onClick={() => exportCsv(history)}>
                            {t("claimedExport")}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

export default ClaimedList;
