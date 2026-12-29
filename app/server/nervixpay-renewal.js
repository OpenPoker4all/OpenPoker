// SPDX-License-Identifier: AGPL-3.0-only
// Unattended renewal of an approved NervixPay connection. NervixPay stores only hashes, so the next
// key and refresh secret are created and saved (encrypted) here BEFORE it is asked to swap them:
// a crash or a lost reply is retried with the same request instead of losing the connection.
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const RENEW_BEFORE_MS = 4 * DAY_MS; // Keys last seven days; this leaves four days of retries.
const FAMILY_LIFETIME_MS = 90 * DAY_MS; // NervixPay asks the owner to approve again after this.
const RETRY_MS = 10 * 60 * 1000;
const REFUSED_RETRY_MS = 6 * 60 * 60 * 1000;
const MAX_PER_RUN = 10;

const sha256 = value => createHash('sha256').update(value).digest('hex');

function newSecrets() {
  const credentialId = randomUUID();
  return {
    credentialId,
    token: `nvp.${credentialId}.${randomBytes(32).toString('base64url')}`,
    refresh: randomBytes(32).toString('base64url'),
  };
}

export function createNervixPayRenewal({ db, encrypt, decrypt, request, now, validScopes, transaction, revokeLate }) {
  db.exec(`CREATE TABLE IF NOT EXISTS nervixpay_renewals(
    user_id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
    credential_id TEXT NOT NULL, secret_cipher TEXT NOT NULL, secret_iv TEXT NOT NULL, secret_tag TEXT NOT NULL,
    next_request_id TEXT, next_credential_id TEXT, next_cipher TEXT, next_iv TEXT, next_tag TEXT,
    family_started_at INTEGER NOT NULL, retry_at INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at TEXT NOT NULL
  )`);
  let running = null;
  const stamp = () => new Date(now()).toISOString();
  const aad = (row, credentialId) => `renewal:${row.user_id}:${row.merchant_id}:${row.attempt_id}:${credentialId}`;
  const seal = (row, secrets) => encrypt(JSON.stringify({ token: secrets.token, refresh: secrets.refresh }), aad(row, secrets.credentialId));
  const open = (row, prefix, credentialId) => ({
    credentialId,
    ...JSON.parse(decrypt(row[`${prefix}_cipher`], row[`${prefix}_iv`], row[`${prefix}_tag`], aad(row, credentialId))),
  });
  // A disconnected or replaced attempt has another attempt id, so its renewal row no longer counts.
  const rowFor = connection => connection
    && db.prepare('SELECT * FROM nervixpay_renewals WHERE user_id=? AND attempt_id=?').get(connection.user_id, connection.attempt_id);
  const forget = userId => db.prepare('DELETE FROM nervixpay_renewals WHERE user_id=?').run(userId);
  const familyEnd = row => row.family_started_at + FAMILY_LIFETIME_MS;

  /** Save the first key for this approval and return the hashes NervixPay needs. */
  function prepare({ userId, merchantId, attemptId }) {
    const secrets = newSecrets(), row = { user_id: userId, merchant_id: merchantId, attempt_id: attemptId };
    const sealed = seal(row, secrets);
    db.prepare(`INSERT OR REPLACE INTO nervixpay_renewals
      (user_id,merchant_id,attempt_id,credential_id,secret_cipher,secret_iv,secret_tag,family_started_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(userId, merchantId, attemptId, secrets.credentialId, sealed.cipher, sealed.iv, sealed.tag, now(), stamp());
    return {
      renewable: true, renewalRequestId: randomUUID(), credentialId: secrets.credentialId,
      accessHash: sha256(secrets.token), refreshHash: sha256(secrets.refresh),
    };
  }

  /** The key prepared for a connection attempt, or null for an ordinary seven-day approval. */
  function prepared(connection) {
    const row = rowFor(connection);
    return row ? open(row, 'secret', row.credential_id) : null;
  }

  /** Keys NervixPay may have issued although its reply never arrived; ending a connection must revoke them too. */
  function unconfirmed(connection) {
    const row = rowFor(connection), tokens = [];
    if (!row) return tokens;
    try {
      if (!connection.token_cipher) tokens.push(open(row, 'secret', row.credential_id).token);
      if (row.next_request_id) tokens.push(open(row, 'next', row.next_credential_id).token);
    } catch { /* Unreadable without the original encryption key; it can be revoked in NervixPay Agents. */ }
    return tokens;
  }

  function view(connection) {
    // Until NervixPay has issued a key there is nothing to renew, only an approval to ask for again.
    const row = connection?.credential_expires_at ? rowFor(connection) : null;
    return {
      automaticRenewal: !!row,
      renewalEndsAt: row ? new Date(familyEnd(row)).toISOString() : null,
      renewalError: row?.last_error || null,
    };
  }

  function postpone(row, message, delay) {
    db.prepare('UPDATE nervixpay_renewals SET last_error=?,retry_at=?,updated_at=? WHERE user_id=? AND attempt_id=?')
      .run(message, now() + delay, stamp(), row.user_id, row.attempt_id);
  }

  function nextSecrets(row) {
    if (row.next_request_id) return { requestId: row.next_request_id, ...open(row, 'next', row.next_credential_id) };
    const secrets = newSecrets(), requestId = randomUUID(), sealed = seal(row, secrets);
    db.prepare(`UPDATE nervixpay_renewals SET next_request_id=?,next_credential_id=?,next_cipher=?,next_iv=?,next_tag=?,updated_at=?
      WHERE user_id=? AND attempt_id=?`)
      .run(requestId, secrets.credentialId, sealed.cipher, sealed.iv, sealed.tag, stamp(), row.user_id, row.attempt_id);
    return { requestId, ...secrets };
  }

  /** Swap both rows to the renewed key; false when the connection was disconnected meanwhile. */
  function adopt(row, next, receipt) {
    const token = encrypt(next.token, `token:${row.user_id}:${row.merchant_id}`), secret = seal(row, next);
    return transaction(db, () => {
      const changed = db.prepare(`UPDATE nervixpay_user_connections SET token_cipher=?,token_iv=?,token_tag=?,credential_id=?,credential_expires_at=?,scopes_json=?,updated_at=?
        WHERE user_id=? AND attempt_id=? AND credential_id=? AND status='verified'`)
        .run(token.cipher, token.iv, token.tag, next.credentialId, new Date(receipt.expiresAt).toISOString(), JSON.stringify(receipt.scopes), stamp(),
          row.user_id, row.attempt_id, row.credential_id).changes;
      if (!changed) return false;
      db.prepare(`UPDATE nervixpay_renewals SET credential_id=?,secret_cipher=?,secret_iv=?,secret_tag=?,
        next_request_id=NULL,next_credential_id=NULL,next_cipher=NULL,next_iv=NULL,next_tag=NULL,last_error=NULL,retry_at=0,updated_at=?
        WHERE user_id=? AND attempt_id=?`)
        .run(next.credentialId, secret.cipher, secret.iv, secret.tag, stamp(), row.user_id, row.attempt_id);
      return true;
    });
  }

  function closeRevoked(row) {
    transaction(db, () => {
      const changed = db.prepare(`UPDATE nervixpay_user_connections SET status='error',last_error='NervixPay access was revoked. Reconnect to continue.',updated_at=?
        WHERE user_id=? AND attempt_id=? AND status='verified'`).run(stamp(), row.user_id, row.attempt_id).changes;
      if (changed) forget(row.user_id);
    });
  }

  async function renew(row) {
    if (familyEnd(row) <= now()) return postpone(row, 'NervixPay asks for a new approval every 90 days. Disconnect, then connect again.', REFUSED_RETRY_MS);
    let current, next;
    try { current = open(row, 'secret', row.credential_id); next = nextSecrets(row); }
    catch { return postpone(row, 'Saved renewal authorization is unreadable. Restore the correct encryption key or reconnect.', REFUSED_RETRY_MS); }
    const result = await request('/api/agent/renew', { method: 'POST', body: JSON.stringify({
      credentialId: row.credential_id, requestId: next.requestId, newCredentialId: next.credentialId, refreshSecret: current.refresh,
      newRefreshSecretHash: sha256(next.refresh), accessSecretHash: sha256(next.token),
    }) });
    if (result.response?.status === 401) {
      if (result.body?.error?.code === 'token_revoked') return closeRevoked(row);
      return postpone(row, 'NervixPay did not renew this connection. Reconnect if this continues.', REFUSED_RETRY_MS);
    }
    if (result.network || !result.response?.ok) return postpone(row, 'NervixPay renewal is temporarily unavailable. It will be tried again.', RETRY_MS);
    const receipt = result.body;
    const matches = receipt?.ok === true && receipt.credentialId === next.credentialId && receipt.merchantId === row.merchant_id
      && receipt.mode === row.mode && validScopes(receipt.scopes) && Number.isFinite(Date.parse(receipt.expiresAt));
    if (!matches) return postpone(row, 'NervixPay did not renew this connection as approved. Reconnect if this continues.', REFUSED_RETRY_MS);
    if (!adopt(row, next, receipt)) await revokeLate(row.user_id, row.merchant_id, next.token);
  }

  async function renewAll() {
    const due = db.prepare(`SELECT r.*,c.mode FROM nervixpay_renewals r JOIN nervixpay_user_connections c
      ON c.user_id=r.user_id AND c.attempt_id=r.attempt_id AND c.credential_id=r.credential_id
      JOIN users u ON u.id=r.user_id AND u.deleted_at IS NULL AND COALESCE(u.banned,0)=0
      WHERE c.status='verified' AND c.credential_expires_at<=? AND r.retry_at<=? ORDER BY c.credential_expires_at LIMIT ?`)
      .all(new Date(now() + RENEW_BEFORE_MS).toISOString(), now(), MAX_PER_RUN);
    for (const row of due) await renew(row);
  }

  function renewDue() {
    running ||= renewAll().finally(() => { running = null; });
    return running;
  }

  return { prepare, prepared, unconfirmed, view, forget, renewDue };
}
