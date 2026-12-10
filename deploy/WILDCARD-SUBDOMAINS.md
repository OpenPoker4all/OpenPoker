# Wildcard Subdomains (`*.openplayers.live`) Cutover Guide

This enables every Organizer's `<club-slug>.openplayers.live` casino website and `creator.openplayers.live` Creator Studio on the existing Dexter + Traefik v3 host with **zero extra servers or per-club manual DNS edits**.

## 1. DNS (One-Time)
Add a single wildcard A record pointing at Dexter's public IPv4:

| Type | Host | Value | TTL |
|---|---|---|---|
| A | `*` | `<Dexter public IPv4>` | Automatic / 300s |

> Note: Traefik Let's Encrypt wildcard certificates (`*.openplayers.live`) require a **DNS-01** challenge provider (Cloudflare Free DNS or Namecheap API).

## 2. Traefik v3 Labels (`deploy/compose.yml`)
Once the DNS-01 certresolver (e.g. `letsencrypt-dns`) is configured on Dexter's Traefik instance:
1. Add `HostRegexp(\`^([a-z0-9-]+)\\.openplayers\\.live$\`)` to the `dangro` HTTPS router rule.
2. Attach TLS wildcard domain:
   - `traefik.http.routers.dangro.tls.domains[0].main=openplayers.live`
   - `traefik.http.routers.dangro.tls.domains[0].sans=*.openplayers.live`
3. Set `OPENPLAYERS_TENANT_DOMAIN=openplayers.live` in Dexter's `.env` (this is also the default).

## 3. Application Behavior (Already Implemented)
- `GET /api/tenant` inspects `Host` (or `?slug=`) and returns `{ kind: 'hub' | 'creator' | 'casino', ... }`.
- `originAllowed()` in `app/server/index.js` allows `creator.openplayers.live` and valid `<club-slug>.openplayers.live` origins automatically.
- Before DNS cutover, every Organizer's casino is already live and shareable at `https://openplayers.live/#/c/<club-slug>`.
