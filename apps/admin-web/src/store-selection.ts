export type SelectableStore = { id: string; operationalStatus: string };

/** Business selectors never offer a disabled store. */
export function activeStoresForOperations<T extends SelectableStore>(stores: readonly T[]): T[] {
  return stores.filter((store) => store.operationalStatus === 'ACTIVE');
}

/** A transfer target must be active and different from the source. */
export function activeDestinationStores<T extends SelectableStore>(
  stores: readonly T[],
  sourceStoreId: string,
): T[] {
  return activeStoresForOperations(stores).filter((store) => store.id !== sourceStoreId);
}
