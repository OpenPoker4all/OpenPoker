# Option A: Organizer Casino Subdomains, Creator Studio & Simplified Hub

**Date:** 2026-12-10  
**Status:** Approved by operator (Option A)

## 1. Domain & Tenant Architecture (Option A)
- **`openplayers.live`** — **Main Hub**: Normal users see 4 clear destinations:
  1. **Organizers (Casinos)** (`#/organizers`)
  2. **Creators** (`#/creators`)
  3. **Marketplace** (`#/marketplace`)
  4. **My Profile & Subscriptions** (`#/my-page?tab=overview`)
- **`<club-slug>.openplayers.live`** (and `#/c/<club-slug>` path fallback) — **Organizer's Own Online Casino**:
  - Included automatically with an active `$9/mo` Organizer membership.
  - Shows only that Organizer's branded casino floor (Club name, unique Club Chip Badge, active Cash tables, Tournaments, Spin & Go, enabled plugins, member join/approval) plus a **Super Admin** portal for the owner.
  - Automatically pauses cleanly if the Organizer's monthly subscription expires, showing a renewal prompt to the owner.
- **`creator.openplayers.live`** (and `#/contributor`) — **Creator Studio**:
  - Clear 3-section dashboard showing monetization terms (80% creator / 20% platform), live status of every submitted/published plugin (`Submitted` → `Approved` → `Live` → `Revoked`), and focused submission workflow.

## 2. Slug & Subdomain Rules
- Stored in `organizer_club_slugs(owner_id PRIMARY KEY, slug UNIQUE, updated_at)`.
- Format: `^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$`, no consecutive `--`, cannot match reserved platform subdomains (`www`, `api`, `admin`, `creator`, `creators`, `organizer`, `organizers`, `marketplace`, `support`, `billing`, `auth`, `login`, `mail`, `status`, etc.).
- Auto-assigned from club name/nick on first access and editable by the organizer in Super Admin.

## 3. Infrastructure Readiness
- `app/server/index.js` `originAllowed(req)` accepts valid `*.openplayers.live` tenant hosts (`creator` or valid club slug syntax).
- `deploy/WILDCARD-SUBDOMAINS.md` documents the exact Traefik DNS-01 wildcard cert + `*` A-record cutover on Dexter.
