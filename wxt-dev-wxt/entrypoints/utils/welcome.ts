import { setStorageItem } from "@/entrypoints/hooks/useStorage.ts";

export const WELCOME_URL = "https://svitspindler.com/free-game-claimer#setup";
export const WELCOME_PENDING_KEY = "welcomePending";

export async function markWelcomeDone(): Promise<void> {
  await setStorageItem(WELCOME_PENDING_KEY, false);
}
