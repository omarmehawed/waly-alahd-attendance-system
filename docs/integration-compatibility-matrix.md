# Integration & Biometric Hardware Compatibility Matrix

> Honest capability and verification disclosure per Master Prompt §09–§10 and Amendments §02 Q2 / §17.

## 1. Attendance Acquisition Sources

| Source Adapter | Protocol / Format | Supported Capabilities | Unsupported / Restricted | Automated Test Status | Live Hardware / External Status |
| :--- | :--- | :--- | :--- | :---: | :---: |
| **ZKTeco ADMS Push Gateway** (`/iclock/*`) | HTTP Push (`cdata`, `getrequest`, `devicecmd`, `ping`) | Real-time/buffered `ATTLOG` ingestion, `USER` metadata discovery, queued commands (`SYNC_TIME`, `REBOOT`, `FETCH_LOGS`, `SYNC_USER`), per-SN routing, HTTP 503 retired-source retention safety, zero per-heartbeat DB writes | Biometric fingerprint/face templates (`FP`/`FACE`/`BIODATA`) are **never** stored; direct TCP `4370` pull SDK intentionally excluded from cloud server | **TESTED** (`p5`, `perf:suite` 20 devices) | **`HARDWARE_UNVERIFIED`** (Requires physical ZKTeco ADMS terminal handshake on hospital LAN) |
| **ZKBio Time Local Agent** (`agents/zkbio-local-agent`) | REST API Pull -> SQLite Buffer -> Signed HTTPS Batch Push | Incremental cursor sync, offline SQLite durability, gzip/JSON batch upload, HMAC-SHA256 replay protection, checkpoint tracking | Direct ZKBio Time database writes prohibited (read-only acquisition) | **TESTED** (`p5` signed ingest & dedup) | **`HARDWARE_UNVERIFIED`** (Hospital ZKBio Time version/credentials pending connection) |
| **Manual Attendance File Import** (`/sources/manual-import`) | `.dat`, `.log`, `.txt`, `.csv`, `.xlsx`, ZKBio Time exports | Auto-delimiter/format detection, reusable column templates, SHA-256 file + row idempotency, dry-run preview, declared coverage window, safe batch reversal | Cannot mutate locked attendance periods without explicit period reopen | **TESTED** (`p5` end-to-end) | **PRODUCTION READY** |

---

## 2. Biometric Device Capability Matrix (`DeviceCapability`)

Every capability on a registered device is tracked explicitly as `SUPPORTED`, `UNSUPPORTED`, `UNKNOWN`, `REQUIRES_CONFIGURATION`, `REQUIRES_LOCAL_ACCESS`, or `UNAVAILABLE_IN_MODE`:

| Capability Code | `ADMS_PUSH` Mode | `ZKBIO_TIME` Mode | `MANUAL_FILE_IMPORT` Mode |
| :--- | :--- | :--- | :--- |
| `PUSH_TRANSACTIONS` | `SUPPORTED` (after handshake) | `UNAVAILABLE_IN_MODE` | `UNAVAILABLE_IN_MODE` |
| `READ_TRANSACTIONS` | `SUPPORTED` (via `DATA QUERY ATTLOG`) | `SUPPORTED` (via Local Agent) | `REQUIRES_LOCAL_ACCESS` (USB/File) |
| `READ_USERS` | `SUPPORTED` (`USER` metadata only) | `SUPPORTED` | `UNAVAILABLE_IN_MODE` |
| `SYNC_TIME` | `SUPPORTED` (queued ADMS command) | `UNAVAILABLE_IN_MODE` | `UNAVAILABLE_IN_MODE` |
| `REBOOT_DEVICE` | `SUPPORTED` (confirmation required) | `UNAVAILABLE_IN_MODE` | `UNAVAILABLE_IN_MODE` |
| `CLEAR_LOGS` | `REQUIRES_CONFIGURATION` (sensitive destructive permission `devices:command_destructive`) | `UNSUPPORTED` | `UNSUPPORTED` |
| `BIOMETRIC_TEMPLATES` | **`UNSUPPORTED` BY DESIGN** (Privacy & security policy: raw templates never stored) | **`UNSUPPORTED` BY DESIGN** | **`UNSUPPORTED` BY DESIGN** |

---

## 3. External Hospital Management System (Laravel HMS) Integration (`v1`)

| Integration Channel | Direction | Auth & Reliability | Automated Test Status | Live HMS Status |
| :--- | :--- | :--- | :---: | :---: |
| **HR Employee & Org Webhooks** (`POST /api/v1/webhooks/hospital-hr`) | HMS → Workforce | `X-Timestamp` + `X-Signature` (HMAC-SHA256, 300s replay window), `WebhookInbox` idempotency, monotonic `event_version` out-of-order protection, explicit `hr_field_mappings` | **TESTED** (`p7-hospital-hr-payroll.test.ts`) | **`BLOCKED`** (Awaiting hospital developer Laravel webhook sender credentials) |
| **HR On-Demand Bulk Sync / Reconciliation** (`/api/v1/integrations`) | Workforce ↔ HMS | Encrypted API credentials (`AES-256-GCM`), preserves historical attendance on employee termination/deactivation | **TESTED** (`p7-hospital-hr-payroll.test.ts`) | **`BLOCKED`** (Awaiting live HMS endpoint URL) |
| **Approved Payroll Attendance Summary Export** (`PayrollExportBatch`) | Workforce → HMS | Requires `APPROVED`/`LOCKED` period + verified coverage; idempotent `IntegrationOutbox` (`periodId:periodVersion`); exports attendance hours/days/exceptions **only** (zero salary/monetary logic) | **TESTED** (`p7-hospital-hr-payroll.test.ts`) | **`BLOCKED`** (Awaiting live HMS payroll receiver endpoint) |
