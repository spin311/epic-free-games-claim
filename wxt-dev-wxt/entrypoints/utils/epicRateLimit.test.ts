import { describe, expect, it } from 'vitest';
import { describeEpicRateLimit, isEpicRateLimited, isEpicRateLimitedInRoots } from './epicRateLimit';

function makeDoc(html: string, title = ''): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.title = title;
  doc.body.innerHTML = html;
  return doc;
}

describe('isEpicRateLimited', () => {
  it('detects rate limit from page title', () => {
    const doc = makeDoc('<p>Please wait</p>', 'Error 429 - Too Many Requests');
    expect(isEpicRateLimited(doc)).toBe(true);
  });

  it('detects rate limit inside a checkout dialog or alert', () => {
    const doc = makeDoc('<div role="dialog"><p>Rate limit exceeded. Please wait a few minutes before trying again.</p></div>');
    expect(isEpicRateLimited(doc)).toBe(true);
  });

  it('detects Epic "visiting our service too frequent" message in heading', () => {
    const doc = makeDoc('<h1>Sorry, you are visiting our service too frequent.</h1>');
    expect(isEpicRateLimited(doc)).toBe(true);
  });

  it('ignores normal game pages even if game description mentions rate or limit', () => {
    const doc = makeDoc('<main><p>Frame rate and speed limit racing simulator</p></main>', 'Free Game - Epic Games Store');
    expect(isEpicRateLimited(doc)).toBe(false);
  });

  it('ignores oversized wrapper elements to prevent false positives', () => {
    const longText = 'Too many requests '.padEnd(600, 'x');
    const doc = makeDoc(`<div role="dialog">${longText}</div>`);
    expect(isEpicRateLimited(doc)).toBe(false);
  });
});

describe('isEpicRateLimitedInRoots', () => {
  it('returns true if any frame document shows a rate limit', () => {
    const top = makeDoc('<button>Get</button>', 'Store');
    const frame = makeDoc('<div role="alert">Too many requests</div>');
    expect(isEpicRateLimitedInRoots([top, frame])).toBe(true);
  });

  it('returns false when no frame shows a rate limit', () => {
    const top = makeDoc('<button>Get</button>', 'Store');
    const frame = makeDoc('<button>Place Order</button>');
    expect(isEpicRateLimitedInRoots([top, frame])).toBe(false);
  });
});

describe('describeEpicRateLimit', () => {
  it('includes sanitized page title when present', () => {
    const doc = makeDoc('', '429 Too Many Requests');
    expect(describeEpicRateLimit(doc)).toBe('rate limit detected on "429 Too Many Requests"');
  });

  it('falls back when title is empty', () => {
    const doc = makeDoc('', '');
    expect(describeEpicRateLimit(doc)).toBe('rate limit detected');
  });
});
