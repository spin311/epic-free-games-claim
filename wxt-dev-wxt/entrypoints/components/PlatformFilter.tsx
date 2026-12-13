import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { shortStoreName } from "@/entrypoints/utils/platformFilter.ts";
import { t } from "@/entrypoints/utils/i18n.ts";

interface PlatformFilterProps {
    platforms: Platforms[];
    visiblePlatforms: Platforms[];
    onChange: (platforms: Platforms[]) => void;
}

function PlatformFilter({ platforms, visiblePlatforms, onChange }: PlatformFilterProps) {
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
                        {shortStoreName(platform)}
                    </button>
                );
            })}
        </div>
    );
}

export default PlatformFilter;
