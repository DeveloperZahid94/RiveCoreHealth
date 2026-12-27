# 4. Database Functions & Backend API

## 4.1 The access rule

The API never builds SQL against tables. It calls stored functions through four entry points:

| Entry point | Functions | Sets |
|---|---|---|
| `Database.tenant(ctx, …)` | `app.*` | `app.tenant_id`, `app.user_id` from the verified staff token |
| `Database.portal(ctx, …)` | `portal.*` | `app.tenant_id`, `app.patient_account_id` from the verified patient token |
| `Database.platform(ctx, …)` | `plat.*` | `app.platform_admin_id` from the verified platform token |
| `Database.system(…)` | `sys.*` | Nothing |

Each entry point opens a transaction, sets its context with `set_config(name, value, true)` (transaction-local, so nothing leaks through the pool), runs the work, and commits or rolls back.

Function names are constants in code. A function name is never taken from a request.

## 4.2 Naming

`<schema>.<entity>_<verb>`: `app.patient_create`, `app.appointment_book`, `app.invoice_issue`, `portal.appointment_cancel`, `plat.tenant_status_set`, `sys.auth_begin`.

Internal helpers that the API cannot call start with an underscore (`inv._move`, `bill._invoice_recalculate`) and have no `EXECUTE` grant to `rivecore_app`.

## 4.3 Function checklist

Every `app` function follows this order.

```sql
CREATE OR REPLACE FUNCTION app.item_update(p_id uuid, p_version int, p_data jsonb)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp                    -- 1. no search_path hijacking
AS $$
#variable_conflict use_column
BEGIN
    PERFORM core.assert_tenant_writable();               -- 2. read-only and suspended clinics cannot write
    PERFORM core.assert_feature('inventory');            -- 3. module enabled
    PERFORM core.assert_permission('inventory.manage');  -- 4. permission
    PERFORM core.assert_branch(v_branch_id);             -- 5. branch scope, where the row has a branch
    UPDATE inv.items SET … WHERE id = p_id AND version = p_version;   -- 6. optimistic lock
    PERFORM core.audit('item.updated', 'item', p_id, …); -- 7. audit every write
    PERFORM core.emit('item.updated', …);                -- 8. outbox event, where others need to know
    RETURN v_new_version;
END $$;
```

Further rules:

- Files that create `app` or `portal` functions begin with `SET LOCAL ROLE rivecore_exec;` so the functions are owned by the RLS-bound role.
- Functions that read clinical data call `core.log_access(patient_id, purpose)`.
- Create functions for bookings, invoices, payments, dispensing and stock movements take `p_idempotency_key`.
- No dynamic SQL in `app` or `portal`. If `plat` needs it, identifiers go through `format('%I')`.
- **Never `RAISE` after a write that must be kept.** An exception rolls back the whole call. Return a status instead (for example, refresh-token reuse revokes the session family and returns no rows).
- Call permission helpers once into a variable, never once per row.
- Every new `app` or `portal` function gets a test in `db/tests/` proving that a second tenant cannot use it.

## 4.4 Helper functions (`core`)

| Helper | Purpose |
|---|---|
| `current_tenant()`, `current_user_id()` | Read the transaction context |
| `assert_tenant_writable()`, `assert_tenant_readable()` | Tenant status allows writing, or reading. See [10](10-workflows-and-operations.md) section 10.3 |
| `assert_patient_open(patient_id)` | Restricted-record check |
| `assert_feature(code)` | Module enabled for the tenant |
| `assert_permission(code)`, `has_permission(code)` | Staff permission |
| `assert_branch(branch_id)` | User may work in the branch |
| `assert_patient_link(patient_id)` | Portal account may act for the patient |
| `assert_limit(kind)` | Plan limit not exceeded |
| `next_number(kind)` | Gap-free sequence value |
| `audit(action, entity, id, changes)` | Audit row |
| `log_access(patient_id, purpose)` | Clinical read log |
| `emit(event, payload)` | Outbox row |

## 4.5 Errors

Functions raise custom SQLSTATEs. The `HINT` carries a machine code. The API maps them and never passes SQL text to the client.

