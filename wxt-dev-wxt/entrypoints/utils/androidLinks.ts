// Firefox for Android loads a popup link inside the extension's own screen, not in a tab (#383).
export function openLinksInTabs(
    doc: Document,
    openTab: (url: string) => Promise<unknown>,
    close: () => void,
): () => void {
    const onClick = (event: MouseEvent): void => {
        if (event.defaultPrevented) return;
        const url = newTabLinkUrl(event.target);
        if (!url) return;
        event.preventDefault();
        openTab(url).then(close, (error: unknown) => {
            console.error("Could not open the link in a tab:", error);
        });
    };
    doc.addEventListener("click", onClick);
    return () => doc.removeEventListener("click", onClick);
}

function newTabLinkUrl(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null;
    const anchor = target.closest("a[target='_blank']");
    if (!(anchor instanceof HTMLAnchorElement)) return null;
    return /^https?:$/.test(anchor.protocol) ? anchor.href : null;
}
