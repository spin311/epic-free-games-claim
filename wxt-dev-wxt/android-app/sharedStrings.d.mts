export interface CatalogText {
  message: string;
  placeholders?: Record<string, { content: string }>;
}
export const SHARED_STRINGS: Readonly<Record<string, string>>;
export const SHARED_PLURALS: Readonly<Record<string, string>>;
export const LANGUAGES: Readonly<Record<string, string>>;
export function toAndroidText(text: CatalogText): string;
export function sharedStringsXml(catalog: Record<string, CatalogText>, catalogName: string): string;
