# Waly Al Ahd Workforce & Biometric Management System

Standalone enterprise workforce management, biometric device management, exclusive multi-source acquisition, deterministic time-attendance engine, and Hospital HR/Payroll integration platform built for **Waly Al Ahd Hospital** (and extensible to multi-organization, multi-branch deployments).

---

## Core Architectural Highlights

- **100% Standalone Modular Monolith**: Completely independent of the Laravel Hospital Management System (HMS); communicates exclusively via versioned REST APIs and HMAC-SHA256 signed webhooks (`v1`).
- **Exclusive Attendance Acquisition Source Manager**: Enforces at database, advisory-lock, and runtime levels that **at most one** attendance acquisition source (`DISABLED`, `ZKBIO_TIME`, `ADMS_PUSH`, or `MANUAL_FILE_IMPORT`) is active at a time, while background processing of already-persisted events (`proc.*`) continues safely across transitions.
- **Canonical 10-Stage Deterministic Attendance Engine**: One pure deterministic engine (`src/modules/attendance-engine/engine.ts`) powers live ADMS/ZKBio processing, manual file imports, historical recalculations, recalculation previews, manual correction impact analysis, and the zero-write **Rule Simulator Sandbox** (with side-by-side Policy A vs Policy B comparison).
- **Four Independent State Dimensions**: Every attendance record tracks `Completeness` (`NOT_RECEIVED` · `PARTIAL` · `RECEIVED` · `VERIFIED_COMPLETE`), `CalculationStatus`, `ApprovalState`, and `LockState`. Employees are **never** finalized as `ABSENT` without `VERIFIED_COMPLETE` data coverage.
- **System Resources & Cost Control Center**: Zero per-heartbeat database writes, zero continuous frontend polling, `pg-boss` `LISTEN/NOTIFY` instant job wake-up, cached executive dashboard snapshots, and 4 switchable Performance Profiles (`Resource Saver` active by default).
- **Enterprise Security**: Better Auth (`1.7.29`) with DB sessions, Argon2id password hashing, admin-controlled accounts (`disableSignUp: true`), TOTP 2FA, 12 system roles + custom roles, Organization/Branch/Department scoped RBAC, PostgreSQL trigger-enforced raw-event immutability, and SHA-256 hash-chained append-only audit logs.
- **Bilingual RTL/LTR Experience**: Arabic (`ar`, RTL default) and English (`en`, LTR) support with `Africa/Cairo` IANA timezone DST accuracy.

---

## Technology Stack

- **Web & API**: Next.js 16 (App Router), React 19, TypeScript 5.9 (`strict: true`), Tailwind CSS 4
- **Database & ORM**: PostgreSQL 18 (`btree_gist`, `pgcrypto`), Prisma ORM 7.10 (`@prisma/adapter-pg`)
- **Durable Queue & Workers**: `pg-boss` 12.40 (PostgreSQL transactional `fromPrisma(tx)` enqueue + `LISTEN/NOTIFY`)
- **Local ZKBio Buffer Agent**: Node.js + `better-sqlite3` (`agents/zkbio-local-agent`)
- **Validation & API Spec**: Zod 4 + OpenAPI 3.1 (`@asteasolutions/zod-to-openapi`)
- **Exports**: ExcelJS (`.xlsx`), PapaParse (`.csv` / `.dat`), on-demand headless Chromium (`playwright-core` for `.pdf`)

---

## Quick Start (Local Development)

```bash
# 1. Start local PostgreSQL 18 cluster (creates waly_workforce & waly_workforce_test on 127.0.0.1:5433)
npm run db:start

# 2. Apply Prisma migrations & database triggers/constraints
npm run db:migrate

# 3. Seed system permissions, 12 roles, 16 arrangement templates, safe defaults & dev fixtures
npm run db:seed

# 4. Run Next.js web application (Terminal 1)
npm run dev

# 5. Run background worker (Terminal 2)
npm run worker

# Optional: Run standalone lightweight ADMS Push Gateway on port 8081 (Terminal 3)
npm run adms
```

**Development Seed Login (`NODE_ENV !== "production"` only):**
- **Email**: `admin@walyalahd.local`
- **Password**: `WalyAdmin#2026!`
- **Safe Runtime Defaults on Fresh Boot**:
  - `ACTIVE_ATTENDANCE_SOURCE = DISABLED`
  - `PERFORMANCE_PROFILE = RESOURCE_SAVER`
  - `LIVE_UPDATES (SSE) = DISABLED`
  - `productionProcessingEnabled = false` (activated via `/setup` 17-step wizard)

---

## Verification & Benchmark Commands

```bash
npm run typecheck          # Strict TypeScript verification
npm run test:unit          # Unit & 30+ hospital attendance scenario tests + §32 benchmark
npm run test:integration   # End-to-end PostgreSQL integration suites (P0–P9)
npm run perf:idle          # 10s steady-state idle resource baseline measurement
npm run perf:suite         # Full §19 multi-device ADMS + 100k-punch engine benchmark suite
npm run openapi            # Regenerates docs/openapi.json (OpenAPI 3.1)
npm run build              # Production Next.js build
```

---

## Documentation Index

- [Architecture & Runtime Model](docs/architecture.md)
- [Database ERD & Invariants](docs/database-erd.md)
- [Hospital HR & Payroll Integration Contract v1](docs/integration/hms-contract-v1.md)
- [Integration & Hardware Compatibility Matrix](docs/integration-compatibility-matrix.md)
- [Administrator Operations Guide](docs/administrator-guide.md)
- [Deployment Guide (VPS, On-Prem, Hybrid, Docker)](docs/deployment-guide.md)
- [Measured Performance & Resource Benchmarks](docs/performance-results.md)
- [Requirements Traceability Matrix](docs/requirements-traceability-matrix.md)
- [OpenAPI 3.1 Specification](docs/openapi.json) (interactive viewer at `/api/docs`)
