// Every text a claim step matches, in one place. Epic's own messages in its 16 store languages were read
// from a free game's product page on Dec 17 2026 (epic.purchase.action.get, epic.purchase.compatibility.*,
// epic.common.action.continue), the region and error pages' and the free order's on Dec 18 2026
// (epic.pdp.content_gate.region.title, epic.pdp.content_gate.error.title, epic.purchase.action.add_to_library,
// which the checkout shows in lower case: "Add to library", Turkish "Kütüphaneye ekle", #391);
// In Library, Loading and Buy Now on Dec 15 2026. A signed-in account's page can come in the account's
// language despite ?lang=en-US (#189, #193, #302). '取得' and '加入資料庫' are the browser's own translation (#540).
export interface EpicLabels {
    get: ReadonlySet<string>;
    owned: ReadonlySet<string>;
    loading: ReadonlySet<string>;
    buyNow: ReadonlySet<string>;
    deviceNotSupported: readonly string[];
    continueLabel: ReadonlySet<string>;
    freeOrder: ReadonlySet<string>;
    paidOrder: ReadonlySet<string>;
    consent: ReadonlySet<string>;
    total: ReadonlySet<string>;
    done: readonly string[];
    regionGate: readonly string[];
    errorGate: ReadonlySet<string>;
    fromPage: boolean;
}

