/** The private operator address: an SSH tunnel to the server's operator TLS listener (deploy/README.md). */
export const ADMIN_PRIVATE_URL = 'https://localhost:5197';

/** The game port's answer to admin requests that did not come through the operator listener. */
const RESTRICTED = 'Admin access is restricted';

/**
 * True when an admin request was refused because it did not come through the private operator
 * connection: the public site has no admin route (404) and the game port refuses it (403). A
 * missing admin role, a lost session or a server error stays an ordinary error.
 */
export function isPrivateAdminRefusal(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  if (status === 404) return true;
  return status === 403 && (error as Error).message === RESTRICTED;
}
