import { storeModules, visibleStoreModules, type StoreModule } from './mock-data';

export type StoreRouteResolution = {
  visibleModules: StoreModule[];
  current: StoreModule['key'];
  module: StoreModule;
  deniedModule: StoreModule | null;
};

export function resolveStoreRoute(
  requested: string,
  permissions: readonly string[],
): StoreRouteResolution {
  const visibleModules = visibleStoreModules(permissions);
  const fallback = visibleModules.find((item) => item.key === 'dashboard') ?? visibleModules[0]!;
  const matched = visibleModules.find((item) => item.key === requested);
  const known = storeModules.find((item) => item.key === requested);

  return {
    visibleModules,
    current: matched?.key ?? fallback.key,
    module: matched ?? fallback,
    deniedModule: known && !matched ? known : null,
  };
}
