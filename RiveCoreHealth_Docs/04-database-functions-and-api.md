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

Internal helpers that the API cannot call are in schema `core` (`core.stock_move`, `core.invoice_give_number`) and have no `EXECUTE` grant to `rivecore_app`.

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
| `assert_portal(write)` | Portal open, module on, tenant status, account signed in |
| `assert_patient_link(patient_id, record)` | Portal account may act for the patient; with `record`, may also see the record (verified, not grown up) |
| `assert_fresh_code()` | The last sign-in code is less than 30 minutes old |
| `assert_limit(kind)` | Plan limit not exceeded |
| `next_number(kind)` | Gap-free sequence value |
| `audit(action, entity, id, changes)` | Audit row |
| `log_access(patient_id, purpose)`, `log_access_once(patient_id)` | Clinical read log; the second writes one row for the same person and record in a short time, for lists that reload by themselves |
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
| Auth (`sys`), staff and platform | `auth_email_code_request`, `auth_email_code_use` (staff only), `auth_password_get`, `auth_password_of`, `auth_failed`, `auth_begin`, `auth_challenge_get`, `auth_challenge_passed`, `auth_totp_start`, `auth_totp_get`, `auth_totp_confirm`, `auth_totp_off`, `auth_code_use` (a code proves something only once), `auth_session_rotate`, `auth_session_active`, `auth_session_list`, `auth_session_end`, `auth_sign_out`, `auth_reset_request`, `auth_link_get`, `auth_password_set`, `auth_password_change` |
| Portal auth (`sys`) | `public_clinic_get`, `public_availability_get`, `public_file_get`, `portal_hold_place`, `portal_hold_release`, `portal_code_request`, `portal_code_verify`, `queue_screen_get`, `recall_link_get`, `recall_link_stop`; sessions through the `auth_session_*` functions above. `auth.portal_enter(slug)` turns the public address into a clinic and can be called only from these |
| Platform (`plat`) | Built: `channels_get`, `channel_save`, `channel_open`, `me_get`, `overview_get`, `reference_get`, `plan_list`, `plan_save`, `tenant_list`, `tenant_get`, `tenant_create`, `tenant_update`, `subscription_set` (plan, limits, modules), `tenant_status_set`, `owner_invite`, `owner_temporary_password`, `admin_list`, `admin_invite`, `admin_reinvite`, `admin_update`, `admin_two_step_reset`, `admin_sign_out`, `audit_list`, `payment_list`, `payment_record`, `usage_list`, `support_list`, `support_ask`, `support_answer`, `support_open`, `support_end`, `announcement_list`, `announcement_save`, `category_list`, `category_save`, `medicine_list`, `medicine_save`, `site_template_list`, `site_template_save`, `tenant_site_set`, `operations_get`, `backup_get`, `backup_start`, `backup_open`, `tenant_delete`, `demo_delete` |
| Clinic (`app`) | `tenant_get`, `setup_get`, `settings_get`, `settings_update` (one section at a time), `currency_set`, `site_template_list`, `number_format_set`, `tax_rate_save`, `payment_method_save`, `branch_list`, `branch_get`, `branch_save`, `branch_hours_set`, `branch_archive`, `room_save`, `service_list`, `service_save`, `staff_reference_get`, `staff_list`, `staff_save` (without an id: adds, and invites if given a token), `staff_reinvite`, `staff_temporary_password`, `staff_enable`, `staff_delete` (archives), `staff_two_step_reset`, `practitioner_save`, `practitioner_list`, `schedule_get`, `schedule_set`, `schedule_exception_add`, `schedule_exception_cancel` |
| Patients (`app`) | `patient_search`, `patient_duplicates_find`, `patient_save` (without an id: registers), `patient_get`, `patient_timeline_get`, `patient_photo_set`, `patient_photo_get`, `health_item_save`, `no_known_allergies_set`, `document_add`, `document_list`, `document_open`, `document_archive`, `consent_record`, `consent_withdraw`, `patient_restrict`, `patient_merge`, `patient_unmerge` |
| Scheduling (`app`) | `availability_get`, `calendar_get` (also the day sheet), `appointment_get`, `patient_appointments_get`, `appointment_book`, `appointment_reschedule` (time, person, room, service, length, note), `appointment_confirm`, `appointment_cancel`, `appointment_no_show`, `appointment_check_in`, `walk_in_create`, `queue_get`, `queue_call_next`, `queue_update`, `reminder_list`, `reminder_no_answer`, `recall_save`, `recall_list`, `dashboard_get` |
| Worker (`sys`) | `channel_get`, `channel_result`, `outbox_take`, `notifications_plan`, `notification_claim`, `notification_done`, `mail_retry_add`, `mail_retry_claim`, `mail_retry_sent`, `unused_files_take`, `housekeeping`, `expenses_repeat` (every ten minutes), `attendance_tidy` (nightly: deletes old pictures and places), `stock_check` (nightly, I-10) |
| Link in a reminder (`sys`) | `visit_link_get`, `visit_link_confirm` |
| EMR (`app`) | `encounter_start`, `encounter_save` (the whole draft in one call), `encounter_take_over`, `encounter_discard`, `encounter_sign`, `encounter_get`, `addendum_add`, `letter_add`, `patient_visits_get`, `my_work_get`, `preparation_get`, `preparation_save`, `vitals_save`, `vitals_void`, `template_list`, `template_save`, `icd10_search`, `prescription_save`, `allergy_check`, `prescription_issue`, `prescription_cancel`, `prescription_get`, `medicine_search`, `rx_favourite_list/save/remove`, `my_signature_set`, `signature_get`, `prescription_report_get` |
| Dental (`app`) | `dental_chart_get`, `dental_chart_record`, `dental_record_remove`, `treatment_plan_save`, `treatment_plan_move` (present, reopen, accept, decline, stop, void, revise), `treatment_plan_get`. A plan item is done by signing the visit it is in (`encounter_sign`), which also marks the chart |
| Inventory (`app`) | `inventory_options_get`, `item_list`, `item_save`, `item_search`, `supplier_save`, `location_save`, `purchase_order_save/get/list`, `purchase_order_move` (approve, send, close, cancel), `goods_receipt_post`, `transfer_send`, `transfer_receive`, `adjustment_post`, `supplier_return_post`, `stock_get`, `item_stock_get` (batches and history), `stock_alerts_get`, `stock_document_get/list` |
| Pharmacy (`app`) | `dispense_queue_get`, `dispense_get`, `prescription_dispense`, `counter_sale_create`, `patient_return_post`, `dispensation_get`, `dispensation_list` |
| Billing (`app`) | `billing_options_get`, `billing_today_get`, `invoice_draft_from_encounter`, `invoice_save`, `invoice_issue`, `invoice_void`, `payment_record`, `payment_get`, `credit_note_issue`, `refund_record`, `patient_billing_get`, `invoice_get`, `invoice_list` |
| Expenses (`app`) | `expense_options_get`, `expense_record`, `expense_get`, `expense_pay`, `expense_payment_reverse`, `expense_reverse`, `expense_file_add`, `expense_file_get`, `expense_file_remove`, `expense_list`, `expense_category_save`, `payee_save`, `expense_repeat_list`, `expense_repeat_save`, `report_expenses` |
| Team (`app`) | `attendance_now_get`, `attendance_check`, `my_attendance_get`, `leave_ask`, `leave_withdraw`, `attendance_photo_get`, `attendance_day_get`, `attendance_month_get`, `attendance_person_get`, `shift_save`, `shift_cancel`, `team_list`, `team_person_save`, `team_place_set`, `holiday_list`, `holiday_set`, `leave_list`, `leave_add`, `leave_decide`, `leave_type_save`, `leave_allowance_set`, `payroll_get`, `pay_save`, `pay_extra_add`, `pay_extra_cancel`, `payroll_approve`, `payroll_reopen`, `payroll_pay`, `payslip_get`, `my_payslips_get` |
| Portal (`portal`) | `me_get`, `me_update`, `person_add`, `booking_confirm`, `appointment_list`, `appointment_cancel`, `move_times_get`, `appointment_move`, `records_get`, `prescription_get`, `document_open`, `bills_get`, `invoice_get`, `plan_accept` |
| Portal, the clinic's side (`app`) | `portal_inbox_get`, `appointment_approve`, `portal_link_update`, `patient_portal_get`, `document_release`, `practitioner_photo_set`, `practitioner_photo_get`, `queue_screen_set` |
| Reports (`app`) | `report_appointments`, `report_revenue`, `report_collections`, `report_outstanding`, `report_stock`, `report_expiry`, `report_movement`, `report_purchases`, `report_pharmacy`, `report_controlled`, `report_profit`, `report_patients`, `report_branches`, `report_trends`, `report_attendance`, `report_export` (returns the rows and writes the audit entry; the browser makes the CSV). Each checks the feature of the module it describes; only `report_branches` and `report_trends` need `reports` |
| For the owner (`app`) | `log_list`, `log_people`, `log_export`, `support_list`, `support_answer`, `export_request`, `export_list`, `export_open`, `announcement_list`, `pack_news`, `pack_adopt`, `import_run` (without a key: only reviews), `import_list`, `import_undo` |
| Worker, whole clinics (`sys`) | `subscriptions_advance`, `owner_mail_claim`, `owner_mail_done`, `support_enter`, `export_claim`, `export_rows`, `export_files`, `export_names`, `export_done`, `exports_expire`, `demo_clinic_expire`, `deleted_files_take`, `job_ran` |
| Cross-cutting (`app`) | `media_allowed` (asked before the bytes of an upload are read), `media_register`, `logo_get`, `logo_set` |

