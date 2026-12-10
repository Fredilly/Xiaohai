type DeploymentEnvironment = 'dev' | 'staging' | 'production';
type WeChatEnvironmentVersion = 'develop' | 'trial' | 'release';

const deploymentEnvironmentByWeChatVersion = {
  develop: 'dev',
  // A trial build is the controlled production-acceptance build: it must use
  // the production API and the same disabled transaction/AI switches as release.
  trial: 'production',
  release: 'production',
} as const satisfies Record<WeChatEnvironmentVersion, DeploymentEnvironment>;

const apiBaseUrlByEnvironment: Record<DeploymentEnvironment, string> = {
  dev: 'https://staging-api.pamboo.asia',
  staging: 'https://staging-api.pamboo.asia',
  production: 'https://api.pamboo.asia',
};

export function getApiBaseUrl(): string {
  const envVersion = wx.getAccountInfoSync().miniProgram.envVersion;
  const environment = deploymentEnvironmentByWeChatVersion[envVersion];
  if (!environment) throw new Error('Unsupported WeChat environment version');
  return apiBaseUrlByEnvironment[environment];
}

// Keep the public release read-only while separately authorized UAT runs in preview.
// Only the development build is a preview; a trial build is release-equivalent
// so it cannot enable transaction or AI UI against production.
function isPreviewEnvironment(): boolean {
  try {
    const version = wx.getAccountInfoSync().miniProgram.envVersion;
    return version === 'develop';
  } catch {
    return false;
  }
}

export function isPublicTransactionEnabled(): boolean {
  return isPreviewEnvironment();
}

export function isPublicAiCreationEnabled(): boolean {
  return isPreviewEnvironment();
}
