// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The private admin listener: TLS that admits only known client keys.
 *
 *   operator.pem      the owner's certificate. It must exist, and it is read once at startup.
 *   staff/<id>.pem    one support helper's certificate, tied to the account with that user ID.
 *
 * Helper files are read again every few seconds, so adding or cancelling a key needs no restart.
 * A cancelled key loses its open connections as well. A helper file that cannot be used is
 * reported and ignored: it must never stop the game or lock the owner out.
 */
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';

const UPLOAD_MS = 60 * 60_000; // A whole database is sent through here, over a home connection.
const RELOAD_MS = 2000;
const STAFF_FILE = /^([1-9]\d{0,14})\.pem$/;
const OWNER = Object.freeze({ owner: true, userId: null });

const isCurrent = (certificate, now) => Date.parse(certificate.validFrom) <= now && now < Date.parse(certificate.validTo);

/**
 * The only name accepted for a helper's certificate: the one deploy/staff-key.sh writes for that user.
 * The server sends these names in every handshake, so a free choice could break it for everyone,
 * and OpenSSL ignores case and spacing when it compares them.
 */
const hasIssuedName = (certificate, userId) =>
  new RegExp(`^CN=OpenPlayers support ${userId} [0-9a-f]{12}$`).test(certificate.subject);

/** Usable helper certificates by fingerprint, and why any other file was ignored. */
export function readStaffKeys(dir, now = Date.now()) {
  const keys = new Map();
  const problems = [];
  let names = [];
  try { names = fs.readdirSync(dir).sort(); } catch (error) {
    if (error.code !== 'ENOENT') problems.push(`staff keys cannot be read (${error.code})`);
  }
  for (const name of names.filter((entry) => !entry.startsWith('.'))) { // A dot marks a file still being written.
    const userId = Number(STAFF_FILE.exec(name)?.[1]);
    if (!userId) { problems.push(`${name}: the name must be <user id>.pem`); continue; }
    try {
      const pem = fs.readFileSync(path.join(dir, name), 'utf8');
      const certificate = new X509Certificate(pem);
      if (certificate.ca || !hasIssuedName(certificate, userId)) problems.push(`${name}: not made by staff-key.sh for user ${userId}`);
      else if (!isCurrent(certificate, now)) problems.push(`${name}: expired or not valid yet`);
      else keys.set(certificate.fingerprint256, { userId, pem: certificate.toString() });
    } catch (error) { problems.push(`${name}: not a readable certificate (${error.code ?? 'unknown'})`); }
  }
  return { keys, problems };
}

/**
 * Serve `server`'s requests and upgrades to the holders of known keys.
 * `holderOf(req)` answers `{ owner, userId }`, or null when the request did not come through here.
 */
export function createOperatorListener({ dir, adminOrigin, server, refuse }) {
  const origin = new URL(adminOrigin);
  if (origin.protocol !== 'https:') throw new Error('Operator origin must use HTTPS');
  const read = (name) => fs.readFileSync(path.join(dir, name));
  const operatorPem = read('operator.pem');
  const owner = new X509Certificate(operatorPem);
  const identity = { key: read('server.key'), cert: read('server.pem'), minVersion: 'TLSv1.3' };
  const readKeys = () => readStaffKeys(path.join(dir, 'staff'));
  const trusted = (keys) => ({ ...identity, ca: [operatorPem, ...[...keys.values()].map((key) => key.pem)] });
  const describe = ({ keys, problems }) => JSON.stringify([[...keys].map(([print, key]) => [print, key.userId]), problems]);
  const report = ({ keys, problems }) => {
    if (keys.size) console.log(`Support keys accepted for users: ${[...keys.values()].map((key) => key.userId).join(', ')}`);
    for (const problem of problems) console.warn(`Support key ignored: ${problem}`);
  };

  let current = readKeys();
  report(current);
  const sockets = new Set();
  const holderOfSocket = (socket) => {
    if (!socket.authorized || socket.destroyed) return null;
    const print = socket.getPeerCertificate()?.fingerprint256; // Null once the socket is destroyed.
    if (print === owner.fingerprint256) return OWNER;
    const key = current.keys.get(print);
    return key ? { owner: false, userId: key.userId } : null;
  };
  const admitted = (req) => holderOfSocket(req.socket) && req.headers.host === origin.host
    && (!req.headers.origin || req.headers.origin === origin.origin);

  const listener = https.createServer({ ...trusted(current.keys), requestCert: true, rejectUnauthorized: true, requestTimeout: UPLOAD_MS }, (req, res) => {
    if (!admitted(req)) return refuse(res);
    server.emit('request', req, res);
  });
  listener.on('upgrade', (req, socket, head) => {
    if (!admitted(req)) return socket.destroy();
    server.emit('upgrade', req, socket, head);
  });
  listener.on('secureConnection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  const reload = () => {
    try {
      const next = readKeys();
      if (describe(next) === describe(current)) return;
      listener.setSecureContext(trusted(next.keys));
      current = next;
      report(next);
      for (const socket of sockets) if (!holderOfSocket(socket)) socket.destroy();
    } catch (error) { console.error('Support keys could not be reloaded', error); }
  };
  const timer = setInterval(reload, RELOAD_MS);
  timer.unref();

  return {
    holderOf: (req) => (req.socket.server === listener ? holderOfSocket(req.socket) : null),
    listen: (port, host) => listener.listen(port, host),
    close: () => { clearInterval(timer); listener.close(); },
  };
}
