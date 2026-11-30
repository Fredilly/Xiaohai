import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { registerPublicLaunchWriteFreeze } from './public-transaction-freeze.js';

// Fail when a new route is introduced in a deferred business module without
// an explicit launch disposition. Test actual route declarations, not a second
// handwritten list that can miss the same endpoint as the production guard.
const routeFiles = [
  '../commerce/commerce-routes.ts',
  '../commission/commission-routes.ts',
  '../rental/rental-routes.ts',
  '../payments/payment-routes.ts',
  '../fulfillment/fulfillment-routes.ts',
  '../finance/finance-routes.ts',
  '../ai/ai-routes.ts',
  '../story/story-routes.ts',
  '../picture-book/picture-book-routes.ts',
  '../animation/animation-routes.ts',
] as const;

// Intentionally permitted on the launch edition. These are non-financial
// reads expressed as POST, administrative catalog work, address management,
// referral sharing, or explicit cancellation/stop paths for existing work.
// They must never be mistaken for an approval to create new orders or payouts.
const preservedRoutes = new Set([
  'POST /api/v1/referrals/links',
  'POST /api/v1/rentals/:id/cancel',
  'POST /api/v1/staff/rentals/:id/cancel',
  'POST /api/v1/commerce/addresses',
  'PUT /api/v1/commerce/addresses/:id',
  'DELETE /api/v1/commerce/addresses/:id',
  'POST /api/v1/commerce/checkout/preview',
  'POST /api/v1/commerce/orders/:id/cancel',
  'POST /api/v1/staff/catalog/products',
  'POST /api/v1/staff/catalog/products/:id/preview',
  'PUT /api/v1/staff/catalog/products/:id',
  'POST /api/v1/payments/wechat/notify',
  'POST /api/v1/fulfillment/quote',
  'POST /api/v1/staff/finance/exports',
  'POST /api/v1/staff/ai/jobs/:id/cancel',
]);

const specificallyFrozen = new Set([
  'POST /api/v1/commerce/cart/items',
  'PUT /api/v1/commerce/cart/items/:id',
  'DELETE /api/v1/commerce/cart/items/:id',
  'POST /api/v1/commerce/orders',
  'POST /api/v1/rentals',
  'POST /api/v1/payments/wechat',
  'POST /api/v1/staff/refunds',
  'POST /api/v1/staff/payments/:id/reconcile',
  'POST /api/v1/fulfillment/orders',
  'POST /api/v1/staff/delivery-zones',
  'POST /api/v1/staff/fulfillment/orders/:id/pickup/ready',
  'POST /api/v1/staff/fulfillment/orders/:id/pickup/verify',
  'POST /api/v1/staff/fulfillment/orders/:id/delivery/dispatch',
  'POST /api/v1/staff/fulfillment/orders/:id/delivery/complete',
  'POST /api/v1/staff/finance/reconciliation-runs',
  'POST /api/v1/staff/rentals/:id/borrow',
  'POST /api/v1/staff/rentals/:id/return',
  'POST /api/v1/staff/ai/jobs',
  'POST /api/v1/staff/ai/jobs/:id/retry',
]);

function declaredMutationRoutes(): string[] {
  const routes: string[] = [];
  for (const file of routeFiles) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text.toUpperCase();
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
          const first = node.arguments[0];
          let route: string | null = null;
          if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
            route = first.text;
          } else if (first && ts.isTemplateExpression(first)) {
            route =
              first.head.text +
              first.templateSpans
                .map((span) => `{${span.expression.getText(root)}}${span.literal.text}`)
                .join('');
          }
          if (!route?.startsWith('/api/v1/'))
            throw new Error(`Unreviewed ${method} route in ${file}`);
          if (route.endsWith('/{action}')) {
            // The existing action loop is exactly cancel/retry; a change to its
            // members requires a new review of this exception/denial split.
            expect(source).toContain("['cancel', 'retry'] as const");
            routes.push(`${method} ${route.replace('{action}', 'cancel')}`);
            routes.push(`${method} ${route.replace('{action}', 'retry')}`);
          } else {
            routes.push(`${method} ${route}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
  }
  return routes.sort();
}

function isFrozen(route: string): boolean {
  const path = route.slice(route.indexOf(' ') + 1);
  return (
    path.startsWith('/api/v1/ai/') ||
    path.startsWith('/api/v1/commissions/withdrawals') ||
    path.startsWith('/api/v1/staff/commissions/') ||
    specificallyFrozen.has(route)
  );
}

function samplePath(route: string): string {
  return route.replace(/\{[^}]+\}/g, 'sample').replace(/:\w+/g, 'sample-id');
}

function registeredPath(route: string): string {
  return route.replace(/\{[^}]+\}/g, 'sample');
}

describe('first-launch deferred route inventory and bypass prevention', () => {
  it('classifies every mutation declared in transaction, financial and AI route modules', () => {
    const routes = declaredMutationRoutes();
    const unclassified = routes.filter((route) => !preservedRoutes.has(route) && !isFrozen(route));
    expect(unclassified).toEqual([]);
    expect(routes).toContain('POST /api/v1/commissions/withdrawals/:id/cancel');
    expect(routes).toContain('DELETE /api/v1/commerce/cart/items/:id');
    expect(routes).toContain('POST /api/v1/payments/wechat/notify');
  });

  it('rejects every classified deferred write before its handler, including unknown AI subroutes', async () => {
    for (const signature of declaredMutationRoutes().filter(isFrozen)) {
      const [method, ...parts] = signature.split(' ') as [
        'POST' | 'PUT' | 'PATCH' | 'DELETE',
        ...string[],
      ];
      const path = registeredPath(parts.join(' '));
      const app = Fastify({ logger: false });
      const mutation = vi.fn(() => ({ written: true }));
      try {
        registerPublicLaunchWriteFreeze(app, 'production');
        app.route({
          method,
          url: path,
          handler: mutation,
        });
        const response = await app.inject({ method, url: samplePath(path), payload: {} });
        expect(response.statusCode, signature).toBe(503);
        expect(response.body).toContain('"code":"FEATURE_DISABLED"');
        expect(mutation, signature).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    }
  });

  it('preserves specifically reviewed safety and read-like POST exceptions', async () => {
    for (const signature of preservedRoutes) {
      const [method, ...parts] = signature.split(' ') as ['POST' | 'PUT' | 'DELETE', ...string[]];
      const path = registeredPath(parts.join(' '));
      const app = Fastify({ logger: false });
      const handler = vi.fn(() => ({ available: true }));
      try {
        registerPublicLaunchWriteFreeze(app, 'production');
        app.route({ method, url: path, handler });
        const response = await app.inject({ method, url: samplePath(path), payload: {} });
        expect(response.statusCode, signature).toBe(200);
        expect(handler, signature).toHaveBeenCalledOnce();
      } finally {
        await app.close();
      }
    }
  });
});
