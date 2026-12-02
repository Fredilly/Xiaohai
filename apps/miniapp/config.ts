type DeploymentEnvironment = 'dev' | 'staging' | 'production';
type WeChatEnvironmentVersion = 'develop' | 'trial' | 'release';

const deploymentEnvironmentByWeChatVersion = {
  develop: 'dev',
  trial: 'staging',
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

// Release V1 is catalog/stock read-only for consumers. UAT still exercises
// transaction paths in isolated staging. Unknown environments fail closed.
function isPreviewEnvironment(): boolean {
  try {
    const version = wx.getAccountInfoSync().miniProgram.envVersion;
    return version === 'develop' || version === 'trial';
  } catch {
    return false;
  }
}

export function isPublicTransactionEnabled(): boolean {
  return isPreviewEnvironment();
}

// Keep completed AI works readable, but do not permit new generations or
// edits in the frozen public release while moderation and cost caps are off.
export function isPublicAiCreationEnabled(): boolean {
  return isPreviewEnvironment();
}
