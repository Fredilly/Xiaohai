import { describe, expect, it, vi } from 'vitest';
import {
  expireSessionIfCurrent,
  installSessionExpiryInterceptor,
  requestBearerToken,
} from './session-expiry';

const tokenKey = 'staff_session_token';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
    set: (key: string, value: string) => data.set(key, value),
    has: (key: string) => data.has(key),
  };
}

describe('session expiry interceptor', () => {
  it('reads only a bearer authorization header', () => {
    expect(requestBearerToken({ authorization: 'Bearer abc' })).toBe('abc');
    expect(requestBearerToken({ Authorization: 'Basic abc' })).toBeNull();
    expect(requestBearerToken(undefined)).toBeNull();
  });

  it('clears the matching session once and ignores a late old-token 401', () => {
    const storage = memoryStorage({ [tokenKey]: 'new-token' });
    const expired = vi.fn();
    expect(expireSessionIfCurrent(storage, 'old-token', expired, tokenKey)).toBe(false);
    expect(storage.getItem(tokenKey)).toBe('new-token');
    expect(expired).not.toHaveBeenCalled();

    expect(expireSessionIfCurrent(storage, 'new-token', expired, tokenKey)).toBe(true);
    expect(storage.getItem(tokenKey)).toBeNull();
    expect(expired).toHaveBeenCalledTimes(1);

    expect(expireSessionIfCurrent(storage, 'new-token', expired, tokenKey)).toBe(false);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it('does not fire for non-401 responses and does not clear a newer login', async () => {
    const storage = memoryStorage({ [tokenKey]: 'current' });
    const expired = vi.fn();
    const responses = [{ status: 200 } as Response, { status: 401 } as Response];
    const fetchImpl = vi.fn(() => Promise.resolve(responses.shift()!));
    const target = { fetch: fetchImpl as unknown as typeof fetch };
    const uninstall = installSessionExpiryInterceptor({
      storage,
      onExpired: expired,
      tokenKey,
      target,
    });
    await target.fetch('/first', { headers: { authorization: 'Bearer current' } });
    expect(expired).not.toHaveBeenCalled();

    storage.set(tokenKey, 'relogin');
    const late = target.fetch('/late', { headers: { authorization: 'Bearer current' } });
    storage.set(tokenKey, 'relogin');
    await late;
    expect(storage.getItem(tokenKey)).toBe('relogin');
    expect(expired).not.toHaveBeenCalled();
    uninstall();
  });

  it('ignores a 401 from a non-API request', async () => {
    const storage = memoryStorage({ [tokenKey]: 'current' });
    const expired = vi.fn();
    const target = {
      fetch: vi.fn(() => Promise.resolve({ status: 401 } as Response)) as unknown as typeof fetch,
    };
    installSessionExpiryInterceptor({ storage, onExpired: expired, tokenKey, target });
    await target.fetch('https://example.invalid/image.png', {
      headers: { authorization: 'Bearer current' },
    });
    expect(storage.getItem(tokenKey)).toBe('current');
    expect(expired).not.toHaveBeenCalled();
  });
});
