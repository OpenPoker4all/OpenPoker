function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function fields(body, allowed) { if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) fail('Unexpected request field.'); return body; }

const BASE = '/api/marketplace/diamonds';
const DEAL = ['organizerId', 'quantity', 'priceCashChips', 'key'];
const WRITES = {
  '/plugin': ['addPlugin', ['version']],
  '/plugin/remove': ['removePlugin', []],
  '/offers': ['offer', ['priceCashChips', 'buybackPriceCashChips']],
  '/stock': ['buyStock', ['quantity', 'key']],
  '/requests': ['request', DEAL],
  '/buybacks': ['offerBack', DEAL],
};

export function createDiamondRoutes({ diamonds, json, requireUser, readBody }) {
  return async (req, res, url) => {
    const path = url.pathname;
    if (!path.startsWith(BASE)) return false;
    if (path === BASE && req.method === 'GET') { json(res, 200, diamonds.catalog()); return true; }
    const user = requireUser(req, res); if (!user) return true;
    if (path === `${BASE}/me` && req.method === 'GET') { json(res, 200, diamonds.list(user.id)); return true; }
    if (req.method !== 'POST') fail('Method not allowed.', 405);
    const write = Object.hasOwn(WRITES, path.slice(BASE.length)) && WRITES[path.slice(BASE.length)];
    if (write) { const body = fields(await readBody(req), write[1]); json(res, 200, diamonds[write[0]]({ ...body, userId: user.id })); return true; }
    const match = path.match(/^\/api\/marketplace\/diamonds\/(requests|buybacks)\/([^/]+)\/(approve|reject|cancel)$/);
    if (match) { fields(await readBody(req), []); json(res, 200, diamonds[match[1]][match[3]]({ userId: user.id, id: decodeURIComponent(match[2]) })); return true; }
    fail('Diamond route not found.', 404);
  };
}
