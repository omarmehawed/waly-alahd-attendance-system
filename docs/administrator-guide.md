# Administrator Operations Guide

## 1. Initial Onboarding via the 17-Step Setup Wizard (`/setup`)

New installations boot in safe standby mode (`ACTIVE_ATTENDANCE_SOURCE = DISABLED`, `productionProcessingEnabled = false`, `PERFORMANCE_PROFILE = RESOURCE_SAVER`).

1. Sign in as a Super Administrator and open **Administration → Setup Wizard (`/setup`)**.
2. Complete Steps 1–6: verify Organization profile, `Africa/Cairo` timezone, Branches, Departments, and either connect the Hospital HR API (`/integrations/hospital-hr`) or import/create standalone employees.
3. Complete Steps 7–11: choose the single active acquisition source in `/sources`, register biometric devices (for `ADMS_PUSH` or `ZKBIO_TIME`), assign each device's operational mode (e.g., `CHECK_IN_ONLY` for Gate 1, `CHECK_OUT_ONLY` for Gate 2), and map employee PINs in `/biometric/employee-mapping`.
4. Complete Steps 12–15: activate at least one Attendance Policy version (`/workforce/policies`), configure shift templates/rosters (`/workforce/shifts`, `/workforce/roster`), and verify expected results in the **Rule Simulator Sandbox (`/processing/simulator`)**.
5. Complete Steps 16–17: review the automated pre-flight check (`0` blockers required) and click **Activate Production Processing**.

---

## 2. Managing Exclusive Attendance Sources (`/sources`)

Only **one** acquisition source is active system-wide at any moment:
- **`ADMS_PUSH`**: ZKTeco terminals push `/iclock/cdata` directly to the ADMS Gateway. If you switch away from `ADMS_PUSH`, the gateway immediately returns `HTTP 503` (never `OK`) so terminals retain unpersisted logs in internal flash memory.
- **`ZKBIO_TIME`**: The hospital LAN agent (`agents/zkbio-local-agent`) reads incremental transactions from ZKBio Time, buffers them in SQLite during WAN outages, and uploads HMAC-signed batches to `/api/v1/ingest/zkbio`.
- **`MANUAL_FILE_IMPORT`**: Controlled 14-step upload, auto-detection, mapping, preview, declared coverage window, confirmation, and reversible batch commit for `.dat`, `.log`, `.txt`, `.csv`, `.xlsx`, and BioTime exports.

When switching sources in `/sources`, the system acquires an exclusive PostgreSQL advisory lock, drains/cancels only stale `acq.*` jobs, preserves all `proc.*` processing jobs and historical raw events, increments `sourceConfigVersion`, and records a `SourceActivationHistory` cutover report.

---

## 3. Data Coverage & Absence Safety (`/sources/coverage`)

- **Connectivity != Completeness**: An `ONLINE` ADMS heartbeat never marks a day's data coverage `VERIFIED_COMPLETE`.
- Employees without punches are classified `PENDING_DATA` (`PROVISIONAL`) until both the shift absence evaluation delay has elapsed **and** coverage for the window is `VERIFIED_COMPLETE` (confirmed via `/sources/coverage`, complete sync evidence, or an audited exceptional override).

---

## 4. Period Closing & Payroll Summary Export (`/processing/periods`)

1. Resolve open exceptions in `/processing/exceptions` and pending multi-level approvals in `/processing/approvals`.
2. Verify 100% coverage readiness in `/processing/payroll-readiness`.
3. Transition the period in `/processing/periods`: `OPEN → REVIEW → APPROVED → LOCKED`.
4. Export the batched attendance summary in `/integrations/hospital-payroll`. Reopening a locked period requires `periods:reopen` permission, logs an immutable `AttendancePeriodLock` entry, increments `period.version`, and marks subsequent exports with a new idempotency key (`periodId:periodVersion`).

---

## 5. System Resources, Cost Control & Backups (`/admin/resources`, `/admin/backups`)

- **Performance Profiles (`/admin/performance-profiles`)**: Preview exact setting diffs and Apply Modes (`IMMEDIATE`, `RESTART_REQUIRED`, `INFRASTRUCTURE`) before switching between `Resource Saver`, `Balanced`, `High Performance`, and `Custom`. Calculation accuracy is 100% identical across all profiles.
- **Database Backups (`/admin/backups`)**: Trigger full/schema/data `pg_dump` backups encrypted at rest with AES-256-GCM (`CREDENTIAL_ENCRYPTION_KEY`) and verify SHA-256 checksums prior to any restore.
