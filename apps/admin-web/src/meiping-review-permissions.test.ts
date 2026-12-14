import { describe, expect, it } from 'vitest';
import { meipingReviewPermissions } from './meiping-review-permissions';

const flags = {
  canImportPreview: false,
  canImportApprove: false,
  canImportExecute: false,
};

describe('Meiping review permission boundaries', () => {
  it('allows an independently scoped reviewer to read and verify only', () => {
    expect(meipingReviewPermissions(['stores.read', 'meiping.correction.review'])).toEqual({
      canReadReview: true,
      canEditReview: false,
      canVerifyCorrection: true,
      ...flags,
    });
  });

  it('keeps the original receive and stocktake edit boundary', () => {
    expect(meipingReviewPermissions(['inventory.receive', 'inventory.stocktake'])).toEqual({
      canReadReview: true,
      canEditReview: true,
      canVerifyCorrection: false,
      ...flags,
    });
  });

  it('does not treat stocktake alone as permission to edit or read the review flow', () => {
    expect(meipingReviewPermissions(['inventory.stocktake'])).toEqual({
      canReadReview: false,
      canEditReview: false,
      canVerifyCorrection: false,
      ...flags,
    });
  });

  it('lets an import identity work without any general inventory write permission', () => {
    expect(meipingReviewPermissions(['stores.read', 'meiping.import.preview'])).toMatchObject({
      canReadReview: true,
      canEditReview: true,
      canVerifyCorrection: false,
      canImportPreview: true,
    });
    expect(meipingReviewPermissions(['stores.read', 'meiping.import.approve'])).toMatchObject({
      canReadReview: true,
      canEditReview: false,
      canVerifyCorrection: true,
      canImportApprove: true,
    });
    expect(meipingReviewPermissions(['stores.read', 'meiping.import.execute'])).toMatchObject({
      canReadReview: true,
      canEditReview: false,
      canVerifyCorrection: false,
      canImportExecute: true,
    });
  });
});
