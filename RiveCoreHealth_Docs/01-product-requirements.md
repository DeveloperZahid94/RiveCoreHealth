# 1. Product Requirements & Scope

## 1.1 Product vision

RiveCoreHealth is a multi-tenant clinic management platform. One codebase serves dental clinics, general practice clinics and other outpatient specialties (skin, eye, ENT, child health, physiotherapy and more). Each clinic gets patient records, appointments, consultations, prescriptions, pharmacy, inventory, billing and a patient portal. The RiveCoreHealth team runs every clinic from one Super Admin console.

Three promises shape every decision:

1. **A small clinic is productive on day one.** A two-room clinic must not see hospital complexity.
2. **A clinic category is configuration, not a fork.** Dental, general and other categories differ by data (templates, services, chart tools), not by separate code branches.
3. **One clinic can never see another clinic's data.** Isolation is enforced in the database, not only in the application.

## 1.2 Scope decision: clinics, not hospitals

The earlier baseline tried to cover hospitals (wards, beds, nursing, emergency, operation theatre). That is removed from this product's scope. It roughly doubles the data model and delays the clinic product, which is the actual requirement.

| In scope (v1) | Later (v1.1 / v2) | Out of scope |
|---|---|---|
| Super Admin console | Lab and imaging orders with structured results | Inpatient wards, beds, admissions |
| Clinic setup, branches, staff, roles | Insurance providers and claims | Nursing tasks, medication administration |
| Patient records | Online card payments in the portal | Emergency triage |
| Appointments and walk-in queue | Video consultation | Operation theatre |
| Consultation (EMR) and prescriptions | Custom roles per clinic | Full double-entry accounting |
| Dental charting and treatment plans | Periodontal and orthodontic charts | HL7 FHIR server (data model stays FHIR-friendly) |
| Inventory and pharmacy | Stock counts, automatic consumables per procedure | |
| Billing, payments and expenses | Patient deposits, cashier shifts | |
| Attendance, leave and salaries of the staff | Payroll taxes, bank files, shift planning | Statutory payroll |
| Patient portal with online booking | Tenant custom domains | |
| Reports, notifications by email and WhatsApp, audit | Native mobile apps | |
| | SMS messages | |

In v1, lab and imaging results are handled as uploaded patient documents attached to the visit.

## 1.3 Core concepts

| Term | Meaning |
|---|---|
| **Platform** | RiveCoreHealth itself, run by Super Admins |
| **Tenant** | One clinic business. It owns all its data |
| **Branch** | A physical location of a tenant. A tenant has one or more |
| **Clinic category** | The kind of clinic: Dental, General Practice, Dermatology and so on. A tenant has one or more |
| **Category pack** | The data that comes with a category: specialties, default services, clinical templates, vitals set, chart tools |
| **Module** | A switchable functional area (Pharmacy, Dental, Portal). Plans decide which modules a tenant has |
| **Staff user** | A person who works at one tenant. Has one or more roles and one or more branches |
| **Practitioner** | A staff user who treats patients (doctor, dentist, therapist) |
| **Patient** | A person treated by a tenant. A patient record belongs to one tenant and is shared by its branches |
| **Patient account** | A portal sign-in (email address), linked to one or more patient records (self and dependents) |

## 1.4 Users

### Platform (RiveCoreHealth team)

| Role | Does |
|---|---|
| Super Admin | Everything in the platform console |
| Platform Support | Views tenants and usage; requests time-limited support access |
| Platform Billing | Plans, subscriptions, invoices to clinics |

### Clinic staff

| Role | Does |
|---|---|
| Owner | Everything in the clinic, including subscription and staff |
| Admin | Clinic setup, staff, services, settings, reports |
| Branch Manager | The same as Admin, limited to assigned branches |
| Doctor / Dentist | Consultations, charting, prescriptions, treatment plans |
| Nurse / Assistant | Vitals, chair-side assistance, prepares the visit |
| Receptionist | Patient registration, appointments, queue, basic billing |
| Pharmacist | Dispensing, counter sales, pharmacy stock |
| Inventory Manager | Items, suppliers, purchasing, receiving, adjustments |
| Cashier | Invoices, payments, refunds (with permission) |
| Accountant | Read-only finance reports and exports |

A person can hold more than one role. An owner who is also the only dentist is the normal case in a small clinic.

### Patients

Patient, parent or guardian, authorised family member.

## 1.5 Clinic categories and packs

