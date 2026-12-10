# Monitoring (Prometheus + Grafana + blackbox)

Host-only stack on Dexter at `/opt/monitoring` (compose project `monitoring`, containers
`nervix-prometheus`, `nervix-grafana`, `nervix-blackbox`). The files here mirror the live
ones so the configuration survives losing the host.

## What is watched

- `https://openplayers.live/healthz` — blackbox `http_2xx` probe (critical alert after 2 minutes)
- `https://openplayers.live` — TLS probe; `probe_ssl_earliest_cert_expiry` drives a 14-day warning
- `https://danslab.vercel.app/OpenPoker-roadmap` — the daily roadmap page
- Nervix API and site, plus Prometheus itself

Alerts are evaluated by Prometheus and shown in Grafana; there is no Alertmanager on this
host, so nothing is paged. Hermes covers delivery gaps separately (backup freshness, deploy
drift, disk guard).

## Files

| File | Purpose |
|---|---|
| `prometheus.yml` | scrape jobs + `rule_files` mount |
| `rules.yml` | alert rules (group `dangro`) |
| `dangro-dashboard.json` | provisioned Grafana dashboard `OpenPlayers — production` (`dangro-prod`) |

## Apply

```bash
ssh dexter
sudo cp prometheus.yml rules.yml /opt/monitoring/
sudo chmod 644 /opt/monitoring/rules.yml /opt/monitoring/prometheus.yml
sudo cp dangro-dashboard.json /opt/monitoring/grafana/provisioning/dashboards/json/dangro.json
sudo chown root:root /opt/monitoring/rules.yml /opt/monitoring/prometheus.yml
cd /opt/monitoring && sudo docker compose up -d --force-recreate prometheus grafana
```

All of this runs **on Dexter**, not on the Mac — `/opt/monitoring` does not exist locally.
To run it in one line from the Mac instead of opening a shell:

```bash
ssh dexter 'cd /opt/monitoring && sudo docker compose up -d --force-recreate prometheus grafana'
```

**Recreate, do not just `up -d`.** Copying bind-mounted files does not change the Compose
service definition, so `up -d` would leave Prometheus running the previous scrape config and
alert rules. `--force-recreate` guarantees it reloads; equivalently, `docker compose restart
prometheus` after copying.

`rules.yml` **must be world-readable**: Prometheus runs as a non-root user and crash-loops
with `permission denied` on a `600` mount.

Verify:

```bash
curl -sS http://127.0.0.1:9090/api/v1/targets | grep -o '"health":"up"' | wc -l
curl -sS http://127.0.0.1:9090/api/v1/rules   | head -c 200
curl -sS -u "admin:$GRAFANA_ADMIN_PASSWORD" 'http://127.0.0.1:3003/api/search?query=OpenPlayers'
```

All monitoring ports are bound to `127.0.0.1` — Docker publishes bypass UFW, so never
publish these on `0.0.0.0`.
