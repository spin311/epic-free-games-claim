import { describe, expect, it } from 'vitest';
import { isAndroid } from './android.ts';

describe('isAndroid', () => {
    it('is true for Firefox for Android', () => {
        expect(isAndroid('Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0')).toBe(true);
    });

    it('is true for an Android tablet', () => {
        expect(isAndroid('Mozilla/5.0 (Android 14; Tablet; rv:162.0) Gecko/162.0 Firefox/162.0')).toBe(true);
    });

    it('is false for desktop Firefox, Chrome and Edge', () => {
        expect(isAndroid('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0')).toBe(false);
        expect(isAndroid('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36')).toBe(false);
        expect(isAndroid('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0')).toBe(false);
    });
});
