import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CAPTCHA_NOTICE_ID, showCaptchaNotice } from './captchaNotice';

const MESSAGE = 'Free Game Claimer: solve the captcha and the claim will finish by itself.';
const PREFIX = '⚠ Captcha: ';

describe('showCaptchaNotice', () => {
  beforeEach(() => {
    document.title = 'Contractor: The Clean Up Part II | Epic Games Store';
  });

  afterEach(() => {
    document.getElementById(CAPTCHA_NOTICE_ID)?.remove();
  });

  const banner = () => document.getElementById(CAPTCHA_NOTICE_ID);

  it('shows a banner saying what to do, announced to screen readers', () => {
    showCaptchaNotice(document, MESSAGE, PREFIX);

    expect(banner()?.textContent).toBe(MESSAGE);
    expect(banner()?.getAttribute('role')).toBe('status');
  });

  // The captcha sits in the middle of the page.
  it('keeps the banner to the top edge, above the page, without covering it', () => {
    showCaptchaNotice(document, MESSAGE, PREFIX);

    const style = banner()!.style;
    expect(style.position).toBe('fixed');
    expect(style.top).toBe('8px');
    expect(Number(style.zIndex)).toBe(2147483647);
    expect(style.pointerEvents).toBe('auto');
    expect(style.maxWidth).not.toBe('');
  });

  it('marks the tab title, so the tab stands out among the others', () => {
    showCaptchaNotice(document, MESSAGE, PREFIX);

    expect(document.title).toBe('⚠ Captcha: Contractor: The Clean Up Part II | Epic Games Store');
  });

  it('removes the banner and gives the title back', () => {
    const notice = showCaptchaNotice(document, MESSAGE, PREFIX);

    notice.remove();

    expect(banner()).toBeNull();
    expect(document.title).toBe('Contractor: The Clean Up Part II | Epic Games Store');
  });

  // Epic's app sets its own titles as the checkout moves on.
  it("leaves a title the page set meanwhile, and strips the mark if the page kept it", () => {
    const notice = showCaptchaNotice(document, MESSAGE, PREFIX);
    document.title = 'Checkout | Epic Games Store';

    notice.remove();
    expect(document.title).toBe('Checkout | Epic Games Store');

    document.title = 'Store';
    const again = showCaptchaNotice(document, MESSAGE, PREFIX);
    document.title = `${PREFIX}Checkout`;
    again.remove();
    expect(document.title).toBe('Checkout');
  });

  it('shows one banner and one mark however often it is called', () => {
    showCaptchaNotice(document, MESSAGE, PREFIX);
    const notice = showCaptchaNotice(document, MESSAGE, PREFIX);

    expect(document.querySelectorAll(`#${CAPTCHA_NOTICE_ID}`)).toHaveLength(1);
    expect(document.title).toBe('⚠ Captcha: Contractor: The Clean Up Part II | Epic Games Store');

    notice.remove();
    expect(document.title).toBe('Contractor: The Clean Up Part II | Epic Games Store');
  });

  // Browsers strip and collapse whitespace when reading document.title, so
  // a page with no title reads back as "⚠ Captcha:", without the space.
  it('gives an empty title back, as browsers read titles', () => {
    let stored = '';
    Object.defineProperty(document, 'title', {
      configurable: true,
      get: () => stored.replace(/\s+/g, ' ').trim(),
      set: (value: string) => { stored = value; },
    });
    try {
      const notice = showCaptchaNotice(document, MESSAGE, PREFIX);
      expect(document.title).toBe('⚠ Captcha:');

      notice.remove();

      expect(document.title).toBe('');
    } finally {
      delete (document as unknown as { title?: string }).title;
    }
  });

  // A wait with nothing for the user to do: the tab needn't stand out among the others.
  it('leaves the title alone when given no mark', () => {
    const notice = showCaptchaNotice(document, MESSAGE);
    expect(banner()?.textContent).toBe(MESSAGE);
    expect(document.title).toBe('Contractor: The Clean Up Part II | Epic Games Store');

    document.title = 'Checkout | Epic Games Store';
    notice.remove();

    expect(banner()).toBeNull();
    expect(document.title).toBe('Checkout | Epic Games Store');
  });

  it('can be removed twice', () => {
    const notice = showCaptchaNotice(document, MESSAGE, PREFIX);

    notice.remove();
    notice.remove();

    expect(banner()).toBeNull();
    expect(document.title).toBe('Contractor: The Clean Up Part II | Epic Games Store');
  });
});
