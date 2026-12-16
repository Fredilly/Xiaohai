import { describe, expect, it } from 'vitest';
import { activeDestinationStores, activeStoresForOperations } from './store-selection';

const stores = [
  { id: 'a', operationalStatus: 'ACTIVE' },
  { id: 'b', operationalStatus: 'INACTIVE' },
  { id: 'c', operationalStatus: 'ACTIVE' },
];

describe('business store selection', () => {
  it('drops inactive stores from operational selectors', () => {
    expect(activeStoresForOperations(stores).map((s) => s.id)).toEqual(['a', 'c']);
  });
  it('never offers the source or an inactive store as a transfer target', () => {
    expect(activeDestinationStores(stores, 'a').map((s) => s.id)).toEqual(['c']);
  });
  it('leaves the input untouched for organization maintenance', () => {
    expect(stores).toHaveLength(3);
  });
});
