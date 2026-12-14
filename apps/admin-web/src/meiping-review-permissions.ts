export const MEIPING_CORRECTION_REVIEW_PERMISSION = 'meiping.correction.review';

export function meipingReviewPermissions(permissions: readonly string[]) {
  const has = (key: string) => permissions.includes(key);
  const canImportPreview = has('meiping.import.preview');
  const canImportApprove = has('meiping.import.approve');
  const canImportExecute = has('meiping.import.execute');
  // Legacy store managers keep their existing inventory pair. Import identities
  // use only the dedicated Meiping permissions, never general inventory writes.
  const canEditReview =
    (has('inventory.receive') && has('inventory.stocktake')) || canImportPreview;
  const canVerifyCorrection = has(MEIPING_CORRECTION_REVIEW_PERMISSION) || canImportApprove;
  return {
    canReadReview: canEditReview || canVerifyCorrection || canImportExecute,
    canEditReview,
    canVerifyCorrection,
    canImportPreview,
    canImportApprove,
    canImportExecute,
  };
}
