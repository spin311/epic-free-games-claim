import { LUNA_REGIONAL_HOSTS } from "@/entrypoints/utils/optionalAccess.ts";

// A fetch rejection can look just like fetchWithRetry's "host/path answered 503".
// Keep the address only for fixed, public store requests.
const STORE_ENDPOINTS = new Set([
    "store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions",
    "store.epicgames.com/graphql",
    "egs-platform-service.store.epicgames.com/api/v2/public/discover/home",
    "store.steampowered.com/search/",
    "www.gog.com/en/", "www.gog.com/giveaway/status",
    "freebies.indiegala.com/",
    ...["luna.amazon.com", ...LUNA_REGIONAL_HOSTS].flatMap(host => [`${host}/claims/home`, `${host}/graphql`]),
]);

// Problem reports are posted publicly: no e-mail addresses or links, since a link's query can
// carry a purchase token and Epic's age check shows a per-account short link.
export function scrubText(text: string, maxLength: number, source: "text" | "detail" | "activity" = "text"): string {
    const message = source === "text" ? text : withoutParserInput(text);
    const plain = message
        .replace(/\S+/g, (word, offset: number) => {
            if (word.includes("://") || /.@./.test(word)) return "…";
            if (source === "detail" && offset === 0 && word.includes("/")
                && /^ answered \d{3}\b/.test(message.slice(word.length))) {
                return STORE_ENDPOINTS.has(word) ? word : "…";
            }
            // A link without a scheme can start with an IPv4 address or a domain ending in a dot.
            if (/\b(?:\d{1,3}\.){3}\d{1,3}\.?(?::\d+)?[/?#]/.test(word)) return "…";
            if (!/.\.[a-z]{2,}\.?(?::\d+)?[/?#]/i.test(word)) return word;
            // Only keep the host/path that pageAddress supplied.
            if (!/^[\w.-]+\/[^@?#]*$/.test(word) || /^epic\.gm\.?\//i.test(word)) return "…";
            if (source === "activity" && isTabAddress(message.slice(0, offset))) return word;
            return "…";
        })
        .replace(/\s+/g, " ")
        .trim();
    return plain.length > maxLength ? `${plain.slice(0, maxLength - 1)}…` : plain;
}

// Older versions saved the parser's message, sometimes without the exception name.
function withoutParserInput(text: string): string {
    const message = text.replace(/\b(?:SyntaxError:|Unexpected token\b|JSON\.parse:)[\s\S]*/i, "SyntaxError");
    return message.includes("is not valid JSON") ? "SyntaxError" : message;
}

function isTabAddress(prefix: string): boolean {
    return /^[\w ]+(?: claim |: claiming )$/.test(prefix)
        || /^\w+ tab for (?:(?:\S+|unknown page) got no answer; it was on )?$/.test(prefix)
        || prefix.startsWith("Epic Games: not sold in this region by Epic's list, so no claim tab opened: ");
}

const MAX_ERROR_MESSAGE_LENGTH = 140;
const MAX_ERROR_PLACE_LENGTH = 60;

// Where it was thrown, without the extension's id. The message is cut, never the place.
export function describeError(error: unknown, format: "full" | "message" = "full"): string {
    // A parser can include the response itself in both its message and the first stack line.
    if (error instanceof SyntaxError || (error as { name?: unknown } | null)?.name === "SyntaxError") return "SyntaxError";
    if (format === "message") {
        // The health record or activity entry has its own limit.
        const text = error instanceof Error ? error.message : messageOf(error);
        return scrubText(text, text.length, "detail") || "unknown error";
    }
    const message = scrubText(messageOf(error), MAX_ERROR_MESSAGE_LENGTH, "detail") || "unknown error";
    const where = error instanceof Error ? scrubText(thrownAt(error.stack), MAX_ERROR_PLACE_LENGTH) : "";
    return where ? `${message} (at ${where})` : message;
}

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message ? `${error.name}: ${error.message}` : error.name;
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === "string" ? message : String(error);
}

// The first stack frame naming a script file: "checkGog background.js:12:34".
// Chrome writes frames as "at fn (url:line:col)", Firefox as "fn@url:line:col".
function thrownAt(stack: string | undefined): string {
    for (const line of (stack ?? "").split("\n")) {
        const file = line.match(/([\w.-]+\.js):(\d+):(\d+)/);
        if (!file) continue;
        const fn = line.match(/^\s*at\s+(\S+)\s+\(/)?.[1] ?? line.match(/^\s*([^@\s]+)@/)?.[1];
        return fn ? `${fn} ${file[0]}` : file[0];
    }
    return "";
}
