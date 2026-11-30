// Only explicitly marked staging builds expose deferred operations for UAT.
// Missing, unknown and production build flags fail closed; the API enforces
// the production write freeze independently of this presentation boundary.
export function launchFinancialWritesEnabled(): boolean {
  const env = import.meta.env as { readonly VITE_PUBLIC_LAUNCH_READ_ONLY?: string };
  return env.VITE_PUBLIC_LAUNCH_READ_ONLY === 'false';
}