A category pack is seed data plus, where needed, a registered chart tool.

| Category | Pack contents in v1 | Special UI |
|---|---|---|
| General Practice | SOAP consultation template, standard vitals, common services, prescription favourites | None |
| Dental | Dental examination template, dental services and procedure codes, tooth conditions catalogue, treatment plan phases | Tooth chart (odontogram), per-tooth treatment plan |
| Dermatology, Paediatrics, ENT, Eye, Gynaecology, Physiotherapy | Consultation template, category vitals (growth data for child health, visual acuity for eye), common services | None in v1 |
| Custom | Starts from General Practice; the clinic edits templates | None |

Rules:

- Adding a category must not need a database migration unless it brings a new chart tool.
- A clinic can copy and edit any pack template. The pack original stays unchanged.
- Super Admins manage the category catalogue and packs.

## 1.6 Modules

Each module has a feature code. Plans include modules; Super Admins can override per tenant.

| Module | Code | Summary |
|---|---|---|
| Core | always on | Clinic profile, branches, staff, roles, audit, notifications |
| Patients | always on | Registration, search, profile, history, documents |
| Appointments | `appointments` | Schedules, calendar, booking, queue, reminders |
| Consultation | `emr` | Visits, vitals, notes, diagnoses, prescriptions |
| Dental | `dental` | Tooth chart, dental procedures, treatment plans |
| Inventory | `inventory` | Items, batches, suppliers, purchasing, stock control |
| Pharmacy | `pharmacy` | Dispensing, counter sales. Needs Inventory |
| Billing | `billing` | Invoices, payments, refunds, credit notes |
| Expenses | `expenses` | What the clinic spends: bills to pay, receipts, repeating bills, budgets |
| Attendance and leave | `attendance` | Check-in and check-out with picture and location, leave, holidays |
| Salaries | `payroll` | Salaries worked out from attendance, payslips. Needs Attendance |
| Patient portal | `portal` | Public clinic page, online booking, patient self-service |
| Advanced reports | `reports` | Branch comparison and trends over time. The basic reports (RP-1 to RP-8) are not a module: each comes with the module it describes, in every plan |

## 1.7 Functional requirements

Requirement IDs are used in the delivery plan and in test names.

### Super Admin console (SA)

| ID | Requirement |
|---|---|
| SA-1 | Onboard a tenant: clinic details, categories, plan, first branch with time zone and currency. The owner gets an email invitation or a temporary password. The console can make a new one only until the owner has a password of their own |
| SA-2 | Suspend, reactivate and close a tenant. Suspension blocks staff and portal sign-in at once and shows a clear notice |
| SA-3 | Delete a tenant from the console: name, reason and password. The server first makes a full backup, checks it and keeps it in its backup folder; only then everything of the tenant is deleted. A Super Admin can stop it until then |
| SA-4 | Manage plans: included modules and limits (branches, staff users, storage) |
| SA-5 | Manage subscriptions: trial, active, past due, suspended; renewal dates; manual payment record |
| SA-6 | Override modules and limits for one tenant |
| SA-7 | Manage the category catalogue, packs and the medicine master list offered to new clinics |
| SA-8 | See usage per tenant: staff, patients, appointments, storage, emails sent |
| SA-9 | Support access: time-limited, reason required, read-only, visible in the clinic's audit log. The owner agrees first. A Super Admin can also open the clinic as one of its people without waiting: password again, reason, read-only, at most 4 hours, an email to the owners, and the owner can end it |
| SA-10 | Platform announcements shown in the staff app |
| SA-11 | Manage platform admins, their sessions and mandatory two-step sign-in |
| SA-12 | Operations: applied migrations, background job health, storage housekeeping, platform audit log |
| SA-13 | Set a tenant's theme and logo at onboarding |
| SA-14 | Subscription lifecycle with stepped access: past due, read-only, suspended. A clinic is never cut off from reading its records without warning. See [10](10-workflows-and-operations.md) section 10.3 |
| SA-15 | Create demo clinics filled with synthetic data for sales and training |
| SA-16 | Manage website templates (design, colours, words, kind of clinic) and give one to a clinic. See [05](05-patient-portal.md) section 5.11 |
| SA-17 | Set the email service and the WhatsApp service of one clinic, and send a test. See [02](02-solution-architecture.md) section 2.12 |
| SA-18 | People of a clinic: list them, and give any of them a temporary password, which ends their open sessions |
| SA-19 | Data of one clinic as an Excel file (a sheet for each kind of record) or as a full backup. A backup is brought back from the console, also from a file |
| SA-20 | Maintenance mode: closes the software for clinics now or at a planned time, with a message they see before; the websites and the portal only if chosen. The console always works |
| SA-21 | Database page: health (connections, size, largest tables), and SQL. SELECT only reads; UPDATE and DELETE are tried first, show the number of rows, and need the password. Tables with patients stay empty without open access to the records of that clinic |
| SA-22 | Support requests of all clinics: filter, assign, answer, note for the own team, status. The team gets an email without the content |

