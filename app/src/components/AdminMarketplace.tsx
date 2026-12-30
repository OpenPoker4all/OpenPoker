import { useI18n } from '../lib/i18n';
import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import {
  MANAGEMENT_PRODUCT_IDS, MARKETPLACE_CATEGORY_LABELS, MARKETPLACE_DELIVERY_LABELS, marketplaceApi, marketplacePrice,
  type MarketplaceAdminData, type MarketplaceEntitlement, type MarketplaceProduct,
  type MarketplaceProductInput, type MarketplaceRequest, type MarketplaceSettings,
} from '../lib/marketplace-api';
import '../admin-marketplace.css';
import { ManagementPlugins } from './ManagementPlugins';
import { AdminMarketplaceFinance } from './AdminMarketplaceFinance';
import { ContributorWorkspace } from './ContributorWorkspace';
import { marketplaceCommerceApi } from '../lib/marketplace-commerce-api';
import { appLocale } from '../lib/appLocale';

type Tab = 'catalog' | 'requests' | 'access' | 'content' | 'plugins' | 'finance';
type UserChoice = { id: number; nick: string; login?: string };
type AccessSeed = { user: UserChoice; productId: string; requestId: number };

const TABS: { id: Tab; label: string }[] = [
  { id: 'catalog', label: 'Catalog' }, { id: 'requests', label: 'Requests' },
  { id: 'access', label: 'Manual access' }, { id: 'content', label: 'Content' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'finance', label: 'Finance and activations' },
];
const STATUS_LABELS = { draft: 'Draft', coming_soon: 'Coming soon', available: 'Available', archived: 'Archived' };
const REQUEST_LABELS = { pending: 'Pending', approved: 'Approved', declined: 'Declined' };
const PRICING_LABELS = { quote: 'Quote on request', free: 'Free', one_time: 'One-time payment', monthly: 'Monthly', yearly: 'Yearly' };
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The operation failed. Try again.';
const slugify = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '');
const dateLabel = (value?: string | null) => {
  if (!value) return 'No expiration';
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : new Intl.DateTimeFormat(appLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

function Field({ label, children, hint, wide = false }: { label: string; children: ReactNode; hint?: string; wide?: boolean }) {
  return <label className={`ma-field${wide ? ' ma-field-wide' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="ma-empty"><span className="ma-empty-mark" aria-hidden="true">◇</span><h4>{title}</h4>{children && <p>{children}</p>}</div>;
}

function ErrorNotice({ message }: { message: string }) {
  return message ? <div className="ma-notice ma-notice-error" role="alert">{message}</div> : null;
}

function productInput(product?: MarketplaceProduct): MarketplaceProductInput {
  return product ? {
    slug: product.slug, name: product.name, summary: product.summary, description: product.description,
    access_scope: product.access_scope, category: product.category, delivery: product.delivery, status: product.status, pricing: product.pricing,
    price_cents: product.price_cents, currency: product.currency, features: [...product.features],
    featured: product.featured, sort_order: product.sort_order,
  } : {
    slug: '', name: '', summary: '', description: '', category: 'hosting', delivery: 'hosted_service',
    access_scope: 'organizer', status: 'draft', pricing: 'quote', price_cents: null, currency: 'EUR', features: [], featured: false, sort_order: 0,
  };
}

function ProductEditor({ product, onClose, onSaved, onDirtyChange }: {
  product?: MarketplaceProduct; onClose: () => void; onSaved: (product: MarketplaceProduct) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const initial = useMemo(() => productInput(product), [product]);
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [featureText, setFeatureText] = useState(initial.features.join('\n'));
  const [price, setPrice] = useState(initial.price_cents === null ? '' : String(initial.price_cents / 100));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || featureText !== saved.features.join('\n') || price !== (saved.price_cents === null ? '' : String(saved.price_cents / 100));
  const priced = ['one_time', 'monthly', 'yearly'].includes(draft.pricing);
  const managementProduct = Boolean(product && MANAGEMENT_PRODUCT_IDS.has(product.id));
  useEffect(() => { nameInput.current?.focus(); }, []);
  // Refresh an untouched editor from the server without rebasing unsaved changes.
  useEffect(() => {
    if (dirty) return;
    setSaved(initial);
    setDraft(initial);
    setFeatureText(initial.features.join('\n'));
    setPrice(initial.price_cents === null ? '' : String(initial.price_cents / 100));
  }, [initial, dirty]);
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  const edit = <K extends keyof MarketplaceProductInput>(key: K, value: MarketplaceProductInput[K]) => setDraft((current) => ({ ...current, [key]: value }));

  const save = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    const amount = Number(price.replace(',', '.'));
    if (priced && (!price.trim() || !Number.isFinite(amount) || amount <= 0)) { setError('Enter a valid price greater than zero. For a free offer, select “Free” pricing.'); return; }
    const features = featureText.split('\n').map((line) => line.trim()).filter(Boolean);
    if (features.length > 12) { setError('You can add up to 12 benefits, one per line.'); return; }
    if (features.some((line) => line.length > 160)) { setError('Each benefit can contain up to 160 characters.'); return; }
    if (draft.status === 'archived' && product?.status !== 'archived' && !window.confirm(t('Archive this product? It will disappear from the public catalog. Requests and access history are retained.'))) return;
    setSaving(true);
    try {
      const payload: MarketplaceProductInput = {
        ...draft, name: draft.name.trim(), slug: draft.slug.trim(), summary: draft.summary.trim(),
        description: draft.description.trim(), features, price_cents: priced ? Math.round(amount * 100) : null,
      };
      const result = product ? await marketplaceApi.admin.updateProduct(product.id, payload) : await marketplaceApi.admin.createProduct(payload);
      onDirtyChange(false); onSaved(result.product);
    } catch (failure) { setError(errorText(failure)); }
    finally { setSaving(false); }
  };

  return <section className="ma-panel ma-editor" aria-labelledby="ma-editor-title">
    <div className="ma-panel-heading"><div><span className="ma-eyebrow">{product ? 'EDIT PRODUCT' : 'NEW PRODUCT'}</span><h3 id="ma-editor-title">{product?.name || 'Build your offer'}</h3></div><button type="button" className="ma-icon-button" aria-label="Close editor" onClick={onClose} disabled={saving}>×</button></div>
    <form onSubmit={save} className="ma-form" aria-busy={saving}><fieldset className="ma-fieldset" disabled={saving}>
      <ErrorNotice message={error} />
      <div className="ma-form-grid">
        <Field label="Product name" wide><input ref={nameInput} value={draft.name} required minLength={2} maxLength={120} onChange={(event) => { const name = event.target.value; setDraft((current) => ({ ...current, name, ...(!product && (!current.slug || current.slug === slugify(current.name)) ? { slug: slugify(name) } : {}) })); }} /></Field>
        <Field label="Public identifier" hint="Lowercase letters, numbers, and hyphens." wide><input value={draft.slug} required maxLength={80} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" onChange={(event) => edit('slug', event.target.value)} /></Field>
        <Field label="Short description" wide><textarea rows={2} required maxLength={240} value={draft.summary} onChange={(event) => edit('summary', event.target.value)} /></Field>
        <Field label="Full description" wide><textarea rows={5} maxLength={6000} value={draft.description} onChange={(event) => edit('description', event.target.value)} /></Field>
        <Field label="Product access"><select value={draft.access_scope} disabled={managementProduct} onChange={(event) => edit('access_scope', event.target.value as MarketplaceProductInput['access_scope'])}><option value="organizer">Organizer · active subscription</option><option value="player">Player · no organizer subscription</option></select></Field>
        <Field label="Category"><select value={draft.category} onChange={(event) => edit('category', event.target.value as MarketplaceProductInput['category'])}>{Object.entries(MARKETPLACE_CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="Product type"><select value={draft.delivery} onChange={(event) => edit('delivery', event.target.value as MarketplaceProductInput['delivery'])}>{Object.entries(MARKETPLACE_DELIVERY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="Visibility"><select value={draft.status} onChange={(event) => edit('status', event.target.value as MarketplaceProductInput['status'])}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="Catalog position" hint="Lower numbers appear first."><input type="number" min={-10000} max={10000} step={1} value={draft.sort_order} onChange={(event) => edit('sort_order', Number(event.target.value))} /></Field>
        <Field label="Pricing" hint={managementProduct ? 'Admin plugins use a quote or paid pricing.' : undefined}><select value={draft.pricing} onChange={(event) => edit('pricing', event.target.value as MarketplaceProductInput['pricing'])}>{Object.entries(PRICING_LABELS).filter(([value]) => !managementProduct || value !== 'free').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="Currency" hint={managementProduct ? 'Plugin orders and commission credits are recorded in USD.' : undefined}><select value={draft.currency} disabled={managementProduct} onChange={(event) => edit('currency', event.target.value as MarketplaceProductInput['currency'])}>{(managementProduct ? ['USD'] : ['EUR', 'RON', 'USD']).map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></Field>
        {priced && <Field label="Displayed price" hint="The displayed value does not enable online payments." wide><input inputMode="decimal" type="number" min="0.01" max={1000000} step="0.01" required value={price} onChange={(event) => setPrice(event.target.value)} /></Field>}
        <Field label="Included benefits" hint="One benefit per line, up to 12." wide><textarea rows={5} maxLength={2000} value={featureText} onChange={(event) => setFeatureText(event.target.value)} /></Field>
      </div>
      <label className="ma-check"><input type="checkbox" checked={draft.featured} onChange={(event) => edit('featured', event.target.checked)} /><span>Feature this product in the catalog</span></label>
      <p className="ma-hint">Drafts and archived products are visible only to admins. Publish as “Available” only an offer you can deliver.</p>
      <div className="ma-form-actions"><button type="button" className="ma-button ma-button-secondary" onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className="ma-button ma-button-primary" disabled={saving || (Boolean(product) && !dirty)}>{saving ? 'Saving…' : product ? 'Save product' : 'Create product'}</button></div>
    </fieldset></form>
  </section>;
}

function RequestsPanel({ requests, products, onRefresh, onGrant, onDirtyChange, onNotice }: {
  requests: MarketplaceRequest[]; products: MarketplaceProduct[]; onRefresh: () => Promise<void>;
  onGrant: (request: MarketplaceRequest) => void; onDirtyChange: (dirty: boolean) => void; onNotice: (message: string) => void;
}) {
  const [filter, setFilter] = useState('pending');
  const [query, setQuery] = useState('');
  const [responses, setResponses] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const dirty = requests.some((request) => responses[request.id] !== undefined && responses[request.id] !== request.response);
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  const visible = requests.filter((request) => (!filter || request.status === filter) && `${request.user_nick || ''} ${request.product_name} ${request.message} ${request.id}`.toLocaleLowerCase(appLocale()).includes(query.toLocaleLowerCase(appLocale())));
  const review = async (request: MarketplaceRequest, status: MarketplaceRequest['status']) => {
    const response = (responses[request.id] ?? request.response).trim();
    if (!response) { setError('Write a response to the user before making a decision.'); document.getElementById(`ma-response-${request.id}`)?.focus(); return; }
    setBusy(request.id); setError('');
    try {
      await marketplaceApi.admin.reviewRequest(request.id, status, response);
      setResponses((current) => { const next = { ...current }; delete next[request.id]; return next; });
      onNotice('The decision was saved. The user can see it in their requests.');
      await onRefresh();
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(null); }
  };
  return <section aria-label="Marketplace requests">
    <div className="ma-toolbar"><input aria-label="Search requests" placeholder="Search for a user, product, or message…" value={query} onChange={(event) => setQuery(event.target.value)} /><select aria-label="Filter request status" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">All requests</option>{Object.entries(REQUEST_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
    <p className="ma-hint">The response is visible to the requester. Approving a request does not charge a payment or automatically grant service access.</p>
    <ErrorNotice message={error} />
    {!visible.length ? <Empty title="No requests in this list">Requests submitted from the public page appear here.</Empty> : <div className="ma-request-list">{visible.map((request) => <article className="ma-panel ma-request" key={request.id}>
      <div className="ma-request-heading"><div><span className="ma-eyebrow">REQUEST #{request.id}</span><h3>{request.product_name}</h3><p>{request.user_nick || `User #${request.user_id}`} <span>· {dateLabel(request.created_at)}</span></p></div><span className={`ma-badge ma-status-${request.status}`}>{REQUEST_LABELS[request.status]}</span></div>
      <p className="ma-request-message">{request.message || 'The user requested information without an additional message.'}</p>
      <label className="ma-field"><span>Response to user</span><textarea id={`ma-response-${request.id}`} rows={3} maxLength={2000} disabled={busy !== null} value={responses[request.id] ?? request.response} onChange={(event) => setResponses((current) => ({ ...current, [request.id]: event.target.value }))} placeholder="Explain availability and next steps…" /></label>
      <div className="ma-request-actions"><button type="button" className="ma-button ma-button-secondary" disabled={busy !== null} onClick={() => review(request, 'declined')}>{busy === request.id ? 'Saving…' : 'Decline request'}</button><button type="button" className="ma-button ma-button-primary" disabled={busy !== null} onClick={() => review(request, 'approved')}>{request.status === 'approved' ? 'Save response' : 'Approve request'}</button>{request.status === 'approved' && products.some((product) => product.id === request.product_id && product.status === 'available') && <button type="button" className="ma-button ma-button-secondary" disabled={busy !== null} onClick={() => onGrant(request)}>{MANAGEMENT_PRODUCT_IDS.has(request.product_id) ? 'Prepare order ↗' : 'Prepare access ↗'}</button>}</div>
    </article>)}</div>}
  </section>;
}

