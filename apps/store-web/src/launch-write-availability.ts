// Only the reviewed production Web image opts into this launch read-only mode.
// Staging stays fully available for isolated acceptance. The API enforces the
// same production boundary independently of this presentation-only flag.
export function launchFinancialWritesEnabled(): boolean {
  const env = import.meta.env as { readonly VITE_PUBLIC_LAUNCH_READ_ONLY?: string };
  return env.VITE_PUBLIC_LAUNCH_READ_ONLY !== 'true';
}
