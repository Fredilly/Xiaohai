import { describe, expect, it, vi } from 'vitest';
import { CommerceService } from './commerce-service.js';

function newConsumerWithoutCart() {
  const where = vi.fn().mockResolvedValue([]);
  const from = vi.fn().mockReturnValue({ where });
  const select = vi.fn().mockReturnValue({ from });
  const insert = vi.fn();
  const commerce = new CommerceService({ select, insert } as unknown as ConstructorParameters<
    typeof CommerceService
  >[0]);
  return { commerce, select, insert };
}

describe('public launch cart reads', () => {
  it('returns an empty cart without inserting a row for a first-time reader', async () => {
    const { commerce, select, insert } = newConsumerWithoutCart();

    await expect(commerce.getCart('consumer-without-cart')).resolves.toEqual({
      items: [],
      subtotalMinor: 0,
    });
    expect(select).toHaveBeenCalledOnce();
    expect(insert).not.toHaveBeenCalled();
  });

  it('rejects an empty checkout preview without creating an otherwise missing cart', async () => {
    const { commerce, select, insert } = newConsumerWithoutCart();

    await expect(
      commerce.checkoutPreview('consumer-without-cart', 'address-id'),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'Cart is empty' });
    expect(select).toHaveBeenCalledOnce();
    expect(insert).not.toHaveBeenCalled();
  });
});
