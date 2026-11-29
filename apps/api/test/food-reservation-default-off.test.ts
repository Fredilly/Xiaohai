import { describe, expect, it, vi } from 'vitest';
import { FoodReservationService } from '../src/inventory/food-reservation-service.js';

describe('food reservation default-deny boundary', () => {
  it('refuses reserve and release before reaching any database transaction', async () => {
    const transaction = vi.fn();
    const service = new FoodReservationService({ transaction } as unknown as ConstructorParameters<
      typeof FoodReservationService
    >[0]);
    await expect(service.reserve('order-item', 'store')).rejects.toMatchObject({
      code: 'WRITES_DISABLED',
    });
    await expect(service.release('order-item', 'store')).rejects.toMatchObject({
      code: 'WRITES_DISABLED',
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('refuses reserve, release and sale inside a caller transaction while disabled', async () => {
    const query = vi.fn();
    const transaction = { select: query, execute: query, update: query, insert: query };
    const service = new FoodReservationService(
      {} as ConstructorParameters<typeof FoodReservationService>[0],
    );
    await expect(
      service.reserveInTransaction(transaction as never, 'order-item', 'store'),
    ).rejects.toMatchObject({ code: 'WRITES_DISABLED' });
    await expect(
      service.releaseInTransaction(transaction as never, 'order-item', 'store', 'REFUND'),
    ).rejects.toMatchObject({ code: 'WRITES_DISABLED' });
    await expect(
      service.sellInTransaction(transaction as never, 'order-item', 'store', 'staff'),
    ).rejects.toMatchObject({ code: 'WRITES_DISABLED' });
    expect(query).not.toHaveBeenCalled();
  });
});
