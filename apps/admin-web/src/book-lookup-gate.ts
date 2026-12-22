/** A monotonically increasing token for ISBN lookup replies and busy state.
 * Any invalidating edit, newer request or unmount invalidates older responses.
 */
export function createBookLookupGate() {
  let revision = 0;
  let active: { token: number; isbn: string | undefined } | null = null;
  return {
    start: (isbn?: string) => {
      const token = ++revision;
      active = { token, isbn };
      return token;
    },
    invalidate: () => {
      revision += 1;
      active = null;
    },
    current: (token: number) => token === revision,
    isInFlight: (isbn: string) => active?.isbn === isbn,
    finish: (token: number) => {
      if (active?.token !== token || token !== revision) return false;
      active = null;
      return true;
    },
  };
}
