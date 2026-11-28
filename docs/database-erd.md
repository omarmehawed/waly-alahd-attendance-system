# Database Entity-Relationship Diagram & Invariants

## 1. Core Domain ERD

```mermaid
erDiagram
  Organization ||--o{ Branch : has
  Organization ||--o{ Department : has
  Organization ||--o{ Employee : employs
  Organization ||--o{ Device : owns
  Organization ||--o{ AttendancePolicy : defines
  Organization ||--o{ AttendancePeriod : tracks

  Branch ||--o{ Department : houses
  Branch ||--o{ Device : hosts

  Employee ||--o{ EmployeeDeviceMapping : "mapped via GiST non-overlap"
  Employee ||--o{ EmployeeStatusHistory : logs
  Employee ||--o{ EmployeeOrgAssignment : assigned
  Employee ||--o{ RosterAssignment : scheduled
  Employee ||--o{ EmployeeLeave : takes
  Employee ||--o{ AttendanceResult : produces

  Device ||--o{ DeviceConfigurationVersion : versions
  Device ||--o{ DeviceCapability : declares
  Device ||--o{ DeviceCommand : executes
  Device ||--o{ DeviceHealthLog : transitions

  IntegrationSource ||--o{ SourceConfigurationVersion : versions
  IntegrationSource ||--o{ RawPunchEvent : ingests

  RawPunchEvent ||--o{ InterpretedPunch : interpreted_as
  AttendancePolicy ||--o{ AttendancePolicyVersion : versions
  AttendancePolicy ||--o{ PolicyAssignment : scoped_to

  RuleDefinition ||--o{ RuleVersion : versions
  RuleDefinition ||--o{ RuleAssignment : scoped_to

  CalculationRun ||--o{ AttendanceResult : computes
  CalculationRun ||--o{ CalculationSnapshot : snapshots
  AttendanceResult ||--o{ WorkSession : contains
  AttendanceResult ||--o{ AttendanceResultProvenance : traces

  ApprovalRequest ||--o{ ApprovalStep : levels
  AttendancePeriod ||--o{ PayrollExportBatch : exports
  PayrollExportBatch ||--o{ PayrollExportItem : summarizes
```

---

## 2. Database-Enforced Invariants (`prisma/migrations/*_db_invariants`)

| Invariant | PostgreSQL Mechanism | Purpose |
| :--- | :--- | :--- |
| Singleton Source & Setup State | `CHECK ("id" = 1)` on `active_source_configuration` & `setup_state` | Prevents split-brain active source configuration rows |
| Non-Overlapping Biometric PIN Mappings | `EXCLUDE USING gist ("scopeKey" WITH =, "pin" WITH =, tstzrange("validFrom", COALESCE("validTo", 'infinity'), '[)') WITH &&)` | Guarantees a `(device/group/namespace, PIN)` never maps to two employees simultaneously |
| Authoritative Delivery Idempotency | Partial unique indexes `raw_punch_events_source_ext_uidx` & `raw_punch_events_import_row_uidx` | Deduplicates network retries without discarding distinct physical punches that share a timestamp |
| Exclusive Active Source Guard | `BEFORE INSERT` trigger `trg_enforce_source_mode_on_raw_events` | Rejects acquisition inserts when mode is `DISABLED`, switching, mismatched, or stale `sourceConfigVersion` |
| Raw Biometric Event Immutability | `BEFORE UPDATE OR DELETE` trigger `trg_raw_punch_events_immutable` | Prohibits altering any ingested biometric payload column or deleting rows outside authorized retention |
| Cryptographic Append-Only Audit Trail | `BEFORE UPDATE OR DELETE` trigger `trg_audit_logs_append_only` + SHA-256 `prevHash -> hash` chain | Tamper-evident compliance audit log |

---

## 3. Domain Table Summary (68 Tables)

- **Identity & Scoped RBAC**: `users`, `sessions`, `accounts`, `verifications`, `two_factors`, `rate_limits`, `roles`, `permissions`, `role_permissions`, `user_role_assignments`, `api_credentials`
- **Organization & Employees**: `organizations`, `branches`, `departments`, `teams`, `job_titles`, `employment_categories`, `employee_groups`, `employee_group_members`, `employees`, `employee_external_identities`, `employee_status_history`, `employee_org_assignments`, `employee_device_mappings`, `employee_access_assignments`
- **Sources, Sync, Imports & Coverage**: `integration_sources`, `active_source_configuration`, `source_configuration_versions`, `source_activation_history`, `source_credentials`, `local_agents`, `sync_runs`, `sync_checkpoints`, `sync_errors`, `import_templates`, `import_batches`, `import_batch_rows`, `data_coverage_segments`, `coverage_confirmations`, `coverage_overrides`, `reconciliation_runs`, `failed_events`, `webhook_inbox`, `integration_outbox`, `hr_field_mappings`
- **Biometric Devices & Rule Engine**: `devices`, `device_groups`, `device_group_members`, `device_configuration_versions`, `device_capabilities`, `device_users`, `device_health_logs`, `device_commands`, `device_command_events`, `rule_definitions`, `rule_versions`, `rule_assignments`, `rule_templates`, `rule_execution_logs`
- **Workforce Policies, Shifts & Leaves**: `attendance_policies`, `attendance_policy_versions`, `policy_assignments`, `temporary_policy_overrides`, `break_policies`, `overtime_policies`, `shift_templates`, `shift_template_versions`, `roster_assignments`, `schedule_patterns`, `work_calendars`, `calendar_days`, `holidays`, `leave_types`, `employee_leaves`
- **Attendance Engine, Workflows & Payroll**: `raw_punch_events`, `event_duplicate_links`, `interpreted_punches`, `punch_processing_logs`, `work_sessions`, `calculation_runs`, `attendance_results`, `attendance_result_provenance`, `calculation_snapshots`, `attendance_periods`, `attendance_period_locks`, `attendance_exceptions`, `exception_events`, `attendance_adjustments`, `approval_workflows`, `approval_requests`, `approval_steps`, `payroll_export_batches`, `payroll_export_items`
- **Reports, Resources & Administration**: `audit_logs`, `notifications`, `notification_preferences`, `scheduled_jobs`, `background_job_runs`, `system_settings`, `setting_change_history`, `performance_profiles`, `resource_metric_rollups`, `dashboard_snapshots`, `report_templates`, `saved_report_filters`, `report_executions`, `backup_history`, `data_retention_policies`, `setup_state`
