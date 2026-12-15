import {useStorage} from "@/entrypoints/hooks/useStorage.ts";
import {LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

// Auto-claim still decides whether scheduled checks run; this only stops them claiming.
function ListOnlySwitch() {
    const [listOnly, setListOnly] = useStorage<boolean>(LIST_ONLY_KEY, false);

    return (
        <div className="switch-row">
            <label className="setting-label">
                <input type="checkbox" role="switch" className="switch" checked={listOnly}
                       onChange={e => setListOnly(e.target.checked)}/>
                {t("listOnlySwitch")}
            </label>
        </div>
    );
}

export default ListOnlySwitch;
