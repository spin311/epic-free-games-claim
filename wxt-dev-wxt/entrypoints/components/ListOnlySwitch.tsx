import {useStorage} from "@/entrypoints/hooks/useStorage.ts";
import {LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

// List-only mode (see listOnly.ts): checks list the stores' free games and
// claim nothing, and the user claims each game from its card. Under
// Auto-claim, which still decides whether scheduled checks run at all.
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
