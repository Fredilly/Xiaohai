export const STAFF_TOKEN_KEY = 'staff_session_token';

type StorageLike = Pick<Storage, 'getItem' | 'removeItem'>;

/** Extract the bearer token actually used by this request, if any. */
export function requestBearerToken(headers?: HeadersInit): string | null {
  if (!headers) return null;
  let value: string | null = null;
  if (headers instanceof Headers) {
    value = headers.get('authorization');
  } else if (Array.isArray(headers)) {
    value = headers.find(([key]) => key.toLowerCase() === 'authorization')?.[1] ?? null;
  } else {
    value =
      Object.entries(headers).find(([key]) => key.toLowerCase() === 'authorization')?.[1] ?? null;
  }
  return value?.startsWith('Bearer ') ? value.slice('Bearer '.length) : null;
}

/**
 * Ends the session only when the 401 belongs to the token that is still
 * current. A late response from an old request can never clear a new login.
 */
export function expireSessionIfCurrent(
  storage: StorageLike,
  sentToken: string | null,
  onExpired: () => void,
  tokenKey = STAFF_TOKEN_KEY,
): boolean {
  const current = storage.getItem(tokenKey);
  if (!sentToken || !current || sentToken !== current) return false;
  storage.removeItem(tokenKey);
  onExpired();
  return true;
}

/** Default scope: only requests to this API's /api/ paths may end a session. */
export function isApiRequest(input: RequestInfo | URL): boolean {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    return new URL(raw, 'http://local.invalid').pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/** Installs one fetch-level 401 handler; returns an uninstall function. */
export function installSessionExpiryInterceptor(options: {
  storage: StorageLike;
  onExpired: () => void;
  tokenKey?: string;
  fetchImpl?: typeof fetch;
  target?: { fetch: typeof fetch };
  isSessionRequest?: (input: RequestInfo | URL) => boolean;
}): () => void {
  const target = options.target ?? globalThis;
  const original = options.fetchImpl ?? target.fetch.bind(target);
  const wrapped: typeof fetch = async (input, init) => {
    const sentToken = requestBearerToken(init?.headers);
    const response = await original(input, init);
    if (response.status === 401 && (options.isSessionRequest ?? isApiRequest)(input)) {
      expireSessionIfCurrent(options.storage, sentToken, options.onExpired, options.tokenKey);
    }
    return response;
  };
  target.fetch = wrapped;
  return () => {
    if (target.fetch === wrapped) target.fetch = original;
  };
}
