import { afterEach, describe, expect, it, vi } from 'vitest';
import { getApiBaseUrl, isPublicAiCreationEnabled, isPublicTransactionEnabled } from './config';

function useWeChatEnvironment(envVersion: 'develop' | 'trial' | 'release') {
  vi.stubGlobal('wx', {
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('Issue #76 Mini Program device API environment mapping', () => {
  it('maps the development build to the configured staging HTTPS origin', () => {
    useWeChatEnvironment('develop');
    const url = getApiBaseUrl();
    expect(url).toBe('https://staging-api.pamboo.asia');
    expect(url).toMatch(/^https:\/\//);
    expect(url).not.toMatch(/(?:127\.0\.0\.1|localhost)/);
  });

  it.each(['trial', 'release'] as const)(
    '%s maps to the approved production HTTPS API origin',
    (envVersion) => {
      useWeChatEnvironment(envVersion);
      expect(getApiBaseUrl()).toBe('https://api.pamboo.asia');
    },
  );

  it('enables preview transaction/AI UI only in the development build', () => {
    for (const [version, expected] of [
      ['develop', true],
      ['trial', false],
      ['release', false],
    ] as const) {
      useWeChatEnvironment(version);
      expect(isPublicTransactionEnabled()).toBe(expected);
      expect(isPublicAiCreationEnabled()).toBe(expected);
    }
  });

  it('fails closed on unknown WeChat environment instead of selecting live production', () => {
    vi.stubGlobal('wx', {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: 'unknown' } }),
    });
    expect(() => getApiBaseUrl()).toThrow('Unsupported WeChat environment version');
  });
});
