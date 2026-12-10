/**
 * Fail-closed execution authority for the Meiping guarded apply path.
 *
 * Non-production keeps the existing LOCAL_ONLY behavior. Production is only
 * allowed with an explicit bounded mode: an owner approval ID, an exact store
 * allowlist and the approved source checksums. Anything incomplete disables
 * execution.
 */
export type MeipingExecutionAuthority =
  | { enabled: false; mode: 'DISABLED'; reason: string }
  | { enabled: true; mode: 'LOCAL_ONLY' }
  | {
      enabled: true;
      mode: 'PRODUCTION_BOUNDED';
      approvalId: string;
      storeIds: string[];
      sourceChecksums: string[];
      batchIds: string[];
      expiresAtEpoch: number;
    };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const sha256 = /^[0-9a-f]{64}$/iu;

function splitList(value: string | undefined): string[] {
  return [
    ...new Set(
      (value ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function resolveMeipingExecutionAuthority(
  env: NodeJS.ProcessEnv,
): MeipingExecutionAuthority {
  if (env.MEIPING_IMPORT_EXECUTION_ENABLED !== 'true') {
    return { enabled: false, mode: 'DISABLED', reason: 'execution flag is off' };
  }
  const production = env.APP_ENV === 'production' || env.NODE_ENV === 'production';
  const confirmation = env.MEIPING_IMPORT_EXECUTION_CONFIRMATION ?? '';
  if (!production) {
    return confirmation === 'LOCAL_ONLY'
      ? { enabled: true, mode: 'LOCAL_ONLY' }
      : { enabled: false, mode: 'DISABLED', reason: 'local execution requires LOCAL_ONLY' };
  }
  if (confirmation !== 'PRODUCTION_BOUNDED') {
    return {
      enabled: false,
      mode: 'DISABLED',
      reason: 'production execution requires PRODUCTION_BOUNDED',
    };
  }
  const approvalId = (env.MEIPING_IMPORT_APPROVAL_ID ?? '').trim();
  if (!/^[0-9]{6,20}$/u.test(approvalId)) {
    return { enabled: false, mode: 'DISABLED', reason: 'valid approval ID required' };
  }
  const storeIds = splitList(env.MEIPING_IMPORT_APPROVED_STORE_IDS);
  if (storeIds.length === 0 || storeIds.some((id) => !uuid.test(id))) {
    return { enabled: false, mode: 'DISABLED', reason: 'valid store allowlist required' };
  }
  const batchIds = splitList(env.MEIPING_IMPORT_APPROVED_BATCH_IDS);
  if (batchIds.length === 0 || batchIds.some((id) => !uuid.test(id))) {
    return { enabled: false, mode: 'DISABLED', reason: 'valid batch allowlist required' };
  }
  const sourceChecksums = splitList(env.MEIPING_IMPORT_APPROVED_SOURCE_SHA256).map((hash) =>
    hash.toLowerCase(),
  );
  if (sourceChecksums.length === 0 || sourceChecksums.some((hash) => !sha256.test(hash))) {
    return { enabled: false, mode: 'DISABLED', reason: 'valid source checksum required' };
  }
  const expiresRaw = (env.MEIPING_IMPORT_APPROVAL_EXPIRES_EPOCH ?? '').trim();
  const expiresAtEpoch = Number(expiresRaw);
  if (!/^[0-9]{10,12}$/u.test(expiresRaw) || expiresAtEpoch <= Math.floor(Date.now() / 1000)) {
    return {
      enabled: false,
      mode: 'DISABLED',
      reason: 'valid unexpired approval deadline required',
    };
  }
  return {
    enabled: true,
    mode: 'PRODUCTION_BOUNDED',
    approvalId,
    storeIds,
    sourceChecksums,
    batchIds,
    expiresAtEpoch,
  };
}

/** Extra production-only bounds enforced by the execute step. */
export type MeipingProductionBounds = {
  approvalId: string;
  storeIds: string[];
  sourceChecksums: string[];
  batchIds: string[];
  expiresAtEpoch: number;
};

export function checkMeipingProductionBounds(
  bounds: MeipingProductionBounds,
  batchId: string,
  storeId: string,
  sourceChecksum: string,
  nowEpoch = Math.floor(Date.now() / 1000),
): 'OK' | 'BATCH_NOT_APPROVED' | 'STORE_SCOPE_FORBIDDEN' | 'INVALID_SOURCE' | 'EXECUTION_EXPIRED' {
  if (nowEpoch > bounds.expiresAtEpoch) return 'EXECUTION_EXPIRED';
  if (!bounds.batchIds.includes(batchId)) return 'BATCH_NOT_APPROVED';
  if (!bounds.storeIds.includes(storeId)) return 'STORE_SCOPE_FORBIDDEN';
  if (!bounds.sourceChecksums.includes(sourceChecksum.toLowerCase())) return 'INVALID_SOURCE';
  return 'OK';
}
