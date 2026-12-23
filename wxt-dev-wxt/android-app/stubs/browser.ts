// `wxt/browser` in the listing bundle. Texts are the app's own, so no message is ever looked up.
export const browser = {
    i18n: { getMessage: () => "", getUILanguage: () => "en" },
    runtime: { id: "android", getURL: (path: string) => path },
};
