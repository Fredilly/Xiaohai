import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPublicAiCreationEnabled, isPublicTransactionEnabled } from './config';

afterEach(() => vi.unstubAllGlobals());

describe('release transaction visibility', () => {
  it('keeps develop UAT workflows available', () => {
    vi.stubGlobal('wx', {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    });
    expect(isPublicTransactionEnabled()).toBe(true);
    expect(isPublicAiCreationEnabled()).toBe(true);
  });

  it.each(['trial', 'release'] as const)('freezes transaction CTAs in %s', (envVersion) => {
    vi.stubGlobal('wx', { getAccountInfoSync: () => ({ miniProgram: { envVersion } }) });
    expect(isPublicTransactionEnabled()).toBe(false);
    expect(isPublicAiCreationEnabled()).toBe(false);
  });

  it('fails closed when account environment is unknown or unavailable', () => {
    vi.stubGlobal('wx', { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'unknown' } }) });
    expect(isPublicTransactionEnabled()).toBe(false);
    expect(isPublicAiCreationEnabled()).toBe(false);
    vi.stubGlobal('wx', {});
    expect(isPublicTransactionEnabled()).toBe(false);
    expect(isPublicAiCreationEnabled()).toBe(false);
  });
});