| SQLSTATE | HTTP | Typical hints |
|---|---|---|
| `RC400` | 400 | `invalid_input` |
| `RC401` | 401 | `session_ended` |
| `RC403` | 403 | `permission_denied`, `feature_disabled`, `tenant_suspended`, `tenant_read_only`, `plan_limit`, `record_restricted` |
| `RC404` | 404 | `not_found` (also used for another branch's or tenant's rows, so their existence is not revealed) |
| `RC409` | 409 | `version_conflict`, `slot_taken`, `duplicate` |
| `RC422` | 422 | `insufficient_stock`, `batch_expired`, `rx_required`, `encounter_signed`, `invoice_issued`, `allergy_unacknowledged` |

API error body:

```json
{ "error": { "code": "slot_taken", "message": "That time was just booked. Pick another slot.", "requestId": "…" } }
```

Messages are written for the user and say how to recover. No stack traces, table names or patient details.

## 4.6 Function catalogue (v1)

| Module | Functions |
|---|---|
| Auth (`sys`), staff and platform | `auth_password_get`, `auth_password_of`, `auth_failed`, `auth_begin`, `auth_challenge_get`, `auth_challenge_passed`, `auth_totp_start`, `auth_totp_get`, `auth_totp_confirm`, `auth_totp_off`, `auth_session_rotate`, `auth_session_active`, `auth_session_list`, `auth_session_end`, `auth_sign_out`, `auth_reset_request`, `auth_link_get`, `auth_password_set`, `auth_password_change` |
| Portal auth (`sys`) | `public_clinic_get`, `public_availability_get`, `otp_request`, `otp_verify`, `portal_rotate_session` |
| Platform (`plat`) | Built: `me_get`, `overview_get`, `reference_get`, `plan_list`, `plan_save`, `tenant_list`, `tenant_get`, `tenant_create`, `tenant_update`, `subscription_set` (plan, limits, modules), `tenant_status_set`, `owner_invite`, `admin_list`, `admin_invite`, `admin_reinvite`, `admin_update`, `admin_two_step_reset`, `admin_sign_out`, `audit_list`. Phase 10: `tenant_delete_start`, `tenant_delete_finish`, `category_save`, `pack_publish`, `usage_get`, `support_access_request`, `support_access_approve`, `announcement_save` |
| Clinic (`app`) | `tenant_get`, `setup_get`, `settings_get`, `settings_update` (one section at a time), `number_format_set`, `tax_rate_save`, `payment_method_save`, `branch_list`, `branch_get`, `branch_save`, `branch_hours_set`, `branch_archive`, `room_save`, `service_list`, `service_save`, `staff_reference_get`, `staff_list`, `staff_save` (without an id: invites), `staff_reinvite`, `staff_enable`, `staff_two_step_reset`, `practitioner_save`, `practitioner_list`, `schedule_get`, `schedule_set`, `schedule_exception_add`, `schedule_exception_cancel` |
| Patients (`app`) | `patient_search`, `patient_duplicates_find`, `patient_save` (without an id: registers), `patient_get`, `patient_timeline_get`, `patient_photo_set`, `patient_photo_get`, `health_item_save`, `no_known_allergies_set`, `document_add`, `document_list`, `document_open`, `document_archive`, `consent_record`, `consent_withdraw`, `patient_restrict`, `patient_merge`, `patient_unmerge` |
| Scheduling (`app`) | `availability_get`, `calendar_get` (also the day sheet), `appointment_get`, `patient_appointments_get`, `appointment_book`, `appointment_reschedule` (time, person, room, service, length, note), `appointment_confirm`, `appointment_cancel`, `appointment_no_show`, `appointment_check_in`, `walk_in_create`, `queue_get`, `queue_call_next`, `queue_update`, `reminder_list`, `reminder_no_answer`, `recall_save`, `recall_list`, `dashboard_get` |
| Worker (`sys`) | `outbox_take`, `notifications_plan`, `notification_claim`, `notification_done`, `mail_retry_add`, `mail_retry_claim`, `mail_retry_sent`, `unused_files_take`, `housekeeping` |
| Link in a reminder (`sys`) | `visit_link_get`, `visit_link_confirm` |
| EMR (`app`) | `encounter_start`, `encounter_get`, `vitals_save`, `note_save`, `diagnosis_save`, `procedure_add`, `encounter_sign`, `addendum_add`, `template_list`, `template_save`, `form_response_save`, `prescription_save`, `prescription_issue`, `prescription_cancel`, `rx_favourite_save` |
| Dental (`app`) | `dental_chart_get`, `dental_chart_record`, `treatment_plan_save`, `treatment_plan_present`, `treatment_plan_accept`, `treatment_plan_item_complete` |
| Inventory (`app`) | `item_save`, `item_search`, `supplier_save`, `location_save`, `purchase_order_save`, `purchase_order_approve`, `goods_receipt_post`, `transfer_send`, `transfer_receive`, `adjustment_post`, `supplier_return_post`, `stock_get`, `stock_ledger_list`, `stock_alerts_get` |
| Pharmacy (`app`) | `dispense_queue_get`, `prescription_dispense`, `counter_sale_create`, `patient_return_post` |
| Billing (`app`) | `invoice_draft_from_encounter`, `invoice_save`, `invoice_issue`, `invoice_void`, `payment_record`, `credit_note_issue`, `refund_record`, `patient_balance_get`, `invoice_get`, `invoice_list`, `expense_record`, `expense_reverse`, `expense_list` |
| Portal (`portal`) | `me_get`, `profile_update`, `dependent_add`, `appointment_hold`, `appointment_confirm`, `appointment_list`, `appointment_cancel`, `appointment_reschedule`, `prescription_list`, `document_list`, `invoice_list`, `preferences_update` |
| Reports (`app`) | `report_appointments`, `report_revenue`, `report_collections`, `report_outstanding`, `report_stock`, `report_expiry`, `report_pharmacy_sales`, `report_prescriptions`, `report_profit`, `report_branches`, `export_start`. Each checks the feature of the module it describes; only `report_branches` and trends need `reports` |
| Cross-cutting (`app`) | `audit_list`, `access_log_list`, `notification_list`, `notification_read`, `media_register`, `logo_get`, `logo_set` |

