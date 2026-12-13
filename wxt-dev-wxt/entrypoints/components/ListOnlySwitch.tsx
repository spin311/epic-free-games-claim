import {useStorage} from "@/entrypoints/hooks/useStorage.ts";
import {LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

// Auto-claim still decides whether scheduled checks run; this only stops them claiming.
function ListOnlySwitch() {
    const [listOnly, setListOnly] = useStorage<boolean>(LIST_ONLY_KEY, false);

    return (
        <div className="list-only">
            <label className="setting-label">
                <input type="checkbox" role="switch" className="switch" checked={listOnly}
                       aria-describedby="list-only-hint" onChange={e => setListOnly(e.target.checked)}/>
                {t("listOnlySwitch")}
            </label>
            <p className="hint switch-hint" id="list-only-hint">{t("listOnlyHint")}</p>
        </div>
    );
}

export default ListOnlySwitch;
