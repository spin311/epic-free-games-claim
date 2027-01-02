export function listingScript(): Promise<string>;
export function usedApis(script: string): string[];
export function missingApis(script: string, offered: readonly string[]): string[];
export function buildAssets(output: string): Promise<unknown>;