The contract for each function (parameters, return shape, permission, errors) is its Zod schema in `libs/shared/contracts` plus the function header comment. There is no separate document to drift.

## 4.7 API conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1`, with `/staff`, `/portal`, `/platform` and `/auth` prefixes |
| Validation | Zod on every request; unknown keys stripped; responses validated in development and test |
| Pagination | Cursor-based for growing lists: `?cursor=&limit=` (default 25, maximum 100) |
| Filtering | Named query parameters only. No free-form filter language |
| Dates | ISO 8601 with offset in responses; plain `YYYY-MM-DD` for calendar dates |
| Money | Decimal strings (`"125.50"`) |
| Concurrency | Updates send `version`; a mismatch returns 409 `version_conflict` |
| Idempotency | `Idempotency-Key` header required on bookings, invoices, payments, dispensing and stock postings |
| Request ID | Generated per request, returned in errors and logs |
| CSRF | Origin allow-list plus custom header `X-RiveCore-Client` on cookie endpoints |
| Limits | 100 kB body (uploads use their own route); global and per-credential rate limits |
| Branch | The acting branch is sent as `X-Branch-Id` and checked against the user's branches in the database |
| Documentation | OpenAPI generated from the Zod contracts |

## 4.8 Endpoints (representative)

### Staff

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/staff/setup` | First-run checklist, counted from the data |
| GET / PUT | `/staff/settings`, `/staff/settings/:section` | Clinic settings |
| PUT | `/staff/branches/:id/hours` | Opening hours and holidays |
| GET / POST | `/staff/services` | List, add; `PUT /staff/services/:id` changes one |
| GET / POST | `/staff/people` | List, invite; `PUT /staff/people/:id` changes access |
| PUT | `/staff/people/:id/practitioner` | Makes someone a person who sees patients |
| GET / PUT | `/staff/practitioners/:id/schedule` | Normal week |
| POST | `/staff/files` | Upload the bytes; answers an id that a document, photo or logo then uses once |
| POST | `/staff/patients/search`, `/duplicates` | Search. In the body, because a name in an address ends up in logs (P-1) |
| POST | `/staff/patients` | Register |
| GET | `/staff/patients/:id` | Profile with banner data |
| GET | `/staff/patients/:id/timeline` | Timeline |
| GET | `/staff/documents/:id/file` | The file, after the access check and an entry in the access log |
| GET | `/staff/branches/:id/live` | Stream of event names for the open screens (server-sent events) |
| GET | `/staff/branches/:id/calendar?from=&days=` | Calendar, 1 to 7 days; also the day sheet |
| GET | `/staff/branches/:id/availability` | Free times |
| GET | `/staff/branches/:id/dashboard` | The day in numbers, who comes next |
| POST | `/staff/appointments` | Book, once or as a series; needs an `Idempotency-Key` |
| GET / PUT | `/staff/appointments/:id` | One appointment with its trail; move or change |
| POST | `/staff/appointments/:id/check-in` | Check in, issue token. Also `/confirm`, `/cancel`, `/no-show`, `/no-answer` |
| POST | `/staff/walk-ins` | Token without an appointment |
| GET | `/staff/branches/:id/queue` | Queue board; `POST …/queue/next` calls the next patient |
| POST | `/staff/queue/:id` | Call, start, finish, skip, return, leave, undo |
| GET | `/staff/branches/:id/reminders, /recalls` | Whom to call; `POST /staff/recalls`, `PUT /staff/recalls/:id` |
| POST | `/visit/link, /visit/confirm` | The link in a reminder, without signing in. The token is in the body |
| POST | `/staff/encounters` | Start a visit |
| PUT | `/staff/encounters/:id/notes` | Save draft |
| POST | `/staff/encounters/:id/sign` | Sign and lock |
| POST | `/staff/prescriptions/:id/issue` | Issue |
| GET | `/staff/dental/charts/:patientId` | Tooth chart |
| POST | `/staff/dental/plans/:id/accept` | Accept a plan |
| GET | `/staff/pharmacy/queue` | Prescriptions to dispense |
| POST | `/staff/pharmacy/dispense` | Dispense |
| POST | `/staff/pharmacy/sales` | Counter sale |
| POST | `/staff/inventory/receipts` | Post a goods receipt |
| POST | `/staff/inventory/adjustments` | Post an adjustment |
| GET | `/staff/inventory/stock` | Stock on hand |
| POST | `/staff/invoices/:id/issue` | Issue |
| POST | `/staff/payments` | Record a payment |
| GET | `/staff/reports/:name` | Report |

### Platform

| Method | Endpoint | Purpose |
|---|---|---|
| GET / POST | `/platform/clinics` | List, onboard |
| GET / PUT | `/platform/clinics/:id` | Detail, profile |
| PUT | `/platform/clinics/:id/subscription` | Plan, limits, module overrides |
| POST | `/platform/clinics/:id/status` | Suspend, reactivate, close; needs a reason |
| POST | `/platform/clinics/:id/owners/:userId/invitation` | Invite the owner again |
| GET / POST | `/platform/plans` | List, add; `PUT /platform/plans/:code` changes one |
| GET / POST | `/platform/admins` | Team; change, reset two-step and sign out under `/:id` |
| GET | `/platform/audit` | What the team did |
| POST | `/platform/support-access` | Request support access |
| GET | `/platform/usage` | Usage |

### Sign-in

The same endpoints for each realm, `staff` or `platform`:

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/:realm/sign-in`, `/code` | Password, then the two-step code |
| POST | `/auth/:realm/refresh`, `/sign-out` | Session cookie |
| POST | `/auth/:realm/forgot-password`, `/link`, `/set-password` | Email links |
| Various | `/:realm/account/...` | Own password, two-step sign-in, devices |

Portal endpoints are in [05-patient-portal.md](05-patient-portal.md).

## 4.9 Realtime events

The browser receives the name of an event only (docs 2.10).

| Event | Where | Sent when |
|---|---|---|
| `appointment.changed` | Branch | Booked, moved, changed, confirmed, cancelled, no-show, or its visit moved on |
| `queue.changed` | Branch | Token issued, called, finished |
| `schedule.changed` | Branch | Working hours, leave or holidays changed |
| `prescription.issued` | Branch pharmacy | A prescription is ready to dispense |
| `stock.alert` | Branch | Low stock or near expiry |
| `invoice.changed` | Branch | Issued or paid |
| `auth.session_ended` | User | Signed out elsewhere, deactivated, tenant suspended |

Payloads carry IDs and statuses only.

## 4.10 Online payments (later)

When a payment provider is added: create a pending payment, start it with the provider, verify the callback's signature and amount, process it idempotently, and only then confirm. Never hold a database transaction open while waiting for a provider.
