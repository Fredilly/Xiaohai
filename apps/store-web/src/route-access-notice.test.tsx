import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { storeModules } from './mock-data';
import { RouteAccessNotice } from './route-access-notice';

describe('Store Web denied-route notice', () => {
  it('renders an explicit alert naming the denied module', () => {
    const orders = storeModules.find((module) => module.key === 'orders')!;
    const html = renderToStaticMarkup(<RouteAccessNotice module={orders} />);

    expect(html).toContain('role="alert"');
    expect(html).toContain('订单 / 自提 / 配送');
    expect(html).toContain('没有');
    expect(html).toContain('访问权限');
    expect(html).toContain('已安全返回工作台');
  });
});
