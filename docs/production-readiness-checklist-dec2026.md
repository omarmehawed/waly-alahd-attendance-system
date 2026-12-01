# December 1, 2026 Launch Readiness Checklist
## Waly Al Ahd Workforce & Attendance Management System

---

## Priority Matrix Verification Status (§23)

### Priority 1 — Core December 1, 2026 Operational Launch (`READY`)
- [x] **Hospital Devices Pre-Configured**: `IN-01` (*Attendance Entrance* — `CHECK_IN_ONLY`) and `OUT-01` (*Attendance Exit* — `CHECK_OUT_ONLY`) seeded with historical config versioning and extensible support for additional devices.
- [x] **Device-Scoped Historical PIN Mappings**: Employees can share one PIN or hold distinct PINs on `IN-01` vs `OUT-01` with effective-dated intervals and automatic quarantined-punch recovery.
- [x] **Simplified Multi-Device File Import (`/sources`)**: Single-session upload for `IN-01` + `OUT-01` (`DAT`, `LOG`, `TXT`, `CSV`, `XLSX`), boundary-punch preservation across midnight/period edges, partial-coverage protection when a counterpart file is missing, and locked-period protection.
- [x] **4 Simplified Employee Working Modes**: `FIXED_HOURS`, `SCHEDULED_ROSTER`, `FLEXIBLE`, and `OPEN` with effective-dated history.
- [x] **Monthly Roster Board (`Save and Apply` vs `Save Draft`)**: Default Monthly view + Weekly view, Split-Screen scheduled vs non-roster workforce, unpublished-draft warning banner, and immediate event-driven recalculation on `Save and Apply`.
- [x] **Cross-Midnight & Rolling Workday Engine (Tests A–H)**: Continuous sessions never split at midnight; 12h night shifts, 24h duties, >24h extended duties, multi-session days, cross-month/year boundaries, and late shift assignments (`AWAITING_SHIFT`) verified.
- [x] **Employee-Centered Attendance UI & Reports (`/attendance/daily`, `/reports`)**: Explicit cross-midnight check-in/out dates, inline audited corrections, calendar-day allocation report, coverage gate, and monthly period lock.

### Priority 2 — Optional Automatic Synchronization (`READY — SOFTWARE VERIFIED / HARDWARE UNVERIFIED ON SITE`)
- [x] **Complementary Acquisition Architecture**: `ZKBIO_TIME` Automatic Sync and `MANUAL_FILE_IMPORT` coexist without mode switching; Direct Cloud ADMS (`/iclock/*`) retired (`HTTP 410 Gone`) while preserving historical `ADMS_PUSH` rows.
- [x] **Cross-Method Deduplication & Provenance**: Identical transactions arriving via both USB Import and ZKBio Sync reconcile deterministically (`CROSS_SOURCE` `CONFIRMED_DUPLICATE`) with zero double-counted hours and dual provenance.
- [x] **Installable Windows Service Local Sync Agent (`agents/zkbio-local-agent`)**: WAL SQLite queue with separated `upstream_retrieved_cursor` vs `cloud_acknowledged_cursor`, AES-256-GCM encrypted credentials, exponential backoff, zero empty batch uploads, localhost Admin Web UI (`http://127.0.0.1:4790`), and PowerShell Windows Service installer.
- [ ] **On-Site Physical Hardware Sign-Off (`HARDWARE_UNVERIFIED`)**: Execute Steps 9–14 of [zkbio-windows-agent-installation-guide.md](./guides/zkbio-windows-agent-installation-guide.md) on the hospital LAN with the physical ZKTeco terminals and local ZKBio Time PC.

### Priority 3 — Historical Legacy Data Migration (`READY`)
- [x] **17-Stage Resumable Dual-Layer Migration (`/admin/migration`)**: Preserves Layer A raw punches (`LEGACY_MIGRATION`) and Layer B immutable `LegacyAttendanceSnapshot` records prior to December 1, 2026 without triggering unintended recalculation, and surfaces archived snapshots in Employee Statements and Historical Reports.
- [ ] **Hospital Legacy Export File Execution**: Import final pre-Dec-1 export JSON/CSV package from the legacy system when cutover window closes on November 30, 2026.

### Priority 4 — External Hospital HR Integration (`READY — AWAITING PRODUCTION CREDENTIALS`)
- [x] **Signed REST & Webhook Sync (`/integrations/hospital-hr`)**: Supports HMAC-SHA256 signed staff webhooks, encrypted REST pull, HR-owned field protection, and standalone fallback.
- [ ] **Production HMS Endpoint & Secret Provisioning**: Configure production Laravel HMS base URL and shared webhook secret in `/integrations/hospital-hr`.

---

## Production Database Migration & Seed Procedure

Before applying migrations on your production `.env` PostgreSQL database, run the automated encrypted backup & verification script first:

```bash
npm run db:backup-verify
npx prisma migrate deploy
npx prisma generate
npm run db:seed
```