### Clinic setup (CS)

| ID | Requirement |
|---|---|
| CS-1 | Clinic profile, logo, theme, contact details, tax registration |
| CS-2 | Branches: address, time zone, opening hours, holidays |
| CS-3 | Rooms and dental chairs per branch |
| CS-4 | Services: name, category, duration, price, tax, which practitioners offer it |
| CS-5 | Staff: add by email invitation or with a temporary password, roles, branches. Make somebody inactive for a while (no sign-in, frees the place in the plan) or delete them for good (gone from the lists, the email address is free again; what they wrote and signed keeps their name). Nobody with upcoming appointments is deleted. The page shows how many people the plan includes and how many places are taken |
| CS-6 | Practitioner profile: registration number, specialties, fee, signature image |
| CS-7 | Weekly schedules, breaks, leave and one-off changes per practitioner and branch |
| CS-8 | Settings: numbering formats, taxes, payment methods, booking policy, reminder timing, invoice and prescription print layout |
| CS-9 | A first-run setup checklist that takes an owner from invitation to first appointment |
| CS-10 | Import from CSV: patients, services, items, suppliers, opening stock, outstanding balances, with a review step and undo |
| CS-11 | Full data export on the owner's request, in open formats |
| CS-12 | Change the currency. Amounts are never converted: once money was recorded, a second confirmation says so |

### Patients (PT)

| ID | Requirement |
|---|---|
| PT-1 | Register a patient in under a minute: name, sex, date of birth or age, phone. Everything else is optional. Email is asked for because reminders and the portal need it |
| PT-2 | Automatic clinic-wide patient number (MRN) |
| PT-3 | Search by name, phone, MRN or national ID, with results while typing |
| PT-4 | Duplicate warning at registration (phone, name and date of birth) |
| PT-5 | Merge duplicate patients (Admin only, audited, reversible record of the merge) |
| PT-6 | Profile: contacts, address, emergency contact, guardian, identifiers, photo |
| PT-7 | Medical background: allergies, chronic conditions, current medication, family and social history |
| PT-8 | Documents: upload, classify, preview, download with access check |
| PT-9 | Consents: record, link to a signed document, withdraw |
| PT-10 | Patient timeline: visits, prescriptions, invoices, documents in date order |
| PT-11 | Allergy and alert banner visible on every screen that shows the patient |
| PT-12 | Restricted record: a patient (a public figure, a staff member) can be marked restricted. Only named staff and the owner can open the record; others see name, patient number and appointment only. Only an owner decides this. Every open is flagged in the access log |

### Appointments and queue (AP)

| ID | Requirement |
|---|---|
| AP-1 | Calendar by day and week, with one column per practitioner or per room/chair |
| AP-2 | Book, reschedule (drag), cancel with reason, mark no-show |
| AP-3 | Double booking is impossible unless a permitted user explicitly overbooks |
| AP-4 | Availability respects schedules, breaks, leave, holidays, service duration and buffers |
| AP-5 | Walk-in: register and add to today's queue in one step |
| AP-6 | Check-in, queue token, live queue board per practitioner, call next |
| AP-7 | Recurring and multi-visit bookings (dental treatment series) |
| AP-8 | Reminders by email at clinic-set times, with a confirm link. Patients without an email appear on a "call to remind" list for reception |
| AP-9 | Status trail for every appointment (who changed what, when) |
| AP-10 | Recalls: set a recall when a visit ends (for example a six-month dental check). A due list for reception and an optional recall email with a booking link |
| AP-11 | Printable day sheet per branch, so the clinic can work if the connection fails. Optional morning email to each practitioner with their number of appointments and a link |

### Consultation (EM)