The contract for each function (parameters, return shape, permission, errors) is its Zod schema in `libs/shared/contracts` plus the function header comment. There is no separate document to drift.

## 4.7 API conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1`, with `/staff`, `/portal`, `/platform` and `/auth` prefixes |
| Validation | Zod on every request; unknown keys stripped; responses validated in development and test |
| Pagination | 25 rows a page. A list that is searched or counted takes `offset` and answers `{ rows, total }`; one that only grows (activity, movements, invoices) takes the last row as a cursor and answers `{ rows, more }` or `{ items, nextCursor }`, because counting it would be slow |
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
| GET | `/staff/site-templates` | Website templates this clinic may choose; the choice is saved as settings section `site` |
| POST | `/staff/site-videos`, `/staff/site-pictures/:id/poster` | A video for the website, and its still picture. The console has the same under `/platform/clinics/:id` |
| PUT | `/staff/branches/:id/hours` | Opening hours and holidays |
| GET / POST | `/staff/services` | List, add; `PUT /staff/services/:id` changes one |
| GET / POST | `/staff/people` | List; add with `firstSignIn`: `invitation` or `password`; `PUT /staff/people/:id` changes access |
| POST | `/staff/people/:id/enabled`, `/delete` | Inactive or active again; delete |
| PUT | `/staff/settings/currency` | `currency_in_use` until `confirmed` is sent, once money was recorded |
| POST | `/staff/people/:id/temporary-password` | Makes a temporary password; the answer is the only time it is shown. Signing in with it answers `step: new_password`, and `/auth/staff/set-password` follows |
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
| GET, POST | `/staff/queue/:id/preparation` | Reason, allergies and vitals before the doctor (EM-12) |
| POST | `/staff/queue/:id` | Call, start, finish, skip, return, leave, undo |
| GET | `/staff/branches/:id/reminders, /recalls` | Whom to call; `POST /staff/recalls`, `PUT /staff/recalls/:id` |
| POST | `/visit/link, /visit/confirm` | The link in a reminder, without signing in. The token is in the body |
| POST | `/staff/encounters` | Start a visit |
| PUT | `/staff/encounters/:id` | Save draft |
| POST | `/staff/encounters/:id/sign` | Sign and lock |
| POST | `/staff/prescriptions/:id/issue` | Issue |
| GET, POST | `/staff/patients/:id/dental` | Tooth chart with plans and images; record what was found |
| POST | `/staff/dental-records/:id/remove` | Take a mark off, with a reason |
| POST, PUT, GET | `/staff/treatment-plans, /:id` | Write a plan; the estimate |
| POST | `/staff/treatment-plans/:id/move` | Present, accept, decline, stop, new version |
| GET | `/staff/branches/:id/dispense-queue` | Prescriptions to dispense |
| GET / POST | `/staff/prescriptions/:id/dispense` | What is on the shelf for it (`/:location`); hand it out |
| POST | `/staff/sales` | Counter sale |
| POST | `/staff/dispensations/:id/returns` | Take something back |
| POST | `/staff/items/search` | By name or barcode, with stock of one place |
| POST | `/staff/stock/receipts`, `/transfers`, `/adjustments`, `/supplier-returns` | Post a stock document |
| GET | `/staff/branches/:id/stock` | Stock on hand; `/alerts` for the numbers on Today, `/:item` for one item |
| POST / PUT | `/staff/orders`, `/:id` | Save an order; `/:id/move` approves, sends, closes, cancels |
| POST | `/staff/encounters/:id/invoice` | Draft invoice of a signed visit |
| POST / PUT | `/staff/invoices`, `/:id` | Save a draft; also `/:id/issue`, `/:id/void`, `/:id/credit-notes`; `POST /search` for the list |
| POST | `/staff/payments` | Record a payment; `/:id/refunds` gives money back or undoes it |
| POST | `/staff/expenses` | Record an expense; `/:id/payments`, `/:id/receipts`, `/:id/reverse`; `POST /staff/branches/:id/expenses/search` for the list |
| POST | `/staff/my/attendance/in`, `/out` | Check in or out; `GET /staff/my/month`, `POST /staff/my/leave`, `GET /staff/my/payslips` |
| GET | `/staff/branches/:id/attendance/day`, `/month` | The team on a day, in a month; `/staff/shifts` corrects |
| GET / PUT | `/staff/team`, `/:id` | Who takes part; `/:id/pay`, `/:id/leave`, `/:id/allowance`; `/staff/holidays/:day`, `/staff/leave/:id/answer`, `/staff/leave-types` |
| GET / POST | `/staff/branches/:id/payroll` | The salaries of a month; approve them. `/staff/payroll/:id/pay`, `/reopen` |
| GET | `/staff/reports/:name` | Report; `POST /staff/reports/export` for the CSV rows |
| POST | `/staff/logs/search`, `/export` | Activity: what was changed, which records were opened |
| GET / POST | `/staff/support`, `/:id/answer` | Requests of support; give, refuse, end |
| GET / POST | `/staff/copies`, `/:id/download` | Copies of the data; both need the password again |

