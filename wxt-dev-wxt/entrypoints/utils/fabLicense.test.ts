import { describe, expect, it } from 'vitest';
import { FAB_LICENSE_KEY, readFabLicense } from './fabLicense';

describe('readFabLicense', () => {
  it('keeps the two known licences', () => {
    expect(readFabLicense('personal')).toBe('personal');
    expect(readFabLicense('professional')).toBe('professional');
  });

  it('reads anything else as professional', () => {
    expect(readFabLicense('enterprise')).toBe('professional');
    expect(readFabLicense(undefined)).toBe('professional');
    expect(readFabLicense(null)).toBe('professional');
    expect(readFabLicense(3)).toBe('professional');
  });

  it('stores the choice under fabLicense', () => {
    expect(FAB_LICENSE_KEY).toBe('fabLicense');
  });
});
