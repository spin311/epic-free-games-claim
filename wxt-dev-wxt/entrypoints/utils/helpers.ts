import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";

export function getRndInteger(min: number, max: number) {
    return Math.floor(Math.random() * (max - min + 1) ) + min;
}

export function isVisible(el: HTMLElement) {
    return el && el.style && el.style.visibility !== 'hidden' && el.style.display !== 'none';
}

export async function waitForElement(document: Document | HTMLElement, selector: string, timeout = 500, maxRetry = 10): Promise<HTMLElement | null> {
    return waitForMatch(() => document.querySelector(selector) as HTMLElement | null, timeout, maxRetry);
}

export async function waitForMatch<T extends HTMLElement>(find: () => T | null, timeout = 500, maxRetry = 10): Promise<T | null> {
    for (let retry = 0; retry < maxRetry; retry++) {
        const el = find();
        if (el && isVisible(el)) {
            return el;
        }
        await wait(timeout);
    }
    return null;
}

export async function waitForAllElements(document: Document, selector: string, timeout = 500, maxRetry = 10): Promise<NodeListOf<HTMLElement> | null> {
    let retry = 0;
    let el;
    let visible = false;
    while (retry < maxRetry) {
            el = document.querySelectorAll(selector) as NodeListOf<HTMLElement>;
            visible = Array.from(el).every((e: HTMLElement) => isVisible(e));
        if (el && visible) {
            return el;
        }
        await wait(timeout);
        retry++;
    }
    return null;
}


export function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function clickWhenVisible(selector: string, doc: Document | HTMLElement = document) {
    const el = await waitForElement(doc, selector);
    await wait(getRndInteger(100, 500));
    realClick(el);
}

