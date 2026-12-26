# DNS, TLS and routing for openplayers.live

`openplayers.live` is the public address of the service. `dangg.live` is the legacy address
from before the rename and stays routed; see [Legacy address](#legacy-address-dangglive).

Both domains point at the same droplet. Take its IPv4 from the private operator inventory.

## Records for openplayers.live

DNS is hosted at **Cloudflare**.

| Type | Host | Value | Purpose |
|---|---|---|---|
| A | `@` | the droplet IPv4 | Site |
| A | `www` | the droplet IPv4 | Redirects to the apex |
| A | `*` | the droplet IPv4 | Club and creator sites; see [WILDCARD-SUBDOMAINS.md](WILDCARD-SUBDOMAINS.md) |
| MX, TXT | `@` | Cloudflare Email Routing | Mail to `@openplayers.live` |

An address such as `support@openplayers.live` receives mail only if Cloudflare Email Routing
has a rule for it or a catch-all rule. The app shows `support@` and `help@`.

## TLS and routing

**Traefik v3** terminates TLS on Dexter:

- HTTP `:80` redirects to HTTPS.
- HTTPS `:443` uses Let's Encrypt certificates. The apex and `www` use the HTTP challenge;
  club subdomains use the DNS challenge (`letsencrypt-dns`).
- The game container stays bound to `127.0.0.1:5198`. Traefik reaches it over the
  `crawdbot-worker_default` Docker network.
- UFW allows inbound `80/tcp` and `443/tcp`.

The routing rules are the labels in [`compose.yml`](compose.yml).

## Verify

```bash
dig openplayers.live A +short
dig www.openplayers.live A +short

curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://openplayers.live/healthz
curl -sS -o /dev/null -w '%{http_code}\n' https://openplayers.live/healthz

echo | openssl s_client -servername openplayers.live -connect openplayers.live:443 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
```

Expected: a redirect from HTTP to HTTPS, HTTPS `200`, and a current Let's Encrypt certificate.

## Legacy address dangg.live

Registered and hosted at **Namecheap** (`dns1.registrar-servers.com`,
`dns2.registrar-servers.com`), with A records for `@` and `www`.

Browser page loads get a `301` to https://openplayers.live. API calls, health checks and older
desktop apps are still served on it, because those apps load `dangg.live` directly and refuse
cross-origin redirects. Keep the domain registered and its Traefik rules in place until no
supported desktop version uses it.

```bash
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Accept: text/html' https://dangg.live/
curl -sS -o /dev/null -w '%{http_code}\n' https://dangg.live/healthz
```

Expected: `301 https://openplayers.live/`, then `200`.

## Admin

There is intentionally **no public admin hostname**. Admin remains the SSH
tunnel to the operator TLS listener (client identity required; see README.md):

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:5197:127.0.0.1:5197 dexter
```
