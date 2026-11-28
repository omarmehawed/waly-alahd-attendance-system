# Deployment Guide

## 1. Environment Variables (`.env`)

Copy `.env.example` to `.env` and configure production secrets before starting any process:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `NODE_ENV` | Yes | Set to `production` (disables synthetic seed fixtures) |
| `DATABASE_URL` | Yes | PostgreSQL 16+ / 18 connection string (`postgresql://...`) |
| `BETTER_AUTH_SECRET` | Yes | Minimum 32-character cryptographic random secret |
| `BETTER_AUTH_URL` | Yes | Canonical public HTTPS URL (e.g. `https://attendance.walyalahd.org`) |
| `CREDENTIAL_ENCRYPTION_KEY` | Yes | 64-hex-character (32-byte) master key for AES-256-GCM secret & backup encryption |
| `DB_POOL_MAX_WEB` | Optional | PostgreSQL pool max for Web process (default `4` in Resource Saver) |
| `DB_POOL_MAX_WORKER` | Optional | PostgreSQL pool max for Worker process (default `3` in Resource Saver) |
| `DB_POOL_MAX_ADMS` | Optional | PostgreSQL pool max for ADMS Gateway (default `2`) |
| `ADMS_PORT` | Optional | Standalone ADMS Push Gateway HTTP port (default `8081`) |
| `CHROMIUM_EXECUTABLE_PATH` | Optional | Path to system Chromium for on-demand PDF report exports (e.g. `/usr/bin/chromium`) |

---

## 2. Topology A: Single VPS / On-Premise Hospital Linux Server (systemd)

1. Install **Node.js 22 LTS**, **PostgreSQL 18** (with `postgresql-contrib` for `btree_gist` and `pgcrypto`), and optional `chromium` for PDF exports.
2. Provision database and extensions:
   ```sql
   CREATE USER waly WITH PASSWORD '<strong-password>';
   CREATE DATABASE waly_workforce OWNER waly;
   \c waly_workforce
   CREATE EXTENSION IF NOT EXISTS btree_gist;
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   ```
3. Build and migrate:
   ```bash
   npm ci
   npm run db:generate
   npm run db:migrate
   NODE_ENV=production npm run db:seed
   npm run build
   ```
4. Run separate `systemd` units for:
   - `waly-web.service`: `npm run start` (port `3000` behind Nginx/Caddy TLS reverse proxy)
   - `waly-worker.service`: `npm run worker:prod`
   - `waly-adms.service` *(only if using direct ADMS Push)*: `npm run adms` (port `8081`)

---

## 3. Topology B: Cloud PaaS (Railway / Render / VPS) + Hybrid Hospital LAN Agent

Ideal when the Web/Worker/PostgreSQL stack runs in the cloud while ZKTeco biometric devices remain isolated on Waly Al Ahd Hospital's private LAN:

1. Deploy `web` and `worker` services connected to managed PostgreSQL. Keep `RESOURCE_SAVER` profile active to minimize cloud compute and DB connection usage.
2. On a lightweight Windows/Linux PC inside the hospital LAN with access to ZKBio Time:
   - Configure `AGENT_API_URL=https://attendance.walyalahd.org/api/v1/ingest/zkbio`, `AGENT_KEY`, `AGENT_HMAC_SECRET`, and `ZKBIO_BASE_URL`.
   - Start `npm run agent` (`agents/zkbio-local-agent/src/main.ts`). During internet outages, transactions buffer safely in local SQLite (`agent-buffer.sqlite`) and upload automatically once connectivity resumes.

---

## 4. Topology C: Docker Compose (`docker-compose.yml`)

> **Verification Disclosure (`UNTESTED`)**: `docker/Dockerfile.web`, `docker/Dockerfile.worker`, `docker/Dockerfile.adms`, and `docker-compose.yml` are provided and syntax-checked, but are marked **`UNTESTED`** in this build environment because the Docker CLI/daemon is not installed on the build host. Test on a Docker-enabled staging host prior to production container rollout:

```bash
docker compose up -d --build
```