| ID | Requirement |
|---|---|
| EM-1 | Start a visit from the queue or an appointment |
| EM-2 | Vitals entry with history and trend |
| EM-3 | Consultation notes from category templates (SOAP by default), with autosave drafts |
| EM-4 | Diagnoses: free text, with optional ICD-10 code search |
| EM-5 | Procedures performed, linked to services for billing |
| EM-6 | Prescriptions: medicine search from the clinic's items, dose, frequency, duration, instructions; favourites and repeat last |
| EM-7 | Allergy check when prescribing: a warning that must be acknowledged with a reason |
| EM-8 | Sign the visit. A signed visit is locked; changes are added as dated addenda |
| EM-9 | Print or share: prescription, visit summary, medical certificate, referral letter |
| EM-10 | Follow-up: book the next appointment from the visit |
| EM-11 | Clinical templates: clinics copy and edit pack templates; versions are kept |
| EM-12 | Prepare a patient: reason for coming, allergies and vitals are asked at the desk or by the nurse, and the doctor sees them. This gives no access to the medical records |

### Dental (DN)

| ID | Requirement |
|---|---|
| DN-1 | Tooth chart for adult and primary teeth, FDI numbering by default (Universal as a setting) |
| DN-2 | Record conditions per tooth and surface: existing, planned, completed |
| DN-3 | Treatment plan with phases, per-tooth items, prices and a patient estimate |
| DN-4 | Patient acceptance of a plan, with consent record |
| DN-5 | Completing a plan item records the procedure, updates the chart and adds the charge |
| DN-6 | Chart history: view the chart as it was on a past date |
| DN-7 | Attach X-rays and photos to a tooth or visit |

### Inventory (IN)

| ID | Requirement |
|---|---|
| IN-1 | Items: medicines, consumables, dental materials, retail goods; generic name, strength, form, units, pack size, tax, reorder level |
| IN-2 | Stock locations per branch (main store, pharmacy counter, treatment room) |
| IN-3 | Batches with expiry date, cost and selling price |
| IN-4 | Suppliers and purchase orders: draft, approved, sent, partly received, received, closed |
| IN-5 | Goods receipt against a purchase order or direct, creating batches |
| IN-6 | Transfers between locations and branches, with send and receive steps |
| IN-7 | Adjustments (damage, expiry write-off, count correction) with reason and permission |
| IN-8 | Returns to supplier |
| IN-9 | Stock can never go negative. Every movement is in a permanent ledger |
| IN-10 | Alerts: low stock, near expiry (clinic-set days), expired |
| IN-11 | Reports: stock on hand, valuation, movement, expiry, purchase history |
| IN-12 | Barcode scanning for item lookup (keyboard-wedge scanners) |

### Pharmacy (PH)

| ID | Requirement |
|---|---|
| PH-1 | Dispensing queue of issued prescriptions for the branch |
| PH-2 | Dispense fully or partly; batch chosen automatically, earliest expiry first; the pharmacist can change it |
| PH-3 | Substitution with a recorded reason |
| PH-4 | Expired batches cannot be dispensed |
| PH-5 | Counter sale without a prescription for items that allow it |
| PH-6 | Items marked prescription-only or controlled cannot be sold without a prescription |
| PH-7 | Dispensing and counter sales create invoice lines and stock movements in one step |
| PH-8 | Patient returns restore stock only for unopened, unexpired items, with reason |
| PH-9 | Dispensing label and receipt printing |
| PH-10 | Controlled-medicine register: every receipt and issue of a controlled item with prescriber, patient, pharmacist and running balance |

### Billing (BL)

| ID | Requirement |
|---|---|
| BL-1 | A draft invoice is built from the visit: consultation fee, procedures, dental plan items |
| BL-2 | Manual lines, discounts (permission and reason required above a clinic-set limit), taxes |
| BL-3 | Issue an invoice with a clinic-wide sequential number. Issued invoices are never edited |
| BL-4 | Payments: cash, card, bank transfer, wallet; part payments; one payment across several invoices |
| BL-5 | Corrections after issue by credit note; refunds with reason and permission |
| BL-6 | Outstanding balance per patient, visible at reception and on the patient banner |
| BL-7 | Print and share invoice and receipt |
| BL-8 | Daily collection report per cashier, method and branch |

### Expenses (EX)

A record for reporting, not accounting. A module of its own: the Super Admin gives it with a plan or to one clinic. Stock purchases are not entered here: their cost is counted when the item is sold.

