// Missing or unknown build flags must not expose deferred financial actions.
// Only an explicitly reviewed staging UAT build opts in; production stays read-only.
export function launchFinancialWritesEnabled(): boolean {
  const env = import.meta.env as { readonly VITE_PUBLIC_LAUNCH_READ_ONLY?: string };
  return env.VITE_PUBLIC_LAUNCH_READ_ONLY === 'false';
}
