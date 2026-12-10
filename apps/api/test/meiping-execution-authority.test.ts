import { describe, expect, it } from 'vitest';
import { resolveMeipingExecutionAuthority } from '../src/migration/meiping-execution-authority.js';
import { checkMeipingProductionBounds } from '../src/migration/meiping-execution-authority.js';

const storeA = '11111111-1111-4111-8111-111111111111';
const storeB = '22222222-2222-4222-8222-222222222222';
const checksum = 'a'.repeat(64);

describe('Meiping execution authority', () => {
  it('is disabled by default', () => {
    expect(resolveMeipingExecutionAuthority({}).enabled).toBe(false);
  });

  it('preserves LOCAL_ONLY outside production', () => {
    expect(
      resolveMeipingExecutionAuthority({
        MEIPING_IMPORT_EXECUTION_ENABLED: 'true',
        MEIPING_IMPORT_EXECUTION_CONFIRMATION: 'LOCAL_ONLY',
        APP_ENV: 'dev',
      }),
    ).toMatchObject({ enabled: true, mode: 'LOCAL_ONLY' });
  });

  it('never allows LOCAL_ONLY in production', () => {
    const result = resolveMeipingExecutionAuthority({
      MEIPING_IMPORT_EXECUTION_ENABLED: 'true',
      MEIPING_IMPORT_EXECUTION_CONFIRMATION: 'LOCAL_ONLY',
      APP_ENV: 'production',
    });
    expect(result.enabled).toBe(false);
  });

  it('requires approval, store allowlist and source checksum in production', () => {
    const base = {
      MEIPING_IMPORT_EXECUTION_ENABLED: 'true',
      MEIPING_IMPORT_EXECUTION_CONFIRMATION: 'PRODUCTION_BOUNDED',
      NODE_ENV: 'production',
    };
    expect(resolveMeipingExecutionAuthority(base).enabled).toBe(false);
    expect(
      resolveMeipingExecutionAuthority({
        ...base,
        MEIPING_IMPORT_APPROVAL_ID: '123456',
        MEIPING_IMPORT_APPROVED_STORE_IDS: storeA,
        MEIPING_IMPORT_APPROVED_SOURCE_SHA256: checksum,
        MEIPING_IMPORT_APPROVAL_EXPIRES_EPOCH: '2000000000',
      }),
    ).toMatchObject({
      enabled: true,
      mode: 'PRODUCTION_BOUNDED',
      approvalId: '123456',
      storeIds: [storeA],
      sourceChecksums: [checksum],
    });
  });

  it('rejects malformed stores, checksums and approval IDs', () => {
    const base = {
      MEIPING_IMPORT_EXECUTION_ENABLED: 'true',
      MEIPING_IMPORT_EXECUTION_CONFIRMATION: 'PRODUCTION_BOUNDED',
      APP_ENV: 'production',
      MEIPING_IMPORT_APPROVAL_ID: '123456',
      MEIPING_IMPORT_APPROVED_STORE_IDS: `${storeA},${storeB}`,
      MEIPING_IMPORT_APPROVED_SOURCE_SHA256: checksum,
      MEIPING_IMPORT_APPROVAL_EXPIRES_EPOCH: '2000000000',
    };
    expect(resolveMeipingExecutionAuthority(base).enabled).toBe(true);
    for (const override of [
      { MEIPING_IMPORT_APPROVAL_ID: 'abc' },
      { MEIPING_IMPORT_APPROVED_STORE_IDS: 'not-a-uuid' },
      { MEIPING_IMPORT_APPROVED_SOURCE_SHA256: 'xyz' },
      { MEIPING_IMPORT_APPROVED_SOURCE_SHA256: '' },
      { MEIPING_IMPORT_APPROVAL_EXPIRES_EPOCH: '1000000000' },
      { MEIPING_IMPORT_APPROVAL_EXPIRES_EPOCH: 'soon' },
    ]) {
      expect(resolveMeipingExecutionAuthority({ ...base, ...override }).enabled).toBe(false);
    }
  });

  it('bounds execution to the approved store and source checksum', () => {
    const bounds = {
      approvalId: '123456',
      storeIds: [storeA],
      sourceChecksums: [checksum],
      expiresAtEpoch: 2_000_000_000,
    };
    expect(checkMeipingProductionBounds(bounds, storeA, checksum)).toBe('OK');
    expect(checkMeipingProductionBounds(bounds, storeA, checksum.toUpperCase())).toBe('OK');
    expect(checkMeipingProductionBounds(bounds, storeB, checksum)).toBe('STORE_SCOPE_FORBIDDEN');
    expect(checkMeipingProductionBounds(bounds, storeA, 'b'.repeat(64))).toBe('INVALID_SOURCE');
    expect(checkMeipingProductionBounds(bounds, storeA, checksum, 2_000_000_001)).toBe(
      'EXECUTION_EXPIRED',
    );
  });
});
