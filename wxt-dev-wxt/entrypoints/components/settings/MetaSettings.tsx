import Checkbox from "@/entrypoints/components/Checkbox.tsx";
import LoginStatus from "@/entrypoints/components/LoginStatus.tsx";
import HealthStatus from "@/entrypoints/components/HealthStatus.tsx";
import { useStorage, useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useOptionalAccess } from "@/entrypoints/hooks/useOptionalAccess.ts";
import { LOGIN_STATE_KEYS, LoginState } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { META_LOGIN_URL } from "@/entrypoints/utils/loginUrls.ts";

function MetaSettings() {
    // Shows and runs only once meta.com access is granted.
    const [metaCheck, setMetaCheck] = useStorage<boolean>("metaCheck", false);
    const metaLoggedIn = useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Meta]);
    const access = useOptionalAccess();
    const isMetaOn = access.isOn("metaCheck", metaCheck);

    return (
        <div className="platform-group">
            <Checkbox isName name="Meta Horizon+" checked={isMetaOn} onChange={e => access.setWithAccess("metaCheck", e.target.checked, setMetaCheck)}
                      trailing={isMetaOn && <><HealthStatus platform={Platforms.Meta}/><LoginStatus state={metaLoggedIn} loginUrl={META_LOGIN_URL} platform={Platforms.Meta}/></>}/>
        </div>
    );
}

export default MetaSettings;
