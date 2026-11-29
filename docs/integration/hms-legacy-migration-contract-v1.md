# Laravel HMS → Standalone Workforce Legacy Migration Export Contract — v1.0

> **Purpose**: Controlled, finite historical transfer of workforce master data, schedules, biometric punches, and historical attendance records from the legacy Laravel Hospital Management System into the standalone **Waly Al Ahd Workforce & Biometric Management System**.  
> **Strict Isolation**: No direct database connection to Laravel MySQL/PostgreSQL; no continuous background polling; no weakening of the standalone `SourceGuard`.

---

## 1. Forbidden Data Rules

The Laravel exporter (`php artisan attendance:export-legacy-package`) **MUST EXCLUDE**:
- Clinical appointments, patient visits, medical records (`patient_*`, `appointments`, `encounters`)
- Monetary salary amounts, deductions, bank accounts (`salary`, `basic_salary`, `net_salary`, `iban`)
- National IDs or personal civil registry numbers (`national_id`, `ssn`)
- Biometric fingerprint/face templates (`fingerprint_template`, `face_template`)

Any forbidden keys present in an export file are automatically stripped and logged during Stage 3/6/12/13 ingestion.

---

## 2. Package Structure & Checksum Manifest

Exported JSON bundle (`hms-legacy-export-YYYYMMDD.json`) or read-only endpoint `GET /api/attendance-bridge/v1/legacy-export`:

```json
{
  "package_version": "1.0",
  "organization_code": "WALY-HOSP",
  "exported_at": "2026-11-29T12:00:00Z",
  "period_from": "2025-01-01",
  "period_to": "2026-11-28",
  "is_complete_history": true,
  "checksum_sha256": "<optional-inner-payload-sha256>",
  "tables": {
    "departments": [],
    "hr_job_titles": [],
    "hr_roster_groups": [],
    "hr_shift_templates": [],
    "devices": [],
    "staff": [],
    "staff_schedules": [],
    "staff_schedule_parallel_shifts": [],
    "staff_duty_assignments": [],
    "leaves": [],
    "attendance_settings": {},
    "finalized_payroll_periods": [],
    "attendance_device_punches": [],
    "attendance_records": [],
    "attendance_logs": []
  }
}
```

---

## 3. Source Table Field Schemas

### 3.1 `staff` (`Staff`)
```json
{
  "id": "1042",
  "employee_code": "EMP-1042",
  "full_name": "Nurse Sara Mahmoud",
  "full_name_ar": "سارة محمود",
  "department_id": "10",
  "hr_job_title_id": "5",
  "status": "active",
  "employment_status": "ACTIVE",
  "hire_date": "2023-03-15",
  "expected_hours_per_month": 176,
  "shift_system": "ROSTER",
  "schedule_type": "SHIFT_BASED",
  "work_schedule_mode": "SCHEDULED_ROSTER",
  "roster_group_id": "3",
  "schedule_effective_from": "2025-01-01",
  "biometric_pin": "1042",
  "biometric_device_id": "DEV-ER-1"
}
```
- `work_schedule_mode` / `schedule_type` maps to `SCHEDULED_ROSTER`, `FLEXIBLE`, or `OPEN` via effective-dated `EmployeeWorkArrangement`.
- If `biometric_pin` is supplied **without** a verified `biometric_device_id` (or collides across devices), it is recorded as a **`CANDIDATE_PIN`** requiring explicit administrator verification — identical PINs across distinct devices are **never** assumed to represent the same employee.

### 3.2 Scheduling Tables
- `hr_shift_templates`: `id`, `code`, `name`, `name_ar`, `color`, `start_time` (`HH:mm`), `end_time` (`HH:mm`), `crosses_midnight`, `duration_minutes`, `grace_in_minutes`, `grace_out_minutes`
- `hr_roster_groups`: `id`, `code`, `name`, `name_ar`, `department_id`, `color`
- `staff_schedules`: `id`, `staff_id`, `date` (`YYYY-MM-DD`), `shift_template_id`, `cell_type` (`SHIFT | OFF | LEAVE | FLEXIBLE`), `custom_start`, `custom_end`, `required_minutes`, `status` (`PUBLISHED | DRAFT`), `notes`
- `staff_schedule_parallel_shifts`: `id`, `staff_schedule_id`, `staff_id`, `date`, `shift_template_id`, `start_time`, `end_time`, `required_minutes`, `notes`
- `staff_duty_assignments`: `id`, `staff_id`, `date`, `shift_template_id`, `kind` (`ON_CALL | EMERGENCY | REGULAR`), `start_time`, `end_time`, `required_minutes`, `notes`

### 3.3 Dual-Layer Historical Attendance Tables
1. **Layer A — `attendance_device_punches` (Physical Raw Biometric Events)**:
   - `id`, `staff_id` (optional), `biometric_pin`, `device_id`, `device_serial`, `punch_time` (`YYYY-MM-DD HH:mm:ss`), `timezone` (`Africa/Cairo`), `raw_status`, `verify_method`, `work_code`, `is_deleted`
   - Stored in `raw_punch_events` with `sourceKind = 'LEGACY_MIGRATION'` and `processingStatus = 'PROCESSED'` (never sent into live calculation automatically).
2. **Layer B — `attendance_records` & `attendance_logs` (Historical Calculated Results)**:
   - `id`, `staff_id`, `employee_code`, `date` (`YYYY-MM-DD`), `device_id`, `check_in`, `check_out`, `scheduled_start`, `scheduled_end`, `status`, `required_minutes`, `worked_minutes`, `overtime_minutes`, `late_minutes`, `early_departure_minutes`, `is_manual_correction`, `correction_reason`, `payroll_finalized`, `approval_evidence`, `deleted_at`, `audit_meta`
   - Stored in immutable `legacy_attendance_snapshots`. Overlapping rows for the same `(staff_id, date)` across `attendance_records` and `attendance_logs` are reconciled without double-counting hours.
