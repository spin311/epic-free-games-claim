import {useId, useState} from "react";
import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import FoldedSection from "@/entrypoints/components/FoldedSection.tsx";
import PlatformFilter from "@/entrypoints/components/PlatformFilter.tsx";
import CardImage from "@/entrypoints/components/CardImage.tsx";
import {ALL_PLATFORMS, CLAIMED_VISIBLE_PLATFORMS_KEY, isFromStores, platformsWithGames, showsStoreChips} from "@/entrypoints/utils/platformFilter.ts";
import {
    CLAIM_HISTORY_KEY,
    CLAIMED_SEARCH_MIN,
    claimHistoryCsv,
    ClaimRecord,
    groupByMonth,
    matchesTitleSearch,
    readClaimHistory,
    storeTotals,
} from "@/entrypoints/utils/claimHistory.ts";
import {readCounter} from "@/entrypoints/utils/helpers.ts";
import {claimedDateLabel, platformLabel} from "@/entrypoints/utils/popupText.ts";
import {formatLocale, t} from "@/entrypoints/utils/i18n.ts";
import {isHiddenGame} from "@/entrypoints/utils/hiddenGames.ts";
import {useHiddenGames} from "@/entrypoints/hooks/useHiddenGames.ts";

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

interface ClaimedRowProps {
    record: ClaimRecord;
    onHide?: () => void;
    onUnhide?: () => void;
}

function ClaimedRow({record, onHide, onUnhide}: ClaimedRowProps) {
    const titleId = useId();
    const body = (
        <>
            <CardImage img={record.img ?? ""}/>
            <div className="game-body">
                <p className="game-title" id={titleId} translate="no">{record.title}</p>
                <p className="game-meta"><span className="game-store" translate="no">{platformLabel(record)}</span></p>
            </div>
        </>
    );
    return (
        <li className="game-card claimed-card">
            {record.link
                ? <a className="game-link" href={record.link} target="_blank" rel="noopener noreferrer">{body}</a>
                : <div className="game-link">{body}</div>}
            <div className="game-side">
                <span className="game-side-date">{claimedDateLabel(record)}</span>
                {onUnhide && (
                    <button type="button" className="btn btn-secondary game-action" onClick={onUnhide} aria-describedby={titleId}>
                        {t("gameUnhideButton")}
                    </button>
                )}
                {onHide && (
                    <button type="button" className="link-button game-hide" onClick={onHide} aria-describedby={titleId}>
                        {t("gameHideButton")}
                    </button>
                )}
            </div>
        </li>
    );
}

const rowKey = (record: ClaimRecord, index: number) =>
    `${record.claimedAt}|${record.platform}|${record.store ?? ""}|${record.title}|${index}`;

function ClaimedList() {
    const history = readClaimHistory(useStorageValue<unknown>(CLAIM_HISTORY_KEY));
    const counter = readCounter(useStorageValue<unknown>("counter"));
    const [visiblePlatforms, setVisiblePlatforms] = useStorage<Platforms[]>(CLAIMED_VISIBLE_PLATFORMS_KEY, ALL_PLATFORMS);
    const [query, setQuery] = useState("");
    const isSearchShown = history.length >= CLAIMED_SEARCH_MIN;
    const chipPlatforms = platformsWithGames(history);
    const {hidden, hide, unhide} = useHiddenGames();
    const [showHidden, setShowHidden] = useState(false);
    const matching = history.filter((record) => isFromStores(record, visiblePlatforms)
        && (!isSearchShown || matchesTitleSearch(record.title, query)));
    const shown = matching.filter((record) => !isHiddenGame(record, hidden));
    const hiddenRecords = matching.filter((record) => isHiddenGame(record, hidden));
    const isSearchMiss = isSearchShown && query.trim() !== "" && matching.length === 0;
    const isFilteredOut = !isSearchMiss && history.length > 0 && matching.length === 0;
    // The count includes claims from before the list existed.
    const hasUnlisted = counter > history.length;

    return (
        <div className="tab-content">
            {history.length === 0 && <p className="empty-state">{t("claimedEmpty")}</p>}
            {isSearchShown && (
                <input type="search" className="claimed-search" placeholder={t("claimedSearchLabel")} aria-label={t("claimedSearchLabel")}
                       value={query} onChange={(e) => setQuery(e.target.value)}/>
            )}
            {showsStoreChips(chipPlatforms, visiblePlatforms) && (
                <div className="filter-bar">
                    <PlatformFilter platforms={chipPlatforms} visiblePlatforms={visiblePlatforms}
                                    onChange={setVisiblePlatforms} totals={storeTotals(history)}/>
                </div>
            )}
            {isSearchMiss && <p className="empty-state">{t("claimedSearchEmpty")}</p>}
            {isFilteredOut && <p className="empty-state">{t("gamesFilterEmpty")}</p>}
            {groupByMonth(shown, formatLocale()).map((group) => (
                <section key={group.key} className="claimed-month" aria-label={group.label}>
                    <h2 className="section-heading">{group.label}</h2>
                    <ul className="game-list">
                        {group.records.map((record, index) => (
                            <ClaimedRow key={rowKey(record, index)} record={record} onHide={() => hide(record)}/>
                        ))}
                    </ul>
                </section>
            ))}
            {hiddenRecords.length > 0 && (
                <FoldedSection title={t("hiddenTitle", String(hiddenRecords.length))} tip={t("hiddenTip")}
                               as="ul" isOpen={showHidden} onToggle={() => setShowHidden(!showHidden)}>
                    {hiddenRecords.map((record, index) => (
                        <ClaimedRow key={rowKey(record, index)} record={record} onUnhide={() => unhide(record)}/>
                    ))}
                </FoldedSection>
            )}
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
