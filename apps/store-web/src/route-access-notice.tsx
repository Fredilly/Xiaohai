import type { StoreModule } from './mock-data';

export function RouteAccessNotice({ module }: { module: StoreModule }) {
  return (
    <p className="store-status" role="alert">
      当前账号没有“{module.label}”模块的访问权限，已安全返回工作台。
    </p>
  );
}
