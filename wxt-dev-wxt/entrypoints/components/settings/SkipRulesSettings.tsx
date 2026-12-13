import Checkbox from "@/entrypoints/components/Checkbox.tsx";
import ReviewThreshold from "@/entrypoints/components/ReviewThreshold.tsx";
import {useStorage} from "@/entrypoints/hooks/useStorage.ts";
import {useOptionalAccess} from "@/entrypoints/hooks/useOptionalAccess.ts";
import {accessHosts} from "@/entrypoints/utils/optionalAccess.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {
    hasSkipRules,
    MIN_RATING_KEY,
    readSkipRules,
    SKIP_AI_KEY,
    SKIP_MATURE_KEY,
    SKIP_TAGS,
    SKIP_TAGS_KEY,
    SkipTag,
} from "@/entrypoints/utils/skipRules.ts";

// Folded until opened: most users never change it, and it shouldn't lengthen the settings.
function SkipRulesSettings() {
    const [skipAi, setSkipAi] = useStorage<boolean>(SKIP_AI_KEY, false);
    const [skipMature, setSkipMature] = useStorage<boolean>(SKIP_MATURE_KEY, false);
    const [skipTags, setSkipTags] = useStorage<SkipTag[]>(SKIP_TAGS_KEY, []);
    // Blank (null) claims whatever the rating.
    const [minPositivePercent, setMinPositivePercent] = useStorage<number | null>(MIN_RATING_KEY, null);
    const access = useOptionalAccess();
    const isAiOn = access.isOn(SKIP_AI_KEY, skipAi);
    const rules = readSkipRules({[SKIP_MATURE_KEY]: skipMature, [SKIP_TAGS_KEY]: skipTags, [MIN_RATING_KEY]: minPositivePercent}, false);
    const isOn = isAiOn || hasSkipRules(rules);

    function toggleTag(tag: SkipTag, checked: boolean) {
        setSkipTags(checked ? [...rules.tags, tag] : rules.tags.filter((key) => key !== tag));
    }

    return (
        <details className="group skip-rules">
            <summary>
                <span className="skip-rules-title">{t("skipRulesTitle")}</span>
                <span className="skip-rules-state">{t(isOn ? "skipRulesOn" : "skipRulesOff")}</span>
            </summary>
            <div className="skip-rules-body">
                <p className="hint">{t("skipRulesHint")}</p>
                <Checkbox name={t("skipAiDisclosed")} id="skip-ai" checked={isAiOn}
                          onChange={e => access.setWithAccess(SKIP_AI_KEY, e.target.checked, setSkipAi)}/>
                {access.failedToggle && (
                    <p className="hint hint-warn" role="alert">
                        {t("accessRequestFailed", accessHosts(access.failedToggle).join(", "))}
                    </p>
                )}
                <Checkbox name={t("skipMature")} id="skip-mature" checked={skipMature}
                          onChange={e => setSkipMature(e.target.checked)}/>
                <ReviewThreshold value={minPositivePercent} onChange={setMinPositivePercent}/>
                <fieldset className="skip-tags">
                    <legend>{t("skipTagsLabel")}</legend>
                    <div className="option-grid">
                        {SKIP_TAGS.map((tag) => (
                            <Checkbox key={tag.key} name={t(tag.labelKey)} id={`skip-tag-${tag.key}`}
                                      checked={rules.tags.includes(tag.key)}
                                      onChange={e => toggleTag(tag.key, e.target.checked)}/>
                        ))}
                    </div>
                </fieldset>
            </div>
        </details>
    );
}

export default SkipRulesSettings;
