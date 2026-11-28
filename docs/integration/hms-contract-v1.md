# Hospital Management System (HMS) Integration Contract — v1

> **Status**: Independent Versioned API & Signed Webhook Contract (`v1`)
> **Architecture Boundary**: The Waly Al Ahd Workforce & Biometric System never connects to the Laravel HMS database and never polls HMS continuously. All communication uses HTTPS JSON payloads signed with HMAC-SHA256.

---

## 1. Authority Boundaries

| Domain | Authoritative System |
|---|---|
| Employee master identity (`hospital_staff_id`, `employee_code`), employment status, departments, job titles, financial salary calculation | **Laravel Hospital Management System (HMS)** |
| Biometric devices, PIN mappings, attendance policies, rules, shifts/rosters, calendars, holidays, **attendance-affecting employee leaves**, work sessions, exceptions, approvals, and approved payroll attendance summaries | **Waly Al Ahd Workforce & Biometric System** |

Forbidden fields (never sent in either direction): patient data, medical records, national IDs, monetary salary amounts, or biometric templates.

---

## 2. Request Signing & Replay Protection

Every server-to-server webhook or batch request carries:

- `X-Timestamp`: Unix epoch seconds (accepted skew: ±300 seconds)
- `X-Signature`: `hex(HMAC_SHA256(SHARED_SECRET, "${timestamp}.${rawJsonBody}"))`
- `Idempotency-Key` (or `event_id`): Globally unique string per logical event/export

---

## 3. Inbound HMS → Workforce Signed Webhook

- **Endpoint**: `POST /api/v1/webhooks/hospital-hr`
- **Supported `event_type` values**:
  `employee.created`, `employee.updated`, `employee.deactivated`, `employee.reactivated`, `employee.transferred`, `department.created`, `department.updated`, `branch.created`, `branch.updated`, `job_title.created`, `job_title.updated`

### Employee Event Payload (`data`)

```json
{
  "event_id": "evt_01J9XYZ...",
  "event_type": "employee.updated",
  "event_version": 14,
  "occurred_at": "2026-11-28T10:15:00Z",
  "organization_code": "WALY-HOSP",
  "data": {
    "hospital_staff_id": "HMS-4021",
    "employee_code": "EMP-4021",
    "full_name": "Dr. Mohamed Ali",
    "full_name_ar": "د. محمد علي",
    "department_id": "DEP-ER",
    "branch_id": "BR-MAIN",
    "hr_job_title_id": "JT-CONS",
    "staff_type": "MEDICAL",
    "employment_status": "ACTIVE",
    "status": "active",
    "hire_date": "2023-05-01",
    "manager_id": "HMS-1002",
    "updated_at": "2026-11-28T10:15:00Z",
    "event_version": 14
  }
}
```

- **Required fields**: `hospital_staff_id`, `employee_code`, `full_name`, `status`, `updated_at`, `event_version`. All other fields are optional and mapped explicitly via `hr_field_mappings`.
- **Ordering**: Events with `event_version <= employee.hrEventVersion` are safely acknowledged as `IGNORED_STALE` without overwriting newer state.

---

## 4. Outbound Workforce → HMS Approved Payroll Summary Batch

- **Target**: `POST ${HOSPITAL_PAYROLL_API_URL}`
- **Idempotency**: One batch per `(periodId, periodVersion)` with `Idempotency-Key: payroll:<periodId>:v<periodVersion>`.

```json
{
  "export_batch_id": "01937...",
  "idempotency_key": "01936...:v1",
  "contract_version": "v1",
  "attendance_period": "2026-11",
  "period_version": 1,
  "checksum": "sha256...",
  "summaries": [
    {
      "hospital_staff_id": "HMS-4021",
      "employee_code": "EMP-4021",
      "attendance_period": "2026-11",
      "period_from": "2026-11-01",
      "period_to": "2026-11-30",
      "required_work_seconds": 633600,
      "actual_work_seconds": 640800,
      "approved_work_seconds": 640800,
      "scheduled_duty_seconds": 633600,
      "attendance_days": 22,
      "absence_days": 0,
      "paid_leave_days": 0,
      "unpaid_leave_days": 0,
      "late_arrival_seconds": 600,
      "number_of_late_shifts": 1,
      "early_departure_seconds": 0,
      "missing_seconds": 0,
      "approved_overtime_seconds": 7200,
      "attendance_approval_status": "APPROVED",
      "period_version": 1
    }
  ]
}
```
