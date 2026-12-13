// Lays out one store image: the caption on the left and the real popup capture on the
// right at UI_SCALE, either hanging under its toolbar button in the corner of a browser
// window (.window ~ .popup) or on its own (placeFocused).
// ?browser=firefox picks Firefox's captures (Chrome's otherwise); ?locale=<name> uses
// the captures in ../raw-ui/<browser>/<name>/ and the captions tools/render.mjs hands
// over in window.STORE_I18N (from source/i18n/<name>.json). A caption that runs past
// its line limit shrinks in 0.5 px steps, not below its minimum (the render fails
// past that: shorten the text). Sets body[data-ready] to "1" when done, or to an error
// message (tools/render.mjs fails on that).
(() => {
    const UI_SCALE = 1.55;         // popup CSS px -> image px
    const CAPTURE_SCALE = 2;      // captures are taken at 2x
    const POPUP_INSET = 12;       // popup right edge past the toolbar button's right edge
    const POPUP_GAP = 4;          // toolbar bottom to popup top
    const HEADLINE = { lines: 3, minPx: 44 };
    const SUBLINE = { lines: 3, minPx: 21 };
    const params = new URLSearchParams(location.search);
    const BROWSER = params.get("browser") === "firefox" ? "firefox" : "chrome";
    const LOCALE = params.get("locale");
    const UI_DIR = LOCALE ? `../raw-ui/${BROWSER}/${LOCALE}/` : `../raw-ui/${BROWSER}/`;

    const ICONS = {
        back: '<path d="M15 5l-7 7 7 7"/>',
        forward: '<path d="M9 5l7 7-7 7"/>',
        reload: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.5H15"/>',
        lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
        menu: '<circle cx="12" cy="5.5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="18.5" r="1.3"/>',
    };
    const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
    const fail = (message) => { document.body.dataset.ready = `error: ${message}`; };

    function buildWindow(el) {
        el.insertAdjacentHTML("afterbegin", `
            <div class="toolbar">${icon("back")}${icon("forward")}${icon("reload")}
                <span class="url">${icon("lock")}<span>${el.dataset.url}</span></span>
                <span class="ext-button"><img src="../../wxt-dev-wxt/public/icon/128.png" alt=""></span>${icon("menu")}</div>`);
    }

    // A promo tile can set its own scale with data-scale.
    const scaleOf = (img) => Number(img.dataset.scale ?? UI_SCALE);

    function placePopup(popup) {
        const button = document.querySelector(".ext-button").getBoundingClientRect();
        const toolbar = document.querySelector(".toolbar").getBoundingClientRect();
        popup.style.left = `${button.right + POPUP_INSET - popup.offsetWidth}px`;
        popup.style.top = `${toolbar.bottom + POPUP_GAP}px`;
    }

    // Without a browser window, the popup sits in the right half. One up to FIT tall is
    // centred whole; one a little taller is scaled down to FIT (up to SHRINK_TO of its
    // size), so no image ends up with a sliver of gap; a popup taller than that runs off
    // the bottom, its top EDGE below the image's, if the element data-focus names in
    // rects.js still ends EDGE above the bottom. If not, that element goes to the middle,
    // as far as the popup can move without a gap below it: a header cut in half reads as
    // a glitch, so the top is kept whenever it can be. Translations change the height, so
    // this is decided per render.
    function placeFocused(popup) {
        const IMAGE_HEIGHT = 800;
        const FIT = 720;
        const SHRINK_TO = 0.8;
        const EDGE = 56;
        let height = popup.offsetHeight;
        if (height > FIT && FIT / height >= SHRINK_TO) {
            popup.style.width = `${popup.offsetWidth * (FIT / height)}px`;
            height = popup.offsetHeight;
        }
        let top = (IMAGE_HEIGHT - height) / 2;
        if (height > FIT + 1) {
            const rect = ((window.RECTS || {})[popup.dataset.ui] || {})[popup.dataset.focus];
            if (!rect) throw new Error(`no rect for ${popup.dataset.focus} in ${popup.dataset.ui}`);
            const toImage = popup.offsetWidth / (popup.naturalWidth / CAPTURE_SCALE);
            const focusFitsUnderTop = EDGE + (rect.y + rect.h) * toImage <= IMAGE_HEIGHT - EDGE;
            const centre = (rect.y + rect.h / 2) * toImage;
            top = focusFitsUnderTop ? EDGE : Math.min(EDGE, Math.max(IMAGE_HEIGHT - height, IMAGE_HEIGHT / 2 - centre));
        }
        popup.style.left = `${940 - popup.offsetWidth / 2}px`;
        popup.style.top = `${Math.round(top)}px`;
    }

    // The locale's captions replace the English ones in the page.
    function applyCaptions() {
        const i18n = window.STORE_I18N;
        if (!i18n?.captions) throw new Error(`no captions for ${LOCALE}: render it with tools/render.mjs --locale ${LOCALE}`);
        const { h, s } = i18n.captions;
        document.documentElement.lang = i18n.lang;
        document.title = h;
        document.querySelector(".caption h1").textContent = h;
        document.querySelector(".caption p").textContent = s;
    }

    const lineCount = (el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));

    // Shrinks a caption line in 0.5 px steps until it fits its line limit.
    function fitLines(el, { lines, minPx }) {
        const start = parseFloat(getComputedStyle(el).fontSize);
        let size = start;
        while (lineCount(el) > lines && size > minPx) {
            size -= 0.5;
            el.style.fontSize = `${size}px`;
        }
        if (lineCount(el) > lines) throw new Error(`"${el.textContent}" needs more than ${lines} lines even at ${minPx}px: shorten it`);
        return size === start ? null : `${start}px -> ${size}px`;
    }

    function fitCaptions() {
        const shrunk = {
            headline: fitLines(document.querySelector(".caption h1"), HEADLINE),
            subline: fitLines(document.querySelector(".caption p"), SUBLINE),
        };
        document.body.dataset.shrunk = JSON.stringify(shrunk);
    }

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = src;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`${src} missing: run the capture first`));
            document.head.append(script);
        });
    }

    async function start() {
        try {
            if (LOCALE) applyCaptions();
        } catch (e) {
            fail(e.message);
            return;
        }
        document.querySelectorAll(".window").forEach(buildWindow);
        const images = [...document.querySelectorAll("img[data-ui]")];
        images.forEach((img) => { img.src = UI_DIR + img.dataset.ui; });
        if (document.querySelector(".popup[data-focus]")) await loadScript(`${UI_DIR}rects.js`);
        void document.body.offsetHeight; // lay out now, so the caption fonts start loading
        await Promise.all([...[...document.images].map((img) => img.decode()), document.fonts.ready]);
        const hasText = document.querySelector(".caption, .tile-caption");
        if (hasText && !document.fonts.check('700 54px "Mona Sans"')) throw new Error("Mona Sans not loaded");
        if (document.querySelector(".caption")) fitCaptions();
        images.forEach((img) => { img.style.width = `${(img.naturalWidth / CAPTURE_SCALE) * scaleOf(img)}px`; });
        const framed = document.querySelector(".window ~ .popup");
        if (framed) placePopup(framed);
        const focused = document.querySelector(".shot > .popup:not(.window ~ .popup)");
        if (focused) placeFocused(focused);
        document.body.dataset.ready = "1";
    }

    document.addEventListener("DOMContentLoaded", () => start().catch((e) => fail(e.message || `an image in ${UI_DIR} is missing: run the ${BROWSER} capture first`)));
})();