export function normalizeEpicLabel(text: string): string {
    return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function labelSet(labels: readonly string[]): ReadonlySet<string> {
    return new Set(labels.map(normalizeEpicLabel));
}

function phraseList(phrases: readonly string[]): readonly string[] {
    return phrases.map(normalizeEpicLabel);
}

// An entry with a "{...}" placeholder matches as a prefix up to it ("Add funds {price}").
export function hasLabel(labels: ReadonlySet<string>, text: string): boolean {
    const normalized = normalizeEpicLabel(text);
    if (labels.has(normalized)) return true;
    for (const label of labels) {
        const placeholder = label.indexOf('{');
        if (placeholder > 0 && normalized.startsWith(label.slice(0, placeholder))) return true;
    }
    return false;
}

export function containsPhrase(phrases: readonly string[], text: string): boolean {
    const normalized = normalizeEpicLabel(text);
    return phrases.some((phrase) => normalized.includes(phrase));
}

// "Pay Now" on an account with no saved payment method (Dec 14 2026), "Pay €3.99", "Purchase": paid,
// never clicked. Not "Buy" or "Pay with PayPal": the store page and a payment method.
export const PAID_ORDER_PATTERN = /^(?:place (?:your )?order|complete order|pay(?: now| .*\d)?|(?:complete |confirm )?purchase)$/;

export function isPaidOrderLabel(labels: EpicLabels, text: string): boolean {
    return hasLabel(labels.paidOrder, text) || PAID_ORDER_PATTERN.test(normalizeEpicLabel(text));
}

export const BUILT_IN_EPIC_LABELS: EpicLabels = {
    get: labelSet([
        'Get', 'اقتناء', 'Holen', 'Obtener', 'Obtenir', 'Ottieni', '入手', '받기', 'Zdobądź', 'Obter',
        'Получить', 'ดาวน์โหลด', 'Al', '获取', '獲取', '取得',
    ]),
    owned: labelSet([
        'In Library', 'في المكتبة', 'In der Bibliothek', 'In Bibliothek', 'En la biblioteca', 'En biblioteca',
        'Dans la bibliothèque', 'Nella libreria', 'ライブラリに所有', '라이브러리에 있음', 'W bibliotece', 'Na Biblioteca',
        'В библиотеке', 'ในไลบรารี', 'Kütüphanede', '已在库中', '在收藏庫中',
    ]),
    loading: labelSet([
        'Loading', 'جارٍ التحميل', 'Wird geladen', 'Cargando', 'Chargement', 'Caricamento in corso', 'ロード中',
        '불러오는 중', 'Ładowanie', 'Carregando', 'Загрузка', 'กำลังโหลด', 'Yükleniyor', '正在载入', '正在載入',
    ]),
    buyNow: labelSet([
        'Buy Now', 'اشترِ الآن', 'Jetzt kaufen', 'Comprar ahora', 'Cómpralo ya', 'Acheter', 'Compra ora', '今すぐ購入',
        '지금 구매', 'Kup teraz', 'Compre agora', 'Купить сейчас', 'ซื้อเลยตอนนี้', 'Hemen Kap', '立即购买', '立即購買',
    ]),
    deviceNotSupported: phraseList([
        'not supported', 'not compatible',
        'الجهاز غير مدعوم', 'هذا المنتج غير متوافق مع جهازك الحالي',
        'Gerät wird nicht unterstützt', 'Dieses Produkt ist mit deinem aktuellen Gerät nicht kompatibel',
        'Dispositivo no compatible', 'Este producto no es compatible con tu dispositivo actual',
        'Appareil non compatible', "Ce produit n'est pas compatible avec votre appareil",
        'Dispositivo non supportato', 'Questo prodotto non è compatibile col dispositivo che stai utilizzando',
        'デバイスはサポートされていません', 'この製品はご利用のデバイスに対応していません',
        '지원되지 않는 기기', '이 제품은 해당 기기와 호환되지 않습니다',
        'Urządzenie nie jest obsługiwane', 'Ten produkt nie jest kompatybilny z używanym przez Ciebie urządzeniem',
        'Dispositivo incompatível', 'Este produto não é compatível com seu dispositivo atual',
        'Устройство не поддерживается', 'Этот продукт несовместим с вашим текущим устройством',
        'อุปกรณ์ไม่รองรับ', 'อุปกรณ์ปัจจุบันของคุณไม่รองรับผลิตภัณฑ์นี้',
        'Cihaz desteklenmiyor', 'Bu ürün mevcut cihazınla uyumlu değil',
        '设备不受支持', '此产品与您当前的设备不兼容',
        '裝置不支援', '此產品與你目前的裝置不相容',
    ]),
    continueLabel: labelSet([
        'Continue', 'متابعة', 'Weiter', 'Continuar', 'Continuer', 'Continua', '続ける', '계속', 'Kontynuuj',
        'Продолжить', 'ดำเนินการต่อ', 'Devam Et', '继续', '繼續',
    ]),
    freeOrder: labelSet([
        'Add to Library', 'أضف إلى المكتبة', 'Zur Bibliothek hinzufügen', 'Añadir a la biblioteca', 'Agregar a la biblioteca',
        'Ajouter à la bibliothèque', 'Aggiungi alla libreria', 'ライブラリに追加', '라이브러리에 추가', 'Dodaj do biblioteki',
        'Adicionar à Biblioteca', 'Добавить в библиотеку', 'เพิ่มไปยังไลบรารี', 'Kütüphaneye Ekle', '添加到库', '新增至收藏庫', '加入資料庫',
    ]),
    paidOrder: labelSet([
        'place order', 'place your order', 'complete order', 'pay now', 'purchase', 'complete purchase', 'confirm purchase',
    ]),
    consent: labelSet(['i accept']),
    total: labelSet(['total', 'order total', 'total:', 'order total:']),
    done: phraseList(['thanks for your order', "it's all yours", 'it’s all yours', 'has been added to your library']),
    regionGate: phraseList([
        'unavailable in your platform or region', 'unavailable in your region',
        'هذا المحتوى غير متوفر حاليًا لمنصتك أو في منطقتك',
        'Dieser Inhalt ist für deine Plattform oder in deiner Region derzeit nicht verfügbar',
        'Este contenido no se encuentra actualmente disponible en tu plataforma o región',
        'Este contenido no está disponible actualmente en tu plataforma o región',
        'Ce contenu est actuellement indisponible sur votre plateforme ou dans votre région',
        'Questo contenuto non è attualmente disponibile sulla tua piattaforma o nella tua regione',
        'このコンテンツはお客様のプラットフォームまたは地域では現在ご利用になれません',
        '본 게임의 대한민국 출시 절차를 확인 또는 준비 중입니다',
        'Produkt jest obecnie niedostępny na Twojej platformie lub w Twoim regionie',
        'Este conteúdo está indisponível no momento em sua plataforma ou região',
        'Этот контент в настоящее время недоступен на вашей платформе или в вашем регионе',
        'ขณะนี้เนื้อหานี้ไม่พร้อมให้บริการบนแพลตฟอร์มหรือในภูมิภาคของคุณ',
        'Bu içerik şu anda platformunda veya bölgende mevcut değil',
        '当前在您所在平台或地区不可用',
        '此內容目前並未在你所使用的平台或你所在的地區中開放',
    ]),
    // Whole messages: the region message starts with the same words in some languages.
    errorGate: labelSet([
        'This content is currently unavailable.', 'هذا المحتوى غير متوفر حاليًا.', 'Dieser Inhalt ist derzeit nicht verfügbar.',
        'Este contenido no se encuentra actualmente disponible.', 'Este contenido no está disponible en este momento.',
        'Ce contenu est actuellement indisponible.', 'Questo contenuto non è attualmente disponibile.',
        'このコンテンツは現在ご利用になれません。', '이 콘텐츠는 현재 이용할 수 없습니다.', 'Zawartość jest obecnie niedostępna.',
        'Este conteúdo está indisponível no momento.', 'Этот контент в настоящее время недоступен.',
        'เนื้อหานี้ไม่พร้อมใช้งานในขณะนี้', 'Bu içerik şu anda mevcut değil.', '此内容当前不可用。', '此內容目前無法使用。',
    ]),
    fromPage: false,
};
