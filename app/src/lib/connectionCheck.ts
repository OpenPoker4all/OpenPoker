const TIMEOUT_MS = 5000;

/** Asks the server for a reply, so the answer covers the whole connection and not only the Wi-Fi. */
export async function isConnected(request: typeof fetch = fetch): Promise<boolean> {
  try {
    return (await request('/api/version', { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })).ok;
  } catch {
    return false;
  }
}
