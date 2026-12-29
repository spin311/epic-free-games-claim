// Safari's getMessage drops or skips values in some messages ('turn on "$SETTING$"' came out as 'turn on "',
// seen in iOS 26.5), so its catalogs carry {1} and {$} markers instead, which `t` fills itself.
//
// wxt.config.ts imports this module outside Vite: no `browser`, no `@/` alias.

type CatalogEntry = { message: string; description?: string; placeholders?: Record<string, { content: string }> };

export function toSafariCatalog(json: string): string {
    const catalog = JSON.parse(json) as Record<string, CatalogEntry>;
    return JSON.stringify(Object.fromEntries(Object.entries(catalog).map(([key, entry]) => [key, { message: withMarkers(entry) }])));
}

function withMarkers({ message, placeholders = {} }: CatalogEntry): string {
    const contents = new Map(Object.entries(placeholders).map(([name, { content }]) => [name.toLowerCase(), content]));
    return message
        .replace(/\$([A-Za-z0-9_@]+)\$/g, (match, name: string) => contents.get(name.toLowerCase()) ?? match)
        .replace(/\$(\$|[1-9])/g, "{$1}");
}

export function fillMarkers(message: string, substitutions: string | string[] = []): string {
    const values = [substitutions].flat();
    return message.replace(/\{(\$|[1-9])\}/g, (_match, token: string) => token === "$" ? "$" : values[Number(token) - 1] ?? "");
}