### Platform

| Method | Endpoint | Purpose |
|---|---|---|
| GET / POST | `/platform/clinics` | List, onboard with `firstSignIn`: `invitation` or `password` |
| GET / PUT | `/platform/clinics/:id` | Detail, profile |
| PUT | `/platform/clinics/:id/subscription` | Plan, limits, module overrides |
| GET / PUT / POST | `/platform/clinics/:id/channels` | Email and WhatsApp service; `PUT /email`, `PUT /whatsapp`, `POST /:channel/test`. The key is never in an answer |
| POST | `/platform/clinics/:id/status` | Suspend, reactivate, close; needs a reason |
| POST | `/platform/clinics/:id/owners/:userId/invitation`, `/temporary-password` | Invite the owner again, or make a temporary password, shown once; both only until the owner has their own |
| GET / POST | `/platform/plans` | List, add; `PUT /platform/plans/:code` changes one |
| GET / POST | `/platform/admins` | Team; change, reset two-step and sign out under `/:id` |
| GET | `/platform/audit` | What the team did |
| POST | `/platform/clinics/:id/support` | Ask to look in; `/platform/support` lists, `/:id/answer`, `/:id/open` (a code for one minute), `/:id/end` |
| GET / POST | `/platform/clinics/:id/payments` | Subscription payments |
| GET / POST | `/platform/clinics/:id/backups` | Excel file or full backup; download, restore and delete need the password again |
| GET | `/platform/usage`, `/platform/operations` | Usage; jobs, storage, versions, deletions |
| GET / POST | `/platform/clinics/:id/people` | People; `/:userId/temporary-password` and `/:userId/view` need the password again |
| GET / PUT | `/platform/maintenance` | Maintenance mode |
| GET / POST | `/platform/database/health`, `/tables`, `/run`, `/change` | Health; SQL. Only `/change` changes something, with the password and the number of rows that was shown |
| GET / POST / PUT | `/platform/tickets` | Support requests; `POST /:id/messages` answers or notes, `PUT /:id` assigns |
| GET / POST / PUT | `/platform/announcements`, `/categories`, `/medicines` | News and the catalogue |
| GET / POST / PUT | `/platform/site-templates` | Website templates; `PUT /platform/clinics/:id/site` gives one to a clinic |

### Sign-in

The same endpoints for each realm, `staff` or `platform`:

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/:realm/sign-in`, `/code` | Password, then the two-step code |
| POST | `/auth/staff/email-code`, `/email-sign-in` | A code by email instead of the password; staff only |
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
| `prescription.dispensed` | Branch | All or a part of it was handed out |
| `stock.changed` | Branch | Anything about stock, orders and transfers |
| `dental.changed` | Branch | A tooth chart or treatment plan |
| `billing.changed` | Branch | An invoice, payment, credit note or refund |
| `expense.changed` | Branch | An expense, its payment or receipt |
| `attendance.changed` | Branch | A check-in, a correction, leave or salaries |
| `auth.session_ended` | User | Signed out elsewhere, deactivated, tenant suspended |

Payloads carry IDs and statuses only.

## 4.10 Online payments (later)

When a payment provider is added: create a pending payment, start it with the provider, verify the callback's signature and amount, process it idempotently, and only then confirm. Never hold a database transaction open while waiting for a provider.
