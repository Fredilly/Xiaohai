import { describe, expect, it, vi } from 'vitest';
import { createWithdrawal, listWithdrawals } from './commission';
import { CommerceApiError, request } from './commerce';

vi.mock('../config', () => ({ isPublicTransactionEnabled: () => false }));
vi.mock('./commerce', () => ({
  request: vi.fn().mockResolvedValue({ withdrawals: [] }),
  CommerceApiError: class CommerceApiError extends Error {
    constructor(readonly status: number) {
      super(`Commerce API ${status}`);
    }
  },
}));

describe('release commission service request boundary', () => {
  it('cannot post a withdrawal even when called without the UI', async () => {
    await expect(createWithdrawal(100, 'safe-key')).rejects.toBeInstanceOf(CommerceApiError);
    expect(request).not.toHaveBeenCalled();
  });

  it('continues to read historical withdrawal records', async () => {
    await expect(listWithdrawals()).resolves.toEqual({ withdrawals: [] });
    expect(request).toHaveBeenCalledWith('/api/v1/commissions/withdrawals');
  });
});
