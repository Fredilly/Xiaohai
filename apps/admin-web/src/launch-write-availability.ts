// Production Web assets are compiled with this launch-only read-only flag.
// The server rejects financial writes regardless of the browser bundle.
export function launchFinancialWritesEnabled(): boolean {
  const env = import.meta.env as { readonly VITE_PUBLIC_LAUNCH_READ_ONLY?: string };
  return env.VITE_PUBLIC_LAUNCH_READ_ONLY !== 'true';
}
