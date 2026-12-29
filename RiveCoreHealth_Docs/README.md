# RiveCoreHealth — Clinic Management Platform

RiveCoreHealth is a multi-tenant clinic management platform for dental clinics, general practice clinics and other outpatient specialties. Each clinic gets patient records, appointments, consultations, prescriptions, pharmacy, inventory, billing and a patient portal. The RiveCoreHealth team runs all clinics from one Super Admin console.

This folder is the final reference for building it. Revised 27 December 2026.

## Documents

| # | Document | Read it for |
|---|---|---|
| 1 | [Product Requirements & Scope](01-product-requirements.md) | What is built, for whom, modules, roles, numbered requirements |
| 2 | [Solution Architecture](02-solution-architecture.md) | Decisions with reasons, stack, realms, request flow |
| 3 | [PostgreSQL Data Architecture](03-database-architecture.md) | Schemas, tables, isolation, booking and stock integrity |
| 4 | [Database Functions & API](04-database-functions-and-api.md) | Function checklist, catalogue, error codes, API conventions |
| 5 | [Patient Portal & Online Booking](05-patient-portal.md) | Booking journey, patient sign-in, what patients can see |
| 6 | [Security, Privacy & Quality](06-security-and-quality.md) | Threats, privacy, testing, Definition of Done |
| 7 | [UI/UX & Design System](07-ui-ux-design-system.md) | Principles, navigation, key screens, tokens, components |
| 8 | [Rules](08-engineering-rules.md) | The non-negotiable rules, with IDs |
| 9 | [Delivery Plan](09-delivery-plan.md) | Phases, exit criteria, risks, first ten days |
| 10 | [Workflows & Operational Design](10-workflows-and-operations.md) | State machines, subscription lifecycle, connection loss, import and export, email, devices |
| 11 | [Runbooks](11-runbooks.md) | Install, deploy, go back, backup and restore, stop a clinic, change keys, a data breach |
| 12 | [How It Works](12-how-it-works.md) | The whole product in simple examples, for anyone new |

New here? Read 12 first. To build, start with 1, 8 and 9.

## The product in one picture

```text
                         Super Admin console
        onboard · plans · modules · categories · usage · support access
                                  |
        +-------------------------+-------------------------+
        |                         |                         |
   Dental clinic           General clinic            Skin / eye / ENT …
   (tenant)                (tenant)                  (tenant)
        |
   Branches -> Staff and roles -> Patients
        |
   Appointments -> Visit -> Prescription -> Pharmacy -> Invoice -> Payment
                     |                         |
               Dental chart and plan      Inventory (batches, expiry, purchasing)
        |
   Patient portal: public page, online booking, my records
```

## Confirmed decisions

- **Scope**: outpatient clinics. Hospital inpatient features are out of scope.
- **Tenancy**: a tenant is one clinic business with one or more branches. Patients are shared across a tenant's branches.
- **Categories**: dental, general and other specialties are data packs, with the tooth chart as the one custom tool in v1.
- **Apps**: one Angular app with three route areas (staff `/`, patient portal `/c/:slug`, Super Admin `/platform`) and one Express API in an Nx monorepo.
- **Messages**: email for reminders, invitations and sign-in codes; WhatsApp for patients who agree. Each clinic can have its own service. No SMS.
- **Database**: PostgreSQL, SQL-first. All data access through stored functions; the API role can only execute functions.
- **Isolation**: verified token context, checks in every function, row-level security with composite keys.
- **Infrastructure**: PostgreSQL only at v1 (job rows and a transactional outbox, served by a worker in the API). Redis when there is more than one API instance.
- **Integrity**: signed visits, issued invoices, payments, the stock ledger and the audit log are immutable.
- **Privacy**: platform admins cannot read patient data without a time-limited, audited grant.

## What changed from the earlier baseline

| Area | Before | Now |
|---|---|---|
| Scope | Clinics and hospitals (wards, nursing, emergency, theatre) | Clinics only. Lab and imaging results as documents in v1 |
| Structure | Angular and Express, layout unspecified | Nx monorepo, one Angular app with three route areas, shared Zod contracts |
| Database layout | 14 schemas, direction only | 7 table schemas and 4 function schemas, with roles, RLS and a function checklist |
| Queue and cache | Redis and BullMQ from day one | PostgreSQL only: job rows and an outbox |
| Tests | Jest | Vitest, SQL tests as the API role, Playwright |
| Super Admin | A list of wishes | Numbered requirements, a separate security realm, support-access procedure, verified tenant deletion |
| Clinic categories | A list of specialties | Category packs: templates, services and chart tools as data |
| Inventory and pharmacy | Table names only | Batch and expiry ledger, earliest-expiry dispensing, purchasing, transfers, counter sales, with integrity rules |
| Dental | Three table names | Tooth chart with history, treatment plans from estimate to invoice |
| Roles | A list of job titles | Permission codes and a role matrix with privacy lines |
| UI/UX | One page of portal criteria | A design system document: principles, screens, tokens, components, accessibility |
| Rules | Scattered | One rule book with IDs |
| Roadmap | Ten phase titles | Twelve phases with builds, exit criteria, estimates and risks |

## Before production

This is a build reference, not a legal or clinical certification. Before go-live: confirm the launch country's health-data law, run the penetration test and restore drill, and pilot with real clinics. See [Delivery Plan](09-delivery-plan.md), Phase 11.
