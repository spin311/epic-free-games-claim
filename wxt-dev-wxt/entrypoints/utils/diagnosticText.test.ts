import { describe, it, expect } from 'vitest';
import { describeError, scrubText } from './diagnosticText';

describe('scrubText', () => {
  it('keeps plain text on one line', () => {
    expect(scrubText('  Enter your\n date of birth  ', 80)).toBe('Enter your date of birth');
  });

  it('drops links, short links and e-mail addresses', () => {
    const text = scrubText('see https://example.com/a?token=secret or epic.gm/age/AB12CD, mail someone@example.com', 200);
    expect(text).not.toContain('secret');
    expect(text).not.toContain('AB12CD');
    expect(text).not.toContain('someone@example.com');
  });

  it.each([
    'epic.gm./age/SYNTHETIC',
    '192.0.2.1/checkout?token=SYNTHETIC',
  ])('drops a link without a scheme: %s', (link) => {
    expect(scrubText(`fetch ${link} failed`, 80)).toBe('fetch … failed');
  });

  it('cuts long text with an ellipsis', () => {
    const text = scrubText('x'.repeat(100), 20);
    expect(text).toHaveLength(20);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('describeError', () => {
  it('names a Chrome error and where it was thrown, without the extension id', () => {
    const error = new TypeError("Cannot read properties of undefined (reading 'elements')");
    error.stack = `TypeError: Cannot read properties of undefined (reading 'elements')\n    at Object.getEpicGamesList (chrome-extension://abcdefghijklmnop/background.js:2:4567)\n    at async Object.runStoreCheck (chrome-extension://abcdefghijklmnop/background.js:2:1234)`;

    const text = describeError(error);

    expect(text).toBe("TypeError: Cannot read properties of undefined (reading 'elements') (at Object.getEpicGamesList background.js:2:4567)");
    expect(text).not.toContain('abcdefghijklmnop');
  });

  it("reads Firefox's stack format", () => {
    const error = new Error('boom');
    error.stack = 'checkGog@moz-extension://0f1e2d3c-uuid/background.js:3:210\nrun@moz-extension://0f1e2d3c-uuid/background.js:3:99';

    expect(describeError(error)).toBe('Error: boom (at checkGog background.js:3:210)');
  });

  it('describes a rejection that is not an Error', () => {
    expect(describeError('plain text')).toBe('plain text');
    expect(describeError({ message: 'Could not establish connection. Receiving end does not exist.' }))
      .toBe('Could not establish connection. Receiving end does not exist.');
    expect(describeError(undefined)).toBe('undefined');
  });

  it('cuts a long message but keeps where it was thrown', () => {
    const error = new Error('x'.repeat(500));
    error.stack = 'Error\n    at checkGog (chrome-extension://abc/background.js:3:210)';

    const text = describeError(error);

    expect(text.endsWith('(at checkGog background.js:3:210)')).toBe(true);
    expect(text.length).toBeLessThan(220);
  });

  it("drops a link from an error's message", () => {
    const error = new Error('fetch https://store.epicgames.com/checkout?purchaseToken=secret failed');
    error.stack = '';

    expect(describeError(error)).not.toContain('secret');
  });
});
