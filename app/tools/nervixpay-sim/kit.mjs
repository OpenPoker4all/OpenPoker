// SPDX-License-Identifier: AGPL-3.0-only
// Starts a real OpenPoker server with throwaway data against the simulator, with a club, a creator with one
// product, and two administrators, so a payment scenario is a few lines. See docs/PAYMENT-TESTING.md.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openFixtureDb, startServer } from '../../server/test-helpers.js';
import { startSimulator } from './service.mjs';

const GUARD = new URL('./offline-guard.mjs', import.meta.url).href;
const PASSWORD = 'payment-scenario-password';
const CLUB_PUBLISHER = 'sim-club-publisher';
export const OPERATOR_SECRET = 'simulated-operator-webhook-secret';
export const CLUB_FEE_CENTS = 500;
export const PRODUCT_CENTS = 1000;
const PRODUCT = 'contrib-sim-plugin';
const COMMISSION = '/api/admin/marketplace/commerce';

/** Payment settings of the person running the tests never reach the test server. */
const inheritedPaymentSettings = () => Object.fromEntries(Object.keys(process.env)
  .filter((name) => /NERVIXPAY|MARKETPLACE|GAMINGO|FUNDING|DANGG_|CLUB_|CHIP_SALES/.test(name)).map((name) => [name, '']));

