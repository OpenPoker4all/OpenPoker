// SPDX-License-Identifier: AGPL-3.0-only
/**
 * fetch for signed-in requests. When the server asks an administrator to confirm their password, the
 * open console shows the question once and the same request is then sent again.
 */
type AskPassword = () => Promise<boolean>;

let askPassword: AskPassword | null = null;
let asking: Promise<boolean> | null = null;

/** The console registers its password dialog here; the returned function removes it. */
export function setPasswordPrompt(ask: AskPassword): () => void {
  askPassword = ask;
  return () => { if (askPassword === ask) askPassword = null; };
}

/** Requests refused together share one question. */
function askOnce(ask: AskPassword): Promise<boolean> {
  asking ??= ask().finally(() => { asking = null; });
  return asking;
}

async function needsPassword(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try { return (await res.clone().json())?.code === 'confirm_login'; } catch { return false; }
}

export async function controlFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const res = await fetch(path, options);
  if (!askPassword || !await needsPassword(res)) return res;
  if (!await askOnce(askPassword)) throw new Error('Cancelled: your password was not entered.');
  return fetch(path, options);
}
