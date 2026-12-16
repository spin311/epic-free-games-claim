// Epic's server-rendered React writes each value in a sentence as its own text node between <!-- -->
// marks, which an HTML string never parses into. Cutting at every change of character kind covers any cut React makes.
const NOT_RENDERED = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);
const PIECE = /\d+|\p{L}+|\s+|[^\d\p{L}\s]/gu;

export function splitTextLikeReact(root: Node): void {
    const doc = root.ownerDocument ?? (root as Document);
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    const texts: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!NOT_RENDERED.has(node.parentElement?.tagName ?? "")) texts.push(node as Text);
    }
    for (const text of texts) {
        const pieces = text.data.match(PIECE) ?? [];
        if (pieces.length < 2) continue;
        const parts = pieces.flatMap((piece, i) => (i === 0 ? [doc.createTextNode(piece)] : [doc.createComment(" "), doc.createTextNode(piece)]));
        text.replaceWith(...parts);
    }
}

export function reactPage(body: string): Document {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = body;
    splitTextLikeReact(doc.body);
    return doc;
}
