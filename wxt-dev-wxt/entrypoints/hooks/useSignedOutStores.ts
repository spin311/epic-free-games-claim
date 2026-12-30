import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useEnabledStores } from "@/entrypoints/hooks/useEnabledStores.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LOGIN_STATE_KEYS, LoginState } from "@/entrypoints/utils/loginState.ts";
import { signedOutStores } from "@/entrypoints/utils/platformToggles.ts";

// Live: a store page can record a sign-in while the popup is open.
export function useSignedOutStores(): Platforms[] {
    const enabled = useEnabledStores();
    const loginStates: Record<Platforms, LoginState> = {
        [Platforms.Steam]: useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Steam]),
        [Platforms.Epic]: useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Epic]),
        [Platforms.Fab]: useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Fab]),
        [Platforms.GOG]: useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.GOG]),
        [Platforms.IndieGala]: useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.IndieGala]),
        [Platforms.PrimeGaming]: useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.PrimeGaming]),
        [Platforms.Meta]: useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Meta]),
    };
    return signedOutStores(enabled, loginStates);
}