| ID | Requirement |
|---|---|
| EX-1 | An expense has a date, branch, category, amount, payee, note and bill number |
| EX-2 | It is paid at once, in part, or later with a date until when. Later payments are added to it. The list shows what is still to pay and what is overdue |
| EX-3 | Nothing is edited: an expense or a payment entered by mistake is reversed with a reason, and both stay visible |
| EX-4 | Up to five receipts for each expense, as photo or PDF, seen only by people who manage expenses |
| EX-5 | Own categories, with a monthly budget if wanted. Categories in use are archived, not deleted |
| EX-6 | Payees: the landlord, the electricity company |
| EX-7 | Repeating bills (every month to every year) are entered by themselves on their day, never twice |
| EX-8 | Overview by category, payee and month, against the budget. The estimated profit uses the same numbers |

### Attendance (AT)

| ID | Requirement |
|---|---|
| AT-1 | A person checks in and out from the top of every page. The time is always the server's, the day is the branch's |
| AT-2 | The clinic decides whether a picture and the location are asked. Before the first one the person reads what is stored, who sees it and for how long, and agrees |
| AT-3 | Without a picture or location the person writes why. Nobody is stopped from working by a broken camera |
| AT-4 | On the first sign-in of the day the question opens by itself. "Not now" closes it for that day |
| AT-5 | My time: own calendar, hours, leave, holidays, payslips. Nobody sees the attendance of a colleague |
| AT-6 | Who is here: managers see the day of their branches, live, with pictures, places and who came late |
| AT-7 | A forgotten or wrong check-in is corrected by a manager with a reason that the person sees. Nobody corrects their own, except the owner. After 16 hours an open check-in counts as forgotten |
| AT-8 | The month of everybody in one table, with CSV |
| AT-9 | A manager chooses who takes part, whether once or several times a day, the working hours, days off, first and last day of work |
| AT-10 | Rules of the clinic: days off, hours, when somebody is late, half a day, overtime, the place of each branch. A check-in away from the branch is marked, never refused. Pictures and places are deleted after a number of days the clinic sets (90 unless changed); the times stay |
| AT-11 | A report for any period up to a year: days worked, extra days, leave, absences, times late, hours, overtime; for one person day by day. Prints and exports to CSV. Only who manages attendance, for their own branches; never pictures or places |
| AT-12 | Every day counts until a manager rejects it, with a reason the person sees. A rejected day is no day worked and is not paid. It can be accepted again until the month is approved. Pictures and places open from the day and from the calendar of one person |

### Leave (LV)

| ID | Requirement |
|---|---|
| LV-1 | A person asks for leave, a day, half a day or longer, and can withdraw it. Days off and holidays are not counted |
| LV-2 | A manager approves or refuses. The request shows how many days are left, who else is away and how many appointments are booked |
| LV-3 | Nobody answers their own request, except the owner |
| LV-4 | A manager can enter leave for somebody, and cancel approved leave with a reason |
| LV-5 | More than the days that are left cannot be asked for |
| LV-6 | Holidays are the closed days of a branch: nobody has to work, and patients cannot book |
| LV-7 | Kinds of leave with paid or unpaid and days a year. Annual, sick and unpaid leave are there from the start |
| LV-8 | Another number of days for one person in one year |

### Salaries (PY)

| ID | Requirement |
|---|---|
| PY-1 | A salary by month, day or hour, with an amount for overtime and what is added or taken off every month |
| PY-2 | The month is worked out from attendance, and each line can be checked: absent days, unpaid leave, extra days, overtime. What one day of a monthly salary is: the salary by working days or by all days (a rule of the clinic). Whoever does not check in is paid as if they had come |
| PY-3 | It shows what stands in the way: no check-out, unanswered requests, no salary set |
| PY-4 | For one month: a bonus, a deduction, or an advance. An advance is an expense on the day it is paid |
| PY-5 | Approving makes the payslips and locks the attendance of that month. Marking as paid writes one expense |
| PY-6 | Reopening needs a reason, withdraws the payslips and reverses the expense. The old ones are kept |
| PY-7 | Each person sees and prints their own payslips |
| PY-8 | No taxes and no bank files. An accountant uses the CSV |

### Patient portal (PP)

See [05-patient-portal.md](05-patient-portal.md).

### Reports (RP)