export async function openShop({ env = {}, pollMs = 0, waitMs = 600 } = {}) {
  const sim = await startSimulator();
  const clubMerchant = sim.addMerchant(), creatorMerchant = sim.addMerchant(), hostMerchant = sim.addMerchant();
  const clubLink = sim.addLink(clubMerchant.id, { linkType: 'embed', prices: [{ network: 'polygon', currencyToken: 'USDC', amount: '5.00', pricingMode: 'fixed' }] });
  const settings = {
    ...inheritedPaymentSettings(),
    GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_PLAYER_CHIP_SALES: 'on', GGPOKER_PAID_CLUB_ENTRY: 'on',
    OPENPLAYERS_MARKETPLACE_AUTO_CHECKOUT: 'on', OPENPLAYERS_MARKETPLACE_RECEIPT_MERCHANT: creatorMerchant.id,
    OPENPLAYERS_MARKETPLACE_WEBHOOK_SECRET: OPERATOR_SECRET, OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS: JSON.stringify({ [creatorMerchant.id]: creatorMerchant.secret }),
    NERVIXPAY_CONNECTION_KEY: Buffer.alloc(32, 7).toString('base64'), NERVIXPAY_CLUB_MERCHANT_ID: clubMerchant.id, NERVIXPAY_CLUB_TOKEN: clubMerchant.token,
    DANGG_CLUB_ENTRY_PUBLISHER_ID: CLUB_PUBLISHER, DANGG_VERIFIED_CLUB_LINKS: JSON.stringify({ [CLUB_FEE_CENTS]: clubLink.id }),
    NODE_OPTIONS: `--import=${GUARD}`, NERVIXPAY_SIM_ORIGIN: sim.origin, NERVIXPAY_SIM_TEST_MODE: '',
    NERVIXPAY_SIM_POLL_MS: String(pollMs), NERVIXPAY_SIM_WAIT_MS: String(waitMs), ...env,
  };
  let srv, db;
  const start = async (dataDir) => {
    if (dataDir) settings.NERVIXPAY_SIM_REFUSED = path.join(dataDir, 'refused-connections.txt');
    srv = await startServer({ ...(dataDir ? { dataDir } : {}), env: settings });
    db = openFixtureDb(srv.dataDir);
  };
  const dataDir = mkdtempSync(path.join(tmpdir(), 'openpoker-payments-'));
  const removeData = () => rmSync(dataDir, { recursive: true, force: true });
  process.once('exit', removeData);
  try { await start(dataDir); } catch (error) { await sim.stop(); throw error; }

  const ok = (reply, what) => {
    if (reply.status !== 200 && reply.status !== 201) throw new Error(`${what}: ${reply.status} ${JSON.stringify(reply.data)}`);
    return reply.data;
  };
  let people = 0;
  async function signUp(name = 'player') {
    const login = `sim_${name}_${++people}`;
    const { user, token } = ok(await srv.post('/api/auth/register', { body: { login, nick: login, password: PASSWORD } }), 'sign up');
    return { id: user.id, token, login };
  }

  const secondAdmin = await signUp('admin');
  db.prepare('UPDATE users SET is_admin=1 WHERE id=?').run(secondAdmin.id);
  // Money can be moved only soon after signing in, which a new administrator or a restarted server has not seen.
  const admins = [];
  const signInAdmins = async () => { admins.splice(0, 2, await srv.login('admin', 'admin123'), await srv.login(secondAdmin.login, PASSWORD)); };
  await signInAdmins();

  const credit = (user, cents, reference, admin = 0) => srv.post('/api/admin/marketplace/billing/credits', { token: admins[admin], body: { userId: user.id, amountCents: cents, reference } });
  const serviceCredits = (user) => db.prepare('SELECT balance_cents FROM organizer_billing_accounts WHERE user_id=?').get(user.id)?.balance_cents ?? 0;
  async function member(role, name) {
    const user = await signUp(name);
    ok(await credit(user, 900, `seed-${user.id}`), 'seed credits');
    ok(await srv.post('/api/marketplace/billing/subscribe', { token: user.token, body: { role, idempotencyKey: 'first-month' } }), 'membership');
    return user;
  }
  /** Connects a NervixPay merchant the way an account does it, with the simulator approving at once. */
  async function connect(user, merchant) {
    ok(await srv.post('/api/account/nervixpay/connect', { token: user.token, body: { merchantId: merchant.id, mode: 'live' } }), 'connect');
    db.prepare('UPDATE nervixpay_user_connections SET next_poll_at=0 WHERE user_id=?').run(user.id);
    const state = ok(await srv.post('/api/account/nervixpay/poll', { token: user.token, body: {} }), 'approve');
    if (state.status !== 'verified') throw new Error(`merchant not connected: ${JSON.stringify(state)}`);
  }

  const host = await member('organizer', 'host'), creator = await member('contributor', 'creator');
  await connect(host, hostMerchant);
  await connect(creator, creatorMerchant);
  db.prepare(`INSERT INTO marketplace_publishers(id,owner_user_id,display_name,kind,nervixpay_merchant_id,status,created_at,updated_at)
    VALUES(?,?,'Simulated club publisher','individual',?,'approved','','')`).run(CLUB_PUBLISHER, secondAdmin.id, clubMerchant.id);
  ok(await srv.post('/api/organizers/me/profile', { token: host.token, body: { name: 'Simulated club', description: '', entryFeeCents: CLUB_FEE_CENTS } }), 'club');

  const publisher = ok(await srv.post('/api/marketplace/publisher', { token: creator.token, body: { displayName: 'Simulated creator', kind: 'individual', nervixpayMerchantId: creatorMerchant.id } }), 'publisher').publisher.id;
  ok(await srv.post(`${COMMISSION}/publishers/${publisher}/review`, { token: admins[0], body: { status: 'approved', reason: 'Payment test' } }), 'approve publisher');
  const fundCreator = (cents, reference, admin = 0) => srv.post(`${COMMISSION}/publishers/${publisher}/credits`, { token: admins[admin], body: { amountCents: cents, reference, kind: 'confirmed_topup' } });
  ok(await fundCreator(20_000, 'seed-commission'), 'commission credits');
  // A published plugin needs a merged GitHub change, so its rows are written directly.
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO marketplace_products(access_scope,id,slug,name,summary,description,category,delivery,status,pricing,price_cents,currency,features_json,featured,sort_order,created_at,updated_at)
    VALUES('player',?,?,'Simulated plugin','','','extensions','open_source_extension','available','one_time',?,'USD','[]',0,100,?,?)`).run(PRODUCT, PRODUCT, PRODUCT_CENTS, at, at);
  db.prepare(`INSERT INTO contributor_submissions(id,user_id,publisher_id,plugin_id,pr_number,head_sha,notes,proof_json,status,created_at,updated_at)
    VALUES(?,?,?,?,1,'sim','','{}','published',?,?)`).run(randomUUID(), creator.id, publisher, PRODUCT.replace('contrib-', ''), at, at);
  db.prepare('INSERT INTO marketplace_commerce_offers(product_id,publisher_id,created_at,updated_at) VALUES(?,?,?,?)').run(PRODUCT, publisher, at, at);

  const shop = {
    sim, host, creator, publisher, admins, clubLink, clubMerchant, creatorMerchant, hostMerchant, ok, signUp, member, credit, serviceCredits, fundCreator,
    get srv() { return srv; }, get db() { return db; },
    /** Kills the server without warning and starts it again on the same data. */
    async restart() { db.close(); await srv.stop('SIGKILL'); await start(srv.dataDir); await signInAdmins(); },
    async close() {
      db.close(); await srv.stop(); await sim.stop();
      process.removeListener('exit', removeData); removeData();
    },
    /** Connections the server tried to open to anywhere but this computer. */
    refused: () => (existsSync(settings.NERVIXPAY_SIM_REFUSED) ? readFileSync(settings.NERVIXPAY_SIM_REFUSED, 'utf8').trim().split('\n') : []),
    audit: (action) => db.prepare('SELECT COUNT(*) n FROM audit_log WHERE action=?').get(action).n,
    admin: (route, body, admin = 0) => srv.post(route, { token: admins[admin], body }),
    overview: async () => ok(await srv.get('/api/admin/nervixpay/overview', { token: admins[0] }), 'overview'),
    /** What the 30-second checks do, on demand. */
    reconcile: async () => ok(await srv.post('/api/admin/nervixpay/reconcile', { token: admins[0], body: {} }), 'reconcile'),
    async notify({ rawBody, headers }) {
      const response = await fetch(`${srv.base}/api/webhooks/nervixpay/marketplace`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: rawBody });
      return { status: response.status, data: await response.json() };
    },

    club: {
      open: (player) => srv.post(`/api/organizers/${host.id}/entry`, { token: player.token, body: {} }),
      async order(player) {
        const { order } = ok(await shop.club.open(player), 'club checkout');
        return { ...order, player, link: clubLink.id, reference: new URL(order.checkoutUrl).searchParams.get('ref') };
      },
      pay: (order, change = {}) => sim.pay(order.link, { reference: order.reference, ...change }),
      verify: (order, payment) => srv.post(`/api/club-entry/orders/${order.id}/verify`, { token: order.player.token, body: { paymentId: payment.id } }),
      status: async (order) => ok(await srv.get(`/api/club-entry/orders/${order.id}`, { token: order.player.token }), 'club order').order.status,
      member: async (player) => (await srv.get(`/api/organizers/${host.id}`, { token: player.token })).data.membershipStatus === 'approved',
      receipts: (order) => db.prepare('SELECT * FROM club_entry_payments WHERE order_id=?').all(order.id),
      reviews: (order) => db.prepare('SELECT * FROM club_payment_reviews WHERE order_id=? ORDER BY found_at').all(order.id),
      refund: (order, body = {}, admin = 0) => shop.admin(`/api/admin/nervixpay/club-orders/${order.id}/refund`,
        { sent: true, amountCents: CLUB_FEE_CENTS, reference: `0xrefund-${order.id}`, reason: 'Payment test', ...body }, admin),
      /** Moves an order into the past, as if it had been opened `ms` earlier. */
      age: (order, ms) => age('club_entry_orders', order.id, ms),
    },

    market: {
      open: (buyer, key = randomUUID()) => srv.post('/api/marketplace/checkout', { token: buyer.token, body: { productId: PRODUCT, expectedPriceCents: PRODUCT_CENTS, idempotencyKey: key, network: 'polygon', token: 'USDC' } }),
      async order(buyer) {
        const { order, binding } = ok(await shop.market.open(buyer), 'marketplace checkout');
        return { ...order, link: binding.provider_order_id };
      },
      pay: (order, change = {}) => sim.pay(order.link, { reference: order.id, ...change }),
      status: (order) => db.prepare('SELECT status FROM marketplace_orders WHERE id=?').get(order.id).status,
      access: (order) => db.prepare("SELECT COUNT(*) n FROM marketplace_paid_access WHERE order_id=? AND status='active'").get(order.id).n,
      commission: (order) => db.prepare("SELECT COALESCE(SUM(posted_delta_cents),0) n FROM marketplace_commission_ledger WHERE order_id=?").get(order.id).n,
      unmatched: async (order) => (await shop.overview()).unmatchedMarketplacePayments.filter((row) => row.order_id === order.id),
      refund: (order, refundReference, admin = 0) => shop.admin(`${COMMISSION}/orders/${order.id}/refund`, { refundReference }, admin),
      age: (order, ms) => age('marketplace_orders', order.id, ms),
    },

    chips: {
      /** A member asks for Cash Chips and the organizer sets a price; the checkout link comes from the simulator. */
      async order(player, amount = 1000, feeCents = 700) {
        db.prepare("INSERT OR IGNORE INTO organizer_club_members(organizer_id,user_id,status,message,created_at,updated_at) VALUES(?,?,'approved','',?,?)").run(host.id, player.id, at, at);
        const row = ok(await srv.post('/api/marketplace/chips/funding', { token: player.token, body: { organizerId: host.id, amount, key: randomUUID(), expectedCents: null } }), 'chip request');
        return { ...ok(await srv.post(`/api/marketplace/chips/funding/${row.id}/offer`, { token: host.token, body: { feeCents } }), 'chip offer'), player };
      },
      pay: (order, change = {}) => sim.pay(order.paymentLinkId, { reference: order.reference, ...change }),
      verify: (order, payment) => srv.post(`/api/marketplace/chips/funding/${order.id}/verify`, { token: order.player.token, body: { paymentId: payment.id } }),
      state: (order) => db.prepare('SELECT state FROM organizer_funding_requests WHERE id=?').get(order.id).state,
      balance: (player) => db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(host.id, `wallet:${player.id}`)?.balance ?? 0,
      total: () => db.prepare('SELECT SUM(balance) n FROM organizer_chip_accounts WHERE organizer_id=?').get(host.id).n,
      reviews: (order) => db.prepare('SELECT * FROM organizer_payment_reviews WHERE request_id=?').all(order.id),
    },

    events: {
      create: async (organizer = host) => {
        const made = ok(await srv.post('/api/tournaments/host', { token: organizer.token, body: { economy: 'organizer', name: 'Simulated event', format: 'NLH', mode: 'STANDARD',
          buyin: 0, fee: 0, starting_stack: 1000, blind_speed: 1, start_at: new Date(Date.now() + 3_600_000).toISOString(), idempotencyKey: randomUUID() } }), 'tournament');
        return made.id ?? made.tournament.id;
      },
      cancel: async (id, organizer = host) => ok(await srv.del(`/api/tournaments/host/${id}`, { token: organizer.token }), 'cancel tournament'),
    },
    /** Service credits and entry fee credit together: everything the organizer can spend here. */
    spendable: (user) => serviceCredits(user) + db.prepare('SELECT COALESCE(SUM(amount_cents),0) n FROM organizer_fee_credit_movements WHERE user_id=?').get(user.id).n,
  };
  function age(table, id, ms) {
    const row = db.prepare(`SELECT created_at,expires_at FROM ${table} WHERE id=?`).get(id);
    const back = (value) => new Date(Date.parse(value) - ms).toISOString();
    db.prepare(`UPDATE ${table} SET created_at=?,expires_at=? WHERE id=?`).run(back(row.created_at), back(row.expires_at), id);
  }
  return shop;
}
