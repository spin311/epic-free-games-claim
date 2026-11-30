// What a store page shows while a captcha waits for the user (see
// epic.content.ts): a small banner saying what to do, and a mark on the tab's
// title so the tab stands out. Both go when the captcha does, or when the
// claim gives up waiting: the title is never left changed.

export const CAPTCHA_NOTICE_ID = "free-game-claimer-captcha-notice";

// Above any layer a page uses; the captcha itself sits mid-page.
const TOP_LAYER = "2147483647";

export interface CaptchaNotice {
    remove(): void;
}

// Inline, so the page's own styles can't restyle or hide it: a small pill at
// the top edge that takes clicks only on itself.
function styleBanner(banner: HTMLElement): void {
    Object.assign(banner.style, {
        position: "fixed",
        top: "8px",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: TOP_LAYER,
        maxWidth: "min(90vw, 520px)",
        boxSizing: "border-box",
        padding: "8px 14px",
        borderRadius: "8px",
        background: "#1f2937",
        color: "#ffffff",
        font: "600 14px/1.4 system-ui, -apple-system, sans-serif",
        textAlign: "center",
        boxShadow: "0 4px 16px rgba(0, 0, 0, 0.35)",
        pointerEvents: "auto",
    } satisfies Partial<CSSStyleDeclaration>);
}

// As browsers read document.title back: whitespace stripped and collapsed,
// so a mark on an empty title reads "⚠ Captcha ·", without its last space.
function asRead(title: string): string {
    return title.replace(/\s+/g, " ").trim();
}

export function showCaptchaNotice(doc: Document, message: string, titlePrefix: string): CaptchaNotice {
    doc.getElementById(CAPTCHA_NOTICE_ID)?.remove();
    const banner = doc.createElement("div");
    banner.id = CAPTCHA_NOTICE_ID;
    banner.setAttribute("role", "status");
    banner.textContent = message;
    styleBanner(banner);
    (doc.body ?? doc.documentElement).append(banner);

    const mark = asRead(titlePrefix);
    const withoutMark = (title: string) => asRead(title).startsWith(mark) ? asRead(asRead(title).slice(mark.length)) : null;
    const original = withoutMark(doc.title) ?? doc.title;
    const marked = `${titlePrefix}${original}`;
    doc.title = marked;

    return {
        remove() {
            banner.remove();
            // A title the page set meanwhile stays, minus the mark if it kept it.
            if (asRead(doc.title) === asRead(marked)) doc.title = original;
            else doc.title = withoutMark(doc.title) ?? doc.title;
        },
    };
}
