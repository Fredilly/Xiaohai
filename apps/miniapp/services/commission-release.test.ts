import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelWithdrawal, createWithdrawal, listWithdrawals } from './commission';
import { CommerceApiError, request } from './commerce';

const releaseMode = vi.hoisted(() => ({ transactionsEnabled: false }));
vi.mock('../config', () => ({ isPublicTransactionEnabled: () => releaseMode.transactionsEnabled }));
vi.mock('./commerce', () => ({
  request: vi.fn().mockResolvedValue({ withdrawals: [] }),
  CommerceApiError: class CommerceApiError extends Error {
    constructor(readonly status: number) {
      super(`Commerce API ${status}`);
    }
  },
}));

beforeEach(() => {
  releaseMode.transactionsEnabled = false;
  vi.clearAllMocks();
});

describe('release commission service request boundary', () => {
  it('cannot post a withdrawal even when called without the UI', async () => {
    await expect(createWithdrawal(100, 'safe-key')).rejects.toBeInstanceOf(CommerceApiError);
    expect(request).not.toHaveBeenCalled();
  });

  it('cannot cancel an existing withdrawal through a stale published client', async () => {
    await expect(cancelWithdrawal('old-id')).rejects.toMatchObject({ status: 503 });
    expect(request).not.toHaveBeenCalled();
  });

  it('continues to read historical withdrawal records', async () => {
    await expect(listWithdrawals()).resolves.toEqual({ withdrawals: [] });
    expect(request).toHaveBeenCalledWith('/api/v1/commissions/withdrawals');
  });

  it('retains the isolated Staging cancellation action', async () => {
    releaseMode.transactionsEnabled = true;
    await cancelWithdrawal('uat-id');
    expect(request).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/commissions/withdrawals/uat-id/cancel',
      'POST',
    );
  });
});
