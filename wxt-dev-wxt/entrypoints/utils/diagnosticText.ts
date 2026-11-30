// Text that goes into a problem report (see problemReport.ts), which the
// user posts publicly on GitHub: one line, short, and with nothing that looks
// like an e-mail address or a link. A link's query can carry a checkout's
// purchase token, and Epic's age check shows a per-account short link.
export function scrubText(text: string, maxLength: number): string {
    const plain = text
        .replace(/\S+@\S+/g, "…")
        .replace(/\S*:\/\/\S*|\S+\.[a-z]{2,}\/\S*/gi, "…")
        .replace(/\s+/g, " ")
        .trim();
    return plain.length > maxLength ? `${plain.slice(0, maxLength - 1)}…` : plain;
}

const MAX_ERROR_LENGTH = 180;

// An error as one line: its name and message, and where it was thrown in the
// extension's own code (function, file, line), without the extension's id.
export function describeError(error: unknown): string {
    const where = error instanceof Error ? thrownAt(error.stack) : "";
    const text = where ? `${messageOf(error)} (at ${where})` : messageOf(error);
    return scrubText(text, MAX_ERROR_LENGTH) || "unknown error";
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