function AccessPanel({ products, entitlements, seed, onRefresh, onDirtyChange, onNotice }: {
  products: MarketplaceProduct[]; entitlements: MarketplaceEntitlement[]; seed: AccessSeed | null;
  onRefresh: () => Promise<void>; onDirtyChange: (dirty: boolean) => void; onNotice: (message: string) => void;
}) {
  const { t } = useI18n();
  const available = products.filter((product) => product.status === 'available' && !MANAGEMENT_PRODUCT_IDS.has(product.id));
  const [choice, setChoice] = useState<UserChoice | null>(seed?.user || null);
  const [query, setQuery] = useState(seed?.user.nick || '');
  const [matches, setMatches] = useState<UserChoice[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [productId, setProductId] = useState(seed?.productId || '');
  const [expires, setExpires] = useState('');
  const [note, setNote] = useState(seed ? `Request #${seed.requestId}` : '');
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const dirty = Boolean(choice || productId || expires || note || query);
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  useEffect(() => {
    let cancelled = false;
    setSearchError(''); setSearched(false);
    if (choice || query.trim().length < 2) { setMatches([]); setSearching(false); return; }
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.admin.users({ q: query.trim(), status: 'active', limit: 10, offset: 0 });
        if (!cancelled) { setMatches(result.users.map((user) => ({ id: user.id, nick: user.nick, login: user.login }))); setSearched(true); }
      } catch (failure) { if (!cancelled) setSearchError(errorText(failure)); }
      finally { if (!cancelled) setSearching(false); }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, choice]);
  const grant = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    if (!choice) { setError('Select an existing user from the search results.'); return; }
    if (!available.some((product) => product.id === productId)) { setError('Select an available product.'); return; }
    const expiry = expires ? new Date(expires) : null;
    if (expiry && (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now())) { setError('The expiration date must be in the future.'); return; }
    setBusy('grant');
    try {
      await marketplaceApi.admin.grantAccess({ user_id: choice.id, product_id: productId, expires_at: expiry?.toISOString() || null, note: note.trim() });
      setChoice(null); setQuery(''); setProductId(''); setExpires(''); setNote('');
      onNotice('Service access was recorded. No payment was charged.');
      await onRefresh();
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(null); }
  };
  const revoke = async (entry: MarketplaceEntitlement) => {
    if (!window.confirm(t('Revoke access to “{product}” for {user}? The record remains in history.').replace('{product}', () => String(entry.product_name)).replace('{user}', () => String(entry.user_nick || `#${entry.user_id}`)))) return;
    setError(''); setBusy(`revoke-${entry.id}`);
    try { await marketplaceApi.admin.revokeAccess(entry.id); onNotice('Access revoked.'); await onRefresh(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(null); }
  };
  const isExpired = (entry: MarketplaceEntitlement) => entry.status === 'active' && Boolean(entry.expires_at) && new Date(entry.expires_at!).getTime() <= Date.now();
  const visible = entitlements.filter((entry) => !filter || (filter === 'expired' ? isExpired(entry) : filter === 'active' ? entry.status === 'active' && !isExpired(entry) : entry.status === 'revoked'));
  return <section className="ma-access-grid" aria-label="Service access">
    <form className="ma-panel ma-grant" onSubmit={grant} aria-busy={busy === 'grant'}><fieldset className="ma-fieldset" disabled={busy !== null}>
      <div className="ma-panel-heading"><div><span className="ma-eyebrow">MANUAL ACCESS</span><h3>Grant access to a service</h3></div></div>
      <p className="ma-hint">Record access rights for an available offer. Service delivery follows the offer; this operation does not install modules or charge money.</p>
      <p className="ma-hint">Admin plugins are activated through a verified paid order in the “Finance and activations” tab. Manual access does not unlock them.</p>
      <ErrorNotice message={error} />
      <Field label="Existing user" hint="Search by name or account, at least two characters."><input autoComplete="off" value={query} onChange={(event) => { setChoice(null); setQuery(event.target.value); }} placeholder="Search for a user…" /></Field>
      {choice ? <div className="ma-selected-user"><span><strong>{choice.nick}</strong><small>{choice.login || `ID ${choice.id}`}</small></span><button type="button" className="ma-text-button" onClick={() => { setChoice(null); setQuery(''); }}>Change</button></div> : <div className="ma-user-results" aria-live="polite">{searching && <p>Searching…</p>}{searchError && <p className="ma-inline-error">{searchError}</p>}{!searching && searched && !matches.length && <p>No active users found.</p>}{matches.map((user) => <button type="button" key={user.id} onClick={() => { setChoice(user); setQuery(user.nick); setMatches([]); }}><strong>{user.nick}</strong><span>{user.login} · #{user.id}</span></button>)}</div>}
      <Field label="Available product"><select required value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Select product</option>{available.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></Field>
      {!available.length && <p className="ma-hint">First publish an offer as “Available”. Coming-soon products cannot receive active access.</p>}
      <Field label="Expires at (local time)" hint="Leave blank for access without an expiration."><input type="datetime-local" value={expires} onChange={(event) => setExpires(event.target.value)} /></Field>
      <Field label="Internal note" hint="Visible only to administrators."><textarea rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <button className="ma-button ma-button-primary" type="submit" disabled={busy !== null || !available.length}>{busy === 'grant' ? 'Granting access…' : 'Grant access'}</button>
    </fieldset></form>
    <div className="ma-access-list"><div className="ma-toolbar"><h3>Access register</h3><select aria-label="Filter access" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">All records</option><option value="active">Active</option><option value="expired">Expired</option><option value="revoked">Revoked</option></select></div>
      {!visible.length ? <Empty title="No records">Manually granted access appears here with its status and expiration.</Empty> : visible.map((entry) => <article key={entry.id} className="ma-panel ma-access-entry"><div className="ma-request-heading"><div><h3>{entry.product_name}</h3><p>{entry.user_nick || `User #${entry.user_id}`}</p></div><span className={`ma-badge ma-status-${entry.status === 'revoked' ? 'archived' : isExpired(entry) ? 'declined' : 'available'}`}>{entry.status === 'revoked' ? 'Revoked' : isExpired(entry) ? 'Expired' : 'Active'}</span></div><dl><div><dt>Granted</dt><dd>{dateLabel(entry.created_at)}</dd></div><div><dt>Expiration</dt><dd>{dateLabel(entry.expires_at)}</dd></div></dl>{entry.note && <p className="ma-internal-note">{entry.note}</p>}{entry.status === 'active' && <button type="button" className="ma-button ma-button-danger" disabled={busy !== null} onClick={() => revoke(entry)}>{busy === `revoke-${entry.id}` ? 'Revoking…' : 'Revoke access'}</button>}</article>)}
    </div>
  </section>;
}

function ContentPanel({ settings, onSaved, onDirtyChange }: {
  settings: MarketplaceSettings; onSaved: (settings: MarketplaceSettings) => void; onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => {
    if (dirty) return;
    setDraft(settings);
    setSaved(settings);
  }, [settings, dirty]);
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  const save = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const result = await marketplaceApi.admin.updateSettings({ ...draft, title: draft.title.trim(), subtitle: draft.subtitle.trim(), contact_note: draft.contact_note.trim() });
      setDraft(result.settings); setSaved(result.settings); onSaved(result.settings);
    } catch (failure) { setError(errorText(failure)); }
    finally { setSaving(false); }
  };
  return <div className="ma-content-grid">
    <form className="ma-panel ma-content-form" onSubmit={save} aria-busy={saving}>
      <fieldset className="ma-fieldset" disabled={saving}>
        <div className="ma-panel-heading"><div><span className="ma-eyebrow">PUBLIC PAGE</span><h3>Marketplace message</h3></div></div>
        <ErrorNotice message={error} />
        <Field label="Page title"><input required maxLength={140} value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} /></Field>
        <Field label="Introduction"><textarea rows={4} maxLength={1000} value={draft.subtitle} onChange={(event) => setDraft((current) => ({ ...current, subtitle: event.target.value }))} /></Field>
        <Field label="Request instructions"><textarea rows={4} maxLength={1000} value={draft.contact_note} onChange={(event) => setDraft((current) => ({ ...current, contact_note: event.target.value }))} /></Field>
        <label className="ma-check ma-requests-switch"><input type="checkbox" checked={draft.requests_enabled} onChange={(event) => setDraft((current) => ({ ...current, requests_enabled: event.target.checked }))} /><span><strong>Receive new requests</strong><small>Pause the form while keeping the catalog and existing requests available.</small></span></label>
        <div className="ma-form-actions"><button type="button" className="ma-button ma-button-secondary" disabled={!dirty || saving} onClick={() => { if (window.confirm(t('Discard unsaved page changes?'))) setDraft(saved); }}>Reset</button><button type="submit" className="ma-button ma-button-primary" disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save content'}</button></div>
      </fieldset>
    </form>
    <aside className="ma-panel ma-content-help">
      <span className="ma-eyebrow">OFFER VISIBILITY</span><h3>How offers appear to the community</h3>
      <ol>
        <li><strong>Draft</strong><span>Prepare the offer privately.</span></li>
        <li><strong>Coming soon</strong><span>People can preview the offer and express interest.</span></li>
        <li><strong>Available</strong><span>Receive requests and grant access to this service.</span></li>
        <li><strong>Archived</strong><span>Hide the offer from the catalog and retain its history.</span></li>
      </ol>
      <p>Prices describe each offer. Online payments are disabled in this version of Marketplace.</p>
    </aside>
  </div>;
}

/** Persistent owner controls. All mutations use the existing private /api/admin boundary. */
export function AdminMarketplace({ onDirtyChange, onOpenNervixPay }: { onDirtyChange?: (dirty: boolean) => void; onOpenNervixPay?: () => void }) {
  const { t } = useI18n();
  const [data, setData] = useState<MarketplaceAdminData | null>(null);
  const [checkoutEnabled, setCheckoutEnabled] = useState(false);
  const [tab, setTab] = useState<Tab>('catalog');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirtyState(value);
  }, []);
  const [editor, setEditor] = useState<MarketplaceProduct | 'new' | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [archiving, setArchiving] = useState<string | null>(null);
  const [seed, setSeed] = useState<AccessSeed | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const turn = ++latest.current;
    setLoading(true); setError('');
    try {
      const [refreshed, commerce] = await Promise.all([
        marketplaceApi.admin.get(),
        marketplaceCommerceApi.get().catch(() => null),
      ]);
      if (turn !== latest.current) return;
      setData(refreshed);
      if (commerce) setCheckoutEnabled(Boolean(commerce.checkout_enabled));
      setEditor((current) => {
        if (dirtyRef.current || !current || current === 'new') return current;
        return refreshed.products.find((product) => product.id === current.id) || null;
      });
    }
    catch (failure) { if (turn === latest.current) setError(errorText(failure)); }
    finally { if (turn === latest.current) setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const preventLoss = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', preventLoss);
    return () => window.removeEventListener('beforeunload', preventLoss);
  }, [dirty]);
  const canDiscard = () => !dirty || window.confirm(t('Discard unsaved changes?'));
  const switchTab = (next: Tab) => {
    if (next === tab || !canDiscard()) return;
    setDirty(false); setEditor(null); setSeed(null); setTab(next); setError(''); setNotice('');
  };
  const openEditor = (product: MarketplaceProduct | 'new' | null) => {
    if (!canDiscard()) return;
    setDirty(false); setEditor(product); setError(''); setNotice('');
  };
  const productSaved = (product: MarketplaceProduct) => {
    setDirty(false); setEditor(null); setNotice(t('“{product}” was saved.').replace('{product}', () => String(product.name))); void load();
  };
  const archive = async (product: MarketplaceProduct) => {
    if (!canDiscard() || !window.confirm(t('Archive “{product}”? This hides the product from the public and preserves requests and existing access.').replace('{product}', () => String(product.name)))) return;
    setArchiving(product.id); setError('');
    try {
      const { product: archived } = await marketplaceApi.admin.updateProduct(product.id, { status: 'archived' });
      setData(current => {
        if (!current) return current;
        const previous = current.products.find(item => item.id === archived.id);
        const wasPublished = previous?.status === 'available' || previous?.status === 'coming_soon';
        return {
          ...current,
          products: current.products.map(item => item.id === archived.id ? archived : item),
          stats: { ...current.stats, published: current.stats.published - Number(wasPublished) },
        };
      });
      setEditor(null); setDirty(false); setNotice('Product archived.');
      await load();
    }
    catch (failure) { setError(errorText(failure)); }
    finally { setArchiving(null); }
  };
  const prepareGrant = (request: MarketplaceRequest) => {
    if (!canDiscard()) return;
    setDirty(false); setSeed({ user: { id: request.user_id, nick: request.user_nick || `User #${request.user_id}` }, productId: request.product_id, requestId: request.id }); setTab(MANAGEMENT_PRODUCT_IDS.has(request.product_id) ? 'finance' : 'access'); setNotice('');
  };
  const products = (data?.products || []).filter((product) => (!status || product.status === status) && `${product.name} ${product.summary} ${product.slug}`.toLocaleLowerCase(appLocale()).includes(query.toLocaleLowerCase(appLocale())));

  return <div className="market-admin">
    <header className="ma-header"><div><span className="ma-eyebrow">OPENPLAYERS · SALES MANAGEMENT</span><h2>Marketplace</h2><p>Organize offers, respond to the community, and manage access.</p></div><div className="ma-header-actions"><a className="ma-button ma-button-secondary" href="/marketplace" target="_blank" rel="noreferrer">View page ↗</a><button type="button" className="ma-button ma-button-secondary" onClick={() => void load()} disabled={loading || dirty} title={dirty ? 'Save or cancel changes before refreshing.' : 'Refresh data'}>{loading ? 'Loading…' : 'Refresh'}</button></div></header>
    {error && <div className="ma-notice ma-notice-error" role="alert"><strong>{notice === 'Product archived.' ? 'Catalog refresh failed.' : 'Data could not be loaded or saved.'}</strong><span>{error}</span>{!data && <p>Administration requires an administrator account and the configured private OpenPlayers connection.</p>}<button type="button" className="ma-text-button" disabled={loading || dirty} onClick={() => void load()}>Try again</button></div>}
    {notice && <div className="ma-notice ma-notice-success" role="status">{notice}<button type="button" aria-label="Close confirmation" className="ma-icon-button" onClick={() => setNotice('')}>×</button></div>}
    {!data ? !error && <div className="ma-loading" role="status"><span className="ma-spinner" />Loading marketplace administration…</div> : <>
      <div className="ma-stats"><div><span>Products</span><strong>{data.stats.products}</strong><small>in the admin catalog</small></div><div><span>Published</span><strong>{data.stats.published}</strong><small>visible to the community</small></div><div><span>Pending requests</span><strong>{data.stats.pending}</strong><small>need a response</small></div><div><span>Active manual access</span><strong>{data.stats.active_access}</strong><small>Unexpired manual records</small></div></div>
      <div className="ma-tabs" role="tablist" aria-label="Marketplace administration">{TABS.map((item, index) => <button key={item.id} id={`ma-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls={`ma-panel-${item.id}`} tabIndex={tab === item.id ? 0 : -1} onClick={() => switchTab(item.id)} onKeyDown={(event) => { if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return; event.preventDefault(); const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]; if (next.id === tab || !canDiscard()) return; setDirty(false); setEditor(null); setSeed(null); setTab(next.id); document.getElementById(`ma-tab-${next.id}`)?.focus(); }}>{item.label}{item.id === 'requests' && data.stats.pending > 0 && <span>{data.stats.pending}</span>}</button>)}</div>
      <div role="tabpanel" id={`ma-panel-${tab}`} aria-labelledby={`ma-tab-${tab}`}>
        {tab === 'catalog' && <>
          <div className="ma-toolbar"><input aria-label="Search catalog" placeholder="Search for a product…" value={query} onChange={(event) => setQuery(event.target.value)} /><select aria-label="Filter product visibility" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button type="button" className="ma-button ma-button-primary" onClick={() => openEditor('new')}>＋ Add product</button></div>
          <div className={`ma-catalog-layout${editor ? ' ma-catalog-editing' : ''}`}><div className="ma-product-list">{!products.length ? <Empty title="No products found">Add a new offer or change the filters.</Empty> : products.map((product) => <article key={product.id} className={`ma-panel ma-product${typeof editor === 'object' && editor?.id === product.id ? ' ma-product-selected' : ''}`}><div className="ma-product-top"><span className={`ma-badge ma-status-${product.status}`}>{STATUS_LABELS[product.status]}</span>{product.featured && <span className="ma-featured">★ Featured</span>}</div><div className="ma-product-heading"><span className="ma-product-symbol" aria-hidden="true">{product.category === 'hosting' ? '◈' : product.category === 'tools' ? '♜' : product.category === 'customization' ? '✦' : '⌘'}</span><div><h3>{product.name}</h3><span>{MARKETPLACE_CATEGORY_LABELS[product.category]} · {MARKETPLACE_DELIVERY_LABELS[product.delivery]}</span></div></div><p>{product.summary}</p><div className="ma-product-footer"><strong>{marketplacePrice(product)}</strong><div><button type="button" className="ma-button ma-button-secondary" onClick={() => openEditor(product)}>Edit</button>{product.status !== 'archived' && <button type="button" className="ma-text-button" disabled={archiving !== null} onClick={() => void archive(product)}>{archiving === product.id ? 'Archiving…' : 'Archive'}</button>}</div></div></article>)}</div>{editor && <ProductEditor key={editor === 'new' ? 'new' : editor.id} product={editor === 'new' ? undefined : editor} onClose={() => openEditor(null)} onSaved={productSaved} onDirtyChange={setDirty} />}</div>
        </>}
        {tab === 'requests' && <RequestsPanel requests={data.requests} products={data.products} onRefresh={load} onGrant={prepareGrant} onDirtyChange={setDirty} onNotice={setNotice} />}
        {tab === 'access' && <AccessPanel products={data.products} entitlements={data.entitlements} seed={seed} onRefresh={load} onDirtyChange={setDirty} onNotice={setNotice} />}
        {tab === 'content' && <ContentPanel settings={data.settings} onSaved={(settings) => { setData((current) => current ? { ...current, settings } : current); setNotice('Public content was saved.'); }} onDirtyChange={setDirty} />}
        {tab === 'plugins' && <><ManagementPlugins admin /><ContributorWorkspace admin /></>}
        {tab === 'finance' && <AdminMarketplaceFinance products={data.products} onDirtyChange={setDirty} initialOrder={seed ? { buyerUserId: seed.user.id, productId: seed.productId } : undefined} />}
      </div>
      <footer className="ma-footer">
        <span>Changes are stored in the database and admin log.</span>
        <span>
          {checkoutEnabled ? 'Online payments: active via NervixPay' : 'Online payments: manual operator verification'}
          {onOpenNervixPay && <> · <button type="button" className="ma-text-button" onClick={onOpenNervixPay}>Configure NervixPay →</button></>}
        </span>
      </footer>
    </>}
  </div>;
}
