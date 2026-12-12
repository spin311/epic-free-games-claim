import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";

// Patterns that indicate Epic Games / Cloudflare HTTP 429 or checkout rate limiting
// when claim tabs are forced to English (withEpicEnglishLocale).
const RATE_LIMIT_PATTERNS = [
  /\btoo many requests\b/i,
  /\brate[\s-]+limit(?:ed|ing)?\b/i,
  /\berror\s*429\b/i,
  /\bhttp\s*429\b/i,
  /\bvisiting our service too frequent/i,
  /\bplease wait a (?:few )?minutes before trying again\b/i,
];

const RATE_LIMIT_SELECTORS = [
  '[role="alert"]',
  '[role="dialog"]',
  '[data-testid="purchase-error"]',
  'h1',
  'h2',
];

function matchesRateLimit(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  return RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Checks a single Document for visible Epic or Cloudflare rate-limit notices.
 * Only inspects page title and alert/dialog/heading elements to avoid false
 * positives from game descriptions.
 */
export function isEpicRateLimited(doc: Document): boolean {
  if (matchesRateLimit(doc.title)) return true;

  for (const selector of RATE_LIMIT_SELECTORS) {
    const elements = doc.querySelectorAll<HTMLElement>(selector);
    for (const element of elements) {
      const text = element.textContent ?? "";
      // Keep matching bounded to short UI notices, not full-page wrappers.
      if (text.length <= 500 && matchesRateLimit(text)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Checks the top document and any reachable same-origin checkout iframes
 * for an Epic rate-limit notice.
 */
export function isEpicRateLimitedInRoots(roots: Document[]): boolean {
  return roots.some((root) => isEpicRateLimited(root));
}

/**
 * Produces a short, sanitized diagnostic reason when a rate limit is detected.
 */
export function describeEpicRateLimit(doc: Document): string {
  const title = scrubText(doc.title, 80);
  return title ? `rate limit detected on "${title}"` : "rate limit detected";
}
