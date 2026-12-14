import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { shortStoreName } from "@/entrypoints/utils/platformFilter.ts";
import { t } from "@/entrypoints/utils/i18n.ts";

interface PlatformFilterProps {
    platforms: Platforms[];
    visiblePlatforms: Platforms[];
    onChange: (platforms: Platforms[]) => void;
    // The Claimed tab's count per store, in the chip's text.
    totals?: ReadonlyMap<Platforms, number>;
}

function PlatformFilter({ platforms, visiblePlatforms, onChange, totals }: PlatformFilterProps) {
    function toggle(platform: Platforms) {
        const isVisible = visiblePlatforms.includes(platform);
        onChange(
            isVisible
                ? visiblePlatforms.filter(p => p !== platform)
                : [...visiblePlatforms, platform]
        );
    }

    return (
        <div className="platform-filter" role="group" aria-label={t("platformFilterLabel")}>
            {platforms.map(platform => {
                const isActive = visiblePlatforms.includes(platform);
                return (
                    <button
                        key={platform}
                        type="button"
                        className={`chip${isActive ? ' active' : ''}`}
                        aria-pressed={isActive}
                        onClick={() => toggle(platform)}
                    >
                        <span translate="no">{shortStoreName(platform)}</span>
                        {totals?.has(platform) && <span className="chip-total"> {totals.get(platform)}</span>}
                    </button>
                );
            })}
        </div>
    );
}

export default PlatformFilter;