export function realClick(el: HTMLElement | null) {
    if (el === null) return;
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

// Visible text outlasts positional or hashed-class selectors on Epic's often-changing markup.
export function findButtonByText(root: Document | HTMLElement, text: string): HTMLButtonElement | null {
    const target = text.trim().toLowerCase();
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
    return buttons.find((btn) => (btn.textContent ?? '').trim().toLowerCase() === target) ?? null;
}

// Epic's buy button is a hashed-class _sidebarBuyButton_<hash>; the older data-testid form is matched
// too. Only "Get" means a free, unowned game: "In Library" must never be clicked (it hands off to the
// Epic launcher), and other "Get" buttons on the page are add-ons'.
const EPIC_BUY_BUTTON_SELECTOR = '[data-testid="purchase-cta-button"], button[class*="_sidebarBuyButton_"]';

// Epic's own labels in its 16 store languages (its messages epic.purchase.action.in_library, .buy_now and
// epic.common.action.loading, read Dec 15 2026). A signed-in account's page can come in the account's
// language despite ?lang=en-US (#189, #193). "Get" stays English only: the checkout is read in English.
const EPIC_OWNED_LABELS = labelSet([
    'In Library', 'في المكتبة', 'In der Bibliothek', 'In Bibliothek', 'En la biblioteca', 'En biblioteca',
    'Dans la bibliothèque', 'Nella libreria', 'ライブラリに所有', '라이브러리에 있음', 'W bibliotece', 'Na Biblioteca',
    'В библиотеке', 'ในไลบรารี', 'Kütüphanede', '已在库中', '在收藏庫中',
]);
export const EPIC_LOADING_LABELS = labelSet([
    'Loading', 'جارٍ التحميل', 'Wird geladen', 'Cargando', 'Chargement', 'Caricamento in corso', 'ロード中',
    '불러오는 중', 'Ładowanie', 'Carregando', 'Загрузка', 'กำลังโหลด', 'Yükleniyor', '正在载入', '正在載入',
]);
export const EPIC_BUY_NOW_LABELS = labelSet([
    'Buy Now', 'اشترِ الآن', 'Jetzt kaufen', 'Comprar ahora', 'Cómpralo ya', 'Acheter', 'Compra ora', '今すぐ購入',
    '지금 구매', 'Kup teraz', 'Compre agora', 'Купить сейчас', 'ซื้อเลยตอนนี้', 'Hemen Kap', '立即购买', '立即購買',
]);

function labelSet(labels: string[]): ReadonlySet<string> {
    return new Set(labels.map(normalizeEpicLabel));
}

export function normalizeEpicLabel(text: string): string {
    return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function findEpicBuyButtonsByLabel(root: Document | HTMLElement, labels: ReadonlySet<string>): HTMLButtonElement[] {
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>(EPIC_BUY_BUTTON_SELECTOR));
    return buttons.filter((btn) => labels.has(normalizeEpicLabel(btn.textContent ?? '')));
}

function findEpicBuyButtonByLabel(root: Document | HTMLElement, labels: ReadonlySet<string>): HTMLButtonElement | null {
    return findEpicBuyButtonsByLabel(root, labels)[0] ?? null;
}

const EPIC_GET_LABELS = labelSet(['Get']);

export function findEpicGetButton(root: Document | HTMLElement): HTMLButtonElement | null {
    return findEpicBuyButtonByLabel(root, EPIC_GET_LABELS);
}

// Only the buy button itself saying so counts: no buy button at all means the
// page changed (or never rendered), which is a failure to retry.
export function isEpicGameOwned(root: Document | HTMLElement): boolean {
    return findEpicBuyButtonByLabel(root, EPIC_OWNED_LABELS) !== null;
}

// An owned add-on's button counts too.
export function countEpicOwnedButtons(root: Document | HTMLElement): number {
    return findEpicBuyButtonsByLabel(root, EPIC_OWNED_LABELS).length;
}

// Epic's pages always carry a 0x0 hCaptcha frame, and a solved challenge's frame keeps its size but
// is hidden, so only a sized, visible frame means a challenge is waiting for a person.
export function isCaptchaShown(root: Document | HTMLElement): boolean {
    return Array.from(root.querySelectorAll<HTMLIFrameElement>('iframe[src*="hcaptcha.com"]')).some((frame) => {
        const rect = frame.getBoundingClientRect();
        const view = frame.ownerDocument.defaultView;
        const isHidden = view?.getComputedStyle(frame).visibility === 'hidden';
        return rect.width > 0 && rect.height > 0 && !isHidden;
    });
}

// Epic's checkout is a same-origin iframe inside a dialog with no stable container around it;
// cross-origin frames such as hCaptcha's are skipped.
export function sameOriginFrameDocuments(root: Document): Document[] {
    return Array.from(root.querySelectorAll('iframe')).flatMap((frame) => {
        try {
            return frame.contentDocument ? [frame.contentDocument] : [];
        } catch {
            return []; // cross-origin
        }
    });
}

// Epic's page can have several role="dialog" elements at once, so all are scanned.
export function findDeviceNotSupportedContinue(root: Document | HTMLElement): HTMLButtonElement | null {
    const dialogs = Array.from(root.querySelectorAll<HTMLElement>('[role="dialog"]'));
    for (const dialog of dialogs) {
        if (/not\s+(supported|compatible)/i.test(dialog.textContent ?? '')) {
            const button = findButtonByText(dialog, 'Continue');
            if (button) return button;
        }
    }
    return null;
}

// IndieGala's own script covers mature-content freebies with this dialog (a client-side cookie gate);
// the page under it is complete, so the dialog is dismissed as a visitor would.
export function findAdultCheckConfirm(root: Document | HTMLElement): HTMLAnchorElement | null {
    return root.querySelector<HTMLAnchorElement>('a.adult-check-confirm');
}

export async function waitForPageLoad() {
    if (!isDocumentReady()) {
        await new Promise<void>(resolve => {
            document.addEventListener('DOMContentLoaded', () => resolve(), {once: true});
        });
    }
}

function isDocumentReady() {
    const state = document.readyState;
    return state === 'complete' || state === 'interactive';
}

// An old append-style write stored [1, 1, ...] instead of a number, so a stored list is read as its sum.
export function readCounter(stored: unknown): number {
    if (typeof stored === "number") return stored;
    if (!Array.isArray(stored)) return 0;
    return stored.reduce((sum: number, item) => sum + (typeof item === "number" ? item : 0), 0);
}

export async function incrementCounter(value: number = 1) {
    await setStorageItem("counter", readCounter(await getStorageItem<unknown>("counter")) + value);
}