| ID | Requirement |
|---|---|
| RP-1 | Dashboard per role: today's appointments, queue, revenue, low stock, expiring items |
| RP-2 | Appointments: volume, no-show rate, practitioner utilisation |
| RP-3 | Finance: revenue by service, practitioner, branch; collections; outstanding; discounts and refunds |
| RP-4 | Pharmacy and inventory: sales, margin, valuation, expiry |
| RP-5 | Patients: new and returning, demographics |
| RP-6 | All reports use the branch's local day. Export to CSV; exports are audited |
| RP-7 | Prescriptions: most prescribed medicines, prescriptions per doctor, issued but not collected, substitutions, allergy warnings overridden. Counts only, no patient names; a doctor sees only their own |
| RP-8 | Estimated profit per month and branch: revenue, less cost of goods sold, less expenses. Always labelled an estimate |
| RP-9 | Advanced (module `reports`): compare branches side by side, trends across months |
| RP-10 | Paper shows only the data: the clinic, the period, the branch and a chosen person in one line, then the numbers. No menus, fields or buttons, and every column fits on A4 |

### Notifications and audit (NA)

| ID | Requirement |
|---|---|
| NA-1 | Patients are told by email, and by WhatsApp where the clinic has it and the patient agreed: booked, requested, confirmed, moved, cancelled, reminder, check-up due. Which service sends is set per clinic (SA-17) |
| NA-2 | In-app notifications for staff |
| NA-3 | Audit log of every change: who, what, when, branch, before and after for key fields |
| NA-4 | Access log of who opened a patient's clinical record |
| NA-5 | Audit screen for Owner and Admin with filters and export |
| NA-6 | Support requests: anybody in the clinic can write to RiveCoreHealth and follows their own; who manages the clinic sees all of them. Urgent, category, answers, solved, open again |

## 1.8 Roles and permissions

Checks use permission codes, never role names. v1 ships fixed roles; custom roles arrive in v2 without rework.

