import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPublicAiCreationEnabled, isPublicTransactionEnabled } from './config';

afterEach(() => vi.unstubAllGlobals());

describe('release transaction visibility', () => {
  it.each(['develop', 'trial'])('keeps %s UAT workflows available', (envVersion) => {
    vi.stubGlobal('wx', { getAccountInfoSync: () => ({ miniProgram: { envVersion } }) });
    expect(isPublicTransactionEnabled()).toBe(true);
    expect(isPublicAiCreationEnabled()).toBe(true);
  });

  it('freezes transaction CTAs in the published release', () => {
    vi.stubGlobal('wx', { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }) });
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