| Permission | Owner | Admin | Branch Mgr | Doctor | Nurse | Reception | Pharmacist | Inventory | Cashier | Accountant |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `branch.all` | ✓ | ✓ | | | | | | | | ✓ |
| `settings.manage` | ✓ | ✓ | branch | | | | | | | |
| `staff.manage` | ✓ | ✓ | branch | | | | | | | |
| `patient.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | | ✓ | |
| `patient.manage` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | | | |
| `patient.merge` | ✓ | ✓ | | | | | | | | |
| `appointment.manage` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | | | |
| `appointment.overbook` | ✓ | ✓ | ✓ | ✓ | | | | | | |
| `emr.view` | ✓ | | | ✓ | ✓ | | | | | |
| `emr.vitals` | | | | ✓ | ✓ | ✓ | | | | |
| `emr.write` | | | | ✓ | | | | | | |
| `emr.sign` | | | | ✓ | | | | | | |
| `rx.write` | | | | ✓ | | | | | | |
| `rx.view` | ✓ | | | ✓ | ✓ | | ✓ | | | |
| `pharmacy.dispense` | | | | | | | ✓ | | | |
| `inventory.view` | ✓ | ✓ | ✓ | | | | ✓ | ✓ | | ✓ |
| `inventory.manage` | ✓ | ✓ | | | | | ✓ | ✓ | | |
| `inventory.adjust` | ✓ | ✓ | | | | | | ✓ | | |
| `billing.view` | ✓ | ✓ | ✓ | | | ✓ | | | ✓ | ✓ |
| `billing.create` | ✓ | ✓ | ✓ | | | ✓ | | | ✓ | |
| `billing.collect` | ✓ | ✓ | ✓ | | | ✓ | | | ✓ | |
| `billing.discount` | ✓ | ✓ | ✓ | | | | | | | |
| `billing.refund` | ✓ | ✓ | | | | | | | | |
| `expense.manage` | ✓ | ✓ | branch | | | | | | | ✓ |
| `attendance.manage` | ✓ | ✓ | branch | | | | | | | |
| `payroll.manage` | ✓ | ✓ | | | | | | | | ✓ |
| `report.operations` | ✓ | ✓ | ✓ | | | | | | | |
| `report.own` | | | | ✓ | | | | | | |
| `report.finance` | ✓ | ✓ | branch | | | | | | | ✓ |
| `report.stock` | ✓ | ✓ | ✓ | | | | ✓ | ✓ | | ✓ |
| `audit.view` | ✓ | ✓ | | | | | | | | |

"branch" means the permission counts only in the person's assigned branches. Everyone without `branch.all` is limited to those.

### Modules of one person

A role brings its modules. For a single person, the clinic can take one away or add one (Settings, Staff): patients, appointments, preparing patients, visits, billing, pharmacy, stock, expenses, reports, attendance, salaries, settings.

- A module taken away also takes the permissions of the role in it. This holds in the database, not only in the menu, from the next click.
- A module that is added brings its ordinary work, not the sensitive parts. Writing and signing visits, prescribing, merging patients, large discounts, refunds and stock corrections come only from a role.
- Appointments, preparing, visits and billing need Patients. The pharmacy does not.
- An owner always has everything the roles bring, so nobody can lock an owner out. Nobody changes their own modules.
- Owner and Admin add any module; a branch manager only those they have themselves.
- Only the differences are stored (`core.user_modules`), so a new role brings its own modules. Every change is in the activity log.

Key privacy lines:

- Attendance and leave are seen by the person and by managers of their branch; salaries by the person and by `payroll.manage` only. A branch manager does not see salaries.
- Reception and cashiers see demographics, appointments and bills, never clinical notes. Reception prepares a patient (EM-12) and sees the allergies and what was measured since the arrival, nothing older. A clinic where the nurse does it unticks "Prepare patients" for the desk.
- Allergies and alerts are on the banner for everyone who sees the patient. Conditions, medication, histories and clinical documents (clinical, lab result, X-ray, referral) need `emr.view`. Nurses and doctors record the medical background and change allergies; who prepares patients can only add an allergy; alerts are for everyone with `patient.manage`. Reception can scan a clinical paper in, and then no longer sees it.
- A pharmacist sees prescriptions and allergies, not consultation notes, the list of patients or the bills of visits. For a sale, a customer is found by typing at least three characters of the name or number. The pharmacist reads and collects invoices of the pharmacy only, and sees their own takings.
- An owner who is not a practitioner can read clinical records (they are the data controller) but cannot write or sign them.
- Platform admins see no patient data without an approved support-access grant.

## 1.9 Plans

Plan names and prices are a business decision. The structure is fixed:

| Limit | Example: Starter | Example: Clinic | Example: Multi-branch |
|---|---|---|---|
| Branches | 1 | 1 | Many |
| Staff users | 5 | 15 | Per branch |
| Modules | Core, Patients, Appointments, Consultation, Billing | Adds Dental, Inventory, Pharmacy, Portal | All, plus Advanced reports |
| Attendance, Salaries | On request, for one clinic or in a plan | same | same |
| Storage | Small | Medium | Large |

Every plan includes the basic reports of its modules.

Reaching a limit blocks only the action that would exceed it and tells the user why.

## 1.10 Non-functional requirements

| Area | Target |
|---|---|
| Isolation | No cross-tenant read or write, proven by automated tests for every tenant-scoped function |
| Speed | Patient search results in under 300 ms at p95; calendar day view in under 500 ms; pages interactive in under 2 s on a mid-range laptop |
| Availability | 99.5% monthly for v1 |
| Recovery | Daily encrypted backups, point-in-time recovery where the host supports it, restore drill before launch and every quarter |
| Accessibility | WCAG 2.2 AA for the patient portal and staff app |
| Devices | Staff app: desktop and tablet first, usable on phone. Portal: phone first |
| Localisation | Language files from day one, right-to-left ready, branch time zone and tenant currency |
| Audit | Every write audited; clinical reads logged |
| Privacy | Built to common health-privacy principles (least access, purpose limitation, audit, export, retention). Legal compliance for the launch country is confirmed before go-live |
| Interoperability | Entities map cleanly to FHIR resources (Patient, Encounter, Appointment, MedicationRequest) for a later API |

## 1.11 Open decisions

These do not block the build. Defaults are in place.

| Decision | Default until confirmed |
|---|---|
| Launch country and health-data law | Privacy-by-design baseline in [06](06-security-and-quality.md); legal review before go-live |
| Message services | The platform's own email server for every clinic, unless the Super Admin sets another service for it: Brevo, SendGrid, Mailgun, Postmark, Resend or an SMTP server. WhatsApp through Meta or Twilio. SMS is not in v1 |
| Online payment provider | Not in v1. Payments are recorded by staff |
| Diagnosis coding | Free text with optional ICD-10 |
| Medicine master list | Seeded generic list that each clinic edits |
| Hosting region and data residency | One region, chosen with the launch country |
| Plan names and prices | Structure in 1.9; values set in the console |
