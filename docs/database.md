# Database Specification

Canonical reference for the schema. The Drizzle schema in `src/db/schema/` implements this;
if they disagree, fix one of them in the same change. DDL below is written for readability
(Postgres syntax, abbreviated) — Drizzle is the implementation.

**Legend:** 🟢 MVP (Phase 1) · 🟡 Phase 2 (table designed now, built later) · 🔵 Phase 3

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Primary keys | `id uuid primary key default gen_random_uuid()`. Exception: `audit_logs.id bigint identity`. |
| Tenant column | `tenant_id uuid not null references tenants(id) on delete restrict` on every tenant-owned table, plus `unique (tenant_id, id)`. |
| Cross-row references | **Composite FKs** `(tenant_id, x_id) → x(tenant_id, id)`. A row can never point at another tenant's row. |
| User references | `(tenant_id, user_id) → tenant_memberships(tenant_id, user_id)` — the user must be a member of that tenant. |
| Timestamps | `timestamptz`, UTC. `created_at`/`updated_at default now()`; `updated_at` maintained by trigger `set_updated_at()`. |
| Actors | `created_by`, `updated_by uuid` (user id) on human-edited records. |
| Soft delete | `deleted_at timestamptz` on business records. Hard delete only via retention jobs. |
| Enums | Postgres enums for **code-level** states (e.g. `task_status`). Tenant-configurable lists (stages, sources, lost reasons, document types) are **tables**, never enums. |
| Money | `numeric(14,2)` + `currency char(3)` (ISO 4217). |
| Custom fields | `custom_fields jsonb not null default '{}'` on contacts, organizations, opportunities, products. GIN index. |
| Naming | snake_case tables (plural) and columns. FK columns end in `_id`. Booleans start with `is_`/`has_`. |
| Extensions | `pgcrypto` (gen_random_uuid), `pg_trgm` (fuzzy name match), `citext` (optional), `pg_cron` (scheduled jobs). |

---

## 2. Entity-relationship diagram

```mermaid
erDiagram
    TENANTS ||--o{ TENANT_MEMBERSHIPS : has
    USERS ||--o{ TENANT_MEMBERSHIPS : joins
    ROLES ||--o{ TENANT_MEMBERSHIPS : grants
    ROLES ||--o{ ROLE_PERMISSIONS : contains
    TEAMS ||--o{ TENANT_MEMBERSHIPS : groups

    TENANTS ||--o{ CONTACTS : owns
    TENANTS ||--o{ ORGANIZATIONS : owns
    CONTACTS ||--o{ CONTACT_ORGANIZATIONS : ""
    ORGANIZATIONS ||--o{ CONTACT_ORGANIZATIONS : ""
    ORGANIZATIONS ||--o| PARTNERS : "may be"

    CONTACTS ||--o{ OPPORTUNITIES : has
    PIPELINES ||--o{ PIPELINE_STAGES : orders
    PIPELINES ||--o{ OPPORTUNITIES : contains
    PIPELINE_STAGES ||--o{ OPPORTUNITIES : "current stage"
    OPPORTUNITIES ||--o{ OPPORTUNITY_ITEMS : "applications"
    ORGANIZATIONS ||--o{ OPPORTUNITY_ITEMS : "institution"
    PRODUCTS ||--o{ OPPORTUNITY_ITEMS : "course"
    PIPELINE_STAGES ||--o{ OPPORTUNITY_ITEMS : "item stage"
    OPPORTUNITIES ||--o{ STAGE_HISTORY : records
    OPPORTUNITY_ITEMS ||--o{ STAGE_HISTORY : records
    OPPORTUNITY_ITEMS ||--o{ REVENUE_ENTRIES : "commission (P2)"
    OPPORTUNITIES ||--o{ REVENUE_ENTRIES : "service fee (P2)"
    PARTNERS ||--o{ OPPORTUNITIES : refers
    LEAD_SOURCES ||--o{ OPPORTUNITIES : "source of"
    LEAD_SOURCES ||--o{ CONTACTS : "source of"
    LOST_REASONS ||--o{ OPPORTUNITIES : "lost because"
    PRODUCTS ||--o{ OPPORTUNITIES : "primary product"

    CONTACTS ||--o{ ACTIVITIES : timeline
    OPPORTUNITIES ||--o{ ACTIVITIES : timeline
    CONTACTS ||--o{ TASKS : ""
    OPPORTUNITIES ||--o{ TASKS : ""

    DOCUMENT_TYPES ||--o{ DOCUMENT_REQUIREMENTS : templates
    OPPORTUNITIES ||--o{ DOCUMENT_REQUIREMENTS : checklist
    DOCUMENT_REQUIREMENTS ||--o{ DOCUMENTS : "satisfied by"
    CONTACTS ||--o{ DOCUMENTS : files

    TENANTS ||--o{ CUSTOM_FIELD_DEFINITIONS : configures
    TENANTS ||--o{ AUDIT_LOGS : records
    USERS ||--o{ NOTIFICATIONS : receives
```

---

## 3. Tenancy, identity & access 🟢

### tenants
Not tenant-owned (it *is* the tenant). Created by the platform owner from `/platform` (ADR-029) — see `onboarding.md`.
```sql
id               uuid pk
name             text not null
slug             text not null unique          -- the workspace address: /w/{slug} (ADR-113)
status           tenant_status not null default 'trialing'  -- trialing | active | past_due | suspended | cancelled
industry         text                           -- chosen at sign-up; picks the starting template
template_code    text                           -- template applied, e.g. 'education_agency@1'
onboarding       jsonb not null default '{}'    -- setup checklist state: {checklistHiddenAt?}
logo_path        text                           -- '{id}/logo-{32 hex}.{png|jpg|webp}' in bucket 'branding'
primary_color    text                           -- '#0f766e'; lower-case 6-digit hex or null
timezone         text not null default 'UTC'    -- IANA, e.g. 'Australia/Sydney'
default_currency char(3) not null default 'USD'
default_country  char(2)                        -- ISO 3166; phone number parsing default
locale           text not null default 'en'
labels           jsonb not null default '{}'    -- see §9
settings         jsonb not null default '{}'    -- see §9
created_at, updated_at
```

**Added by ADR-029:** `tenants.features text[] not null default '{}'` holds the feature keys
switched on for the business: since ADR-118 (0124) these are sub-module keys (`contacts`,
`leads`, `pipeline`, `orders`, …). The old `crm`, `purchasing` and `staff` keys are left on
existing businesses for one release and ignored by the code. `tenant_memberships.is_support boolean not null default false`
marks a platform owner's temporary seat. Leaving switches it to `deactivated` rather than
deleting it, so what they touched keeps a valid owner; it is switched back on if they return (0061).

**Added by ADR-047:** who the business is, recorded by the platform owner at onboarding and
written only by `src/modules/platform/service.ts` (the business's admin reads them but has no
way to change them; `tenants` is read-only to `authenticated`):
```sql
legal_name            text   -- registered name, when it differs from name
business_number       text   -- ABN, check digit validated, stored as '51 824 753 556'
primary_contact_name  text
primary_contact_email text
primary_contact_phone text
```
`status` gains `awaiting_agreement`: a business onboarded by the platform owner whose admin has
not yet accepted the service agreement. Its own people are shut out (as for `suspended`); a
support seat is not. Migration 0048 moved any `settings.business.legalName` / `businessNumber`
into these columns and removed them from `settings`. `app.my_context` also returns
`tenant_legal_name` and `tenant_business_number`.

**Added by ADR-113 (0113, 0114):** `seat_limit integer` (null = unlimited, else 1–10000), set
only by the platform owner (`setBusinessSeatLimit`). Checks: `tenants_seat_limit_range`,
`tenants_primary_color_hex` (`^#[0-9a-f]{6}$`), `tenants_logo_path_own` (the path must sit in the
row's own id folder and match the logo name shape) and `tenants_onboarding_object` (a JSON object
of at most 4 KB). Sessions get `update (logo_path, primary_color, onboarding)`, still under the
`tenant_settings` policy (`settings.manage`); `seat_limit` is never granted. The private
`branding` bucket (1 MB, png/jpeg/webp, no storage policies) holds logos, written only by
`src/modules/settings/branding.ts`. Trigger `tenant_memberships_seats` (before insert, or update
of `status` / `is_support`) runs `app.tenant_memberships_seats()`: it skips support seats and
rows that are not `active`/`invited` or already counted, takes
`pg_advisory_xact_lock(hashtextextended('seats:' || tenant_id, 0))`, and raises
`seat_limit_reached` (23514) when the other counted memberships already reach the limit.

**Added by ADR-131 (0132, 0133):** `minimum_user_age integer not null default 16`: how old a person
must be to use the business's workspace. Check `tenants_minimum_user_age_range` keeps it between 16
and 99. Set only by the platform owner, when onboarding or from the business's console page
(`setBusinessMinimumAge`); sessions get no update grant on it.

### users
Global application profile, 1:1 with `auth.users`. **Not** tenant-owned (a user can belong
to several tenants — needed for resellers, partner staff, and our own support access).
```sql
id          uuid pk references auth.users(id) on delete cascade
email       text not null
full_name   text not null
avatar_path text
phone       text
created_at, updated_at
```
Created by a trigger on `auth.users` insert (or by the invite action).

RLS: a person reads themselves and colleagues with an **active** membership in the active tenant
(`users_read_colleagues`), and edits only themselves, with a tenant open (`users_update_self`; ADR-143,
migration 0145). `app.keep_login_email` on `auth.users` refuses a changed email from the sign-in service.
`app.members_with_two_step()` (migration 0146) lists who in the active tenant has two-step sign-in on, for `users.manage`.
`app.second_step_done()` (migration 0147) keeps the live inbox channels shut to a session that still owes its code. People with `users.manage` also read every member of the active
tenant whatever their status (`users_read_managed`, migration 0025), so a deactivated login can
be switched back on.

### user_birth_dates 🟢 (not tenant data; ADR-131, 0132)
The date of birth a person gave when first signing in. Kept apart from `users` because colleagues
can read that table.
```sql
user_id       uuid pk references users(id) on delete cascade
date_of_birth date not null
created_at    timestamptz not null default now()
```
RLS: a person reads their own row (`user_birth_dates_read_own`); nobody inserts, updates or deletes
through a session. `app.declare_date_of_birth` writes the first answer and later ones change
nothing. Only the platform owner can remove a mistaken one, so the person is asked again. The audit
log records that an answer was given and whether it was old enough, never the date.

### tenant_memberships
```sql
id           uuid pk
tenant_id    uuid not null
user_id      uuid not null references users(id)
role_id      uuid not null            -- (tenant_id, role_id) → roles
team_id      uuid                     -- (tenant_id, team_id) → teams; the business's first team by default (ADR-048)
status       membership_status not null default 'invited'  -- invited | active | deactivated
job_title    text
invited_by   uuid
last_seen_at timestamptz
created_at, updated_at
unique (tenant_id, user_id)
index (user_id) where status = 'active'
```
Deactivating a membership keeps all their records (owner stays for history); reassign via bulk action.
Everyone added to a business, by an admin or on accepting an offer, joins the team made when the
business was created, so a Manager's `team` scope covers them; migration 0050 put existing
team-less members (support seats excepted) into it.

### invitations 🟢 (designed, not built — staff are added directly, see ADR-031)
```sql
id, tenant_id,
email        text not null            -- lowercased
role_id      uuid not null            -- (tenant_id, role_id) → roles
team_id      uuid
token_hash   text not null            -- sha256 of a 32-byte random token; the raw token only ever
                                      -- exists in the emailed link
expires_at   timestamptz not null     -- created_at + 7 days
invited_by   uuid not null
accepted_at, revoked_at timestamptz
accepted_user_id uuid
sent_count   int not null default 1
last_sent_at timestamptz not null default now()
created_at
unique (tenant_id, email) where accepted_at is null and revoked_at is null
index (token_hash)
```
Single use. Accepting creates/activates the membership in the same transaction and writes an audit row.

### tenant_subscriptions 🟢 (unused while billing is manual, ADR-057)
Businesses pay the platform owner directly and access is switched with `tenants.status`. The row
provisioning writes is kept for if online payment comes back.
```sql
id, tenant_id unique,
plan_code            text not null default 'trial'   -- trial | starter | team | business
status               text not null                    -- trialing | active | past_due | canceled
seats                int not null default 1           -- paid seats; active memberships must not exceed
stripe_customer_id, stripe_subscription_id text
trial_ends_at, current_period_end, cancel_at, canceled_at timestamptz
created_at, updated_at
```
Entitlements (seat limits, feature flags, storage) are a **code table** keyed by `plan_code`,
checked server-side before invites, feature use and uploads.

### teams
```sql
id, tenant_id, name text not null,
manager_user_id uuid,                 -- (tenant_id, manager_user_id) → tenant_memberships
created_at, updated_at
unique (tenant_id, name)
```
A manager's `team` scope = records owned by members of teams they manage **plus** their own team.

### roles
```sql
id, tenant_id,
key         text not null      -- 'owner', 'manager', 'consultant', 'ops' (stable, used in seeds/tests)
name        text not null      -- display, editable
description text
is_system   boolean not null default false   -- owner role: cannot delete, cannot remove users.manage
created_at, updated_at
unique (tenant_id, key)
```

### role_permissions
The permission **catalog lives in code** (`src/lib/permissions/catalog.ts`), versioned with
the features that check it. The DB stores only grants.
```sql
tenant_id  uuid not null
role_id    uuid not null          -- (tenant_id, role_id) → roles on delete cascade
permission text not null          -- e.g. 'opportunities.view'; validated against catalog
scope      permission_scope       -- own | team | all; null for non-record permissions
primary key (role_id, permission)
```
Trigger `role_permissions_admin_only` refuses `audit.view` for any role whose key is not `owner`,
and `roles_owner_key_fixed` keeps a role's key from changing to or from `owner` (ADR-119, 0125).

---

## 4. CRM core 🟢

### lead_sources
```sql
id, tenant_id, name text not null,
type       lead_source_type not null   -- manual | web_form | social | referral | partner | walk_in | import | api | other
is_active  boolean not null default true,
position   int not null default 0,
created_at, updated_at
unique (tenant_id, name)
```
`type = 'partner'` makes `partner_id` required on opportunities created with this source.

### contacts
Built in milestone 6 (migrations `0004`–`0005`) without `partner_id` and
`referred_by_contact_id`; those columns arrive with the `partners` table (milestone 8).
`phone_e164` is filled by `src/lib/normalize.ts` from the tenant's default country.
```sql
id, tenant_id,
first_name        text not null
last_name         text
full_name         text generated always as (trim(first_name || ' ' || coalesce(last_name,''))) stored
email             text
email_normalized  text        -- lower(trim(email)); set in service layer
phone             text        -- as entered
phone_e164        text        -- normalized with libphonenumber-js using tenant.default_country
alt_phone         text
date_of_birth     date        -- sensitive: requires contacts.view_sensitive
gender            text
address_line, city, region    text
country           char(2)
status            contact_status not null default 'active'   -- active | inactive | do_not_contact
owner_user_id     uuid        -- (tenant_id, owner_user_id) → tenant_memberships(tenant_id, user_id)
source_id         uuid        -- (tenant_id, source_id) → lead_sources
partner_id        uuid        -- (tenant_id, partner_id) → partners; referring partner
referred_by_contact_id uuid   -- (tenant_id, …) → contacts; individual referrals
marketing_consent boolean not null default false
consent_updated_at timestamptz
custom_fields     jsonb not null default '{}'
last_activity_at  timestamptz
search            tsvector generated always as (
                    to_tsvector('simple', coalesce(first_name,'') || ' ' || coalesce(last_name,'') || ' ' ||
                    coalesce(email,'') || ' ' || coalesce(phone,''))) stored
created_at, updated_at, created_by, updated_by, deleted_at

index (tenant_id, owner_user_id) where deleted_at is null
index (tenant_id, email_normalized) where deleted_at is null and email_normalized is not null
index (tenant_id, phone_e164)       where deleted_at is null and phone_e164 is not null
index using gin (search)
index using gin (full_name gin_trgm_ops)
index using gin (custom_fields jsonb_path_ops)
```
No unique constraint on email/phone: siblings and parents share them. Duplicate handling is
a service-layer warning (§10).

### organizations
```sql
id, tenant_id, name text not null,
type          text        -- tenant-configurable via settings.organization_types: 'institution', 'agency', 'company'…
email, phone, website text,
address_line, city, region text, country char(2),
owner_user_id uuid,
custom_fields jsonb not null default '{}',
created_at, updated_at, created_by, updated_by, deleted_at
index (tenant_id, name) ; gin trgm on name
```

### contact_organizations
```sql
id, tenant_id, contact_id, organization_id,
relationship text not null   -- 'student_of', 'employee', 'guardian_at'… free text in MVP
is_primary   boolean not null default false
created_at
unique (tenant_id, contact_id, organization_id, relationship)
```

### products
```sql
id, tenant_id, name text not null, code text, description text,
type     text not null default 'service'   -- tenant-defined: education seeds 'service' (fee packages) and 'course'
category text, organization_id uuid,        -- e.g. the institution offering the course
level    text,                              -- e.g. 'Bachelor', 'Master', 'Diploma' (courses)
default_price numeric(14,2), currency char(3),
is_active boolean not null default true,
custom_fields jsonb not null default '{}',
created_at, updated_at, deleted_at
unique (tenant_id, code)
```

### pipelines
```sql
id, tenant_id, name text not null, description text,
object_type      pipeline_object not null default 'opportunity'   -- opportunity | opportunity_item; fixed once created
item_pipeline_id uuid        -- opportunity pipelines only: the item pipeline its items use (e.g. 'Applications');
                             -- null = the default item pipeline. (tenant_id, item_pipeline_id) → pipelines
is_default boolean not null default false,
is_active  boolean not null default true,
position   int not null default 0,
created_at, updated_at
unique (tenant_id, object_type) where is_default      -- one default per object type
```
Opportunities and items reuse the same pipeline/stage tables, stage editor UI, and history.

### pipeline_stages
```sql
id, tenant_id, pipeline_id,               -- (tenant_id, pipeline_id) → pipelines
name             text not null
position         int not null
category         stage_category not null default 'open'   -- open | won | lost
probability      smallint check (probability between 0 and 100)
color            text
stale_after_days int                      -- overrides tenant default for "stuck" detection
advances_parent_to_stage_id uuid          -- item stages only: entering this stage moves the parent
                                          -- opportunity forward to that stage (never backwards, never
                                          -- to a lost stage). (tenant_id, …) → pipeline_stages
is_active        boolean not null default true
created_at, updated_at
unique (pipeline_id, position) deferrable initially deferred   -- allows reorder in one tx
```
Rules: each pipeline has at least one `open`, one `won`, and one `lost` stage. A stage with
opportunities cannot be deleted — deactivate it and move its opportunities first.

### lost_reasons
```sql
id, tenant_id, name text not null, is_active boolean default true, position int,
created_at, updated_at
unique (tenant_id, name)
```

### opportunities
```sql
id, tenant_id,
contact_id          uuid not null     -- (tenant_id, contact_id) → contacts
organization_id     uuid              -- B2B account, if any
name                text not null     -- 'Master of Business Analytics — Australia, Feb 2027'
pipeline_id         uuid not null
stage_id            uuid not null     -- (tenant_id, stage_id) → pipeline_stages; must belong to pipeline_id
status              opportunity_status not null default 'open'   -- open | won | lost (mirrors stage.category)
owner_user_id       uuid              -- null = unassigned queue
source_id           uuid
partner_id          uuid              -- referral partner (resale/B2B model)
partner_reference   text              -- the partner's own reference number
product_id          uuid              -- primary product, e.g. the service package sold
amount              numeric(14,2)     -- direct value: education = service fee charged to the student
currency            char(3)           -- item revenue (commissions) lives on opportunity_items
expected_close_date date
stage_entered_at    timestamptz not null default now()
closed_at           timestamptz
lost_reason_id      uuid
lost_reason_note    text
last_activity_at    timestamptz
next_task_due_at    timestamptz       -- denormalized: earliest open task; drives "no next step" report
custom_fields       jsonb not null default '{}'
created_at, updated_at, created_by, updated_by, deleted_at

check (status <> 'lost' or lost_reason_id is not null)
index (tenant_id, pipeline_id, stage_id) where deleted_at is null   -- board
index (tenant_id, owner_user_id, status) where deleted_at is null   -- my pipeline
index (tenant_id, partner_id) where partner_id is not null
index (tenant_id, source_id, created_at)
index (tenant_id, status, last_activity_at)                         -- stale detection
index (tenant_id, contact_id)
index using gin (custom_fields jsonb_path_ops)
index using gin (name gin_trgm_ops) where deleted_at is null      -- command bar (ADR-115, 0117)
```
Board ordering: by `last_activity_at desc` within a stage (no manual card ordering in MVP).

### opportunity_items 🟢 (milestone 8, migration `0066`)
Applications (education), offers (real estate), submissions (recruitment). One opportunity
has many; each has its own stage in an `opportunity_item` pipeline and its own revenue.
`product_id` is not built: there is no products table yet, so the course is the free-text title
plus custom fields.
```sql
id, tenant_id,
opportunity_id      uuid not null     -- (tenant_id, opportunity_id) → opportunities
organization_id     uuid not null     -- the institution / counterparty
title               text not null     -- 1–200: 'Master of Data Science — Feb 2027'
pipeline_id         uuid not null     -- an object_type='opportunity_item' pipeline
stage_id            uuid not null
status              opportunity_status not null default 'open'   -- mirrors stage.category
stage_entered_at    timestamptz not null default now()
closed_at           timestamptz
lost_reason_id      uuid
lost_reason_note    text              -- ≤ 1000
external_reference  text              -- ≤ 100: institution's application ID / student ID
base_amount         numeric(14,2)     -- education: tuition fee the commission is based on
revenue_rate        numeric(7,4)      -- education: commission % (e.g. 15.0000)
expected_revenue    numeric(14,2)     -- defaults to base_amount × rate / 100; editable (bonuses, flat fees)
currency            char(3)           -- institution's currency (AUD, GBP, CAD…)
owner_user_id       uuid              -- defaults to opportunity owner; ops staff may own processing
custom_fields       jsonb not null default '{}'   -- intake, campus, onshore/offshore, CRICOS code…
position            int not null default 0        -- student's preference order
created_at, updated_at, created_by, updated_by, deleted_at

check (status <> 'lost' or lost_reason_id is not null)
check (base_amount ≥ 0, expected_revenue ≥ 0, revenue_rate between 0 and 100)
check (no money without a currency)
index (tenant_id, opportunity_id) where deleted_at is null
index (tenant_id, organization_id, status)          -- organization page, offer-rate reports
index (tenant_id, pipeline_id, stage_id) where deleted_at is null
```
Access follows the parent opportunity (see `permissions.md`). RLS: the standard
`tenant_isolation` policy and the restrictive `feature_switch` policy for its sub-module (ADR-118). Grants: select,
insert, update (soft delete, no delete grant). Composite FKs to opportunities, organizations,
pipelines, pipeline_stages, lost_reasons and memberships (owner). The GIN index on
`custom_fields` waits for a query that searches it.

### stage_history
Built in `0007`–`0008`; `opportunity_item_id` added in `0066` with opportunity items. Every read
of an opportunity's own history filters `opportunity_item_id is null`.
One row per **visit** to a stage, for opportunities and items. Powers time-in-stage, funnel
conversion, velocity, and offer-rate reports.
```sql
id, tenant_id,
opportunity_id      uuid not null
opportunity_item_id uuid              -- null = the opportunity's own stage; set = that item's stage
stage_id     uuid not null
entered_at   timestamptz not null
exited_at    timestamptz                 -- null = current stage
entered_by   uuid                        -- user id; null = system/automation
duration     interval generated always as (exited_at - entered_at) stored
index (tenant_id, opportunity_id, entered_at)
index (tenant_id, opportunity_item_id, entered_at) where opportunity_item_id is not null
index (tenant_id, stage_id, entered_at)
unique (opportunity_id)      where exited_at is null and opportunity_item_id is null   -- one open visit
unique (opportunity_item_id) where exited_at is null and opportunity_item_id is not null
-- (tenant_id, opportunity_item_id) → opportunity_items on delete cascade
```
Written only by the `moveStage()` / `moveItemStage()` services, in the same transaction as the stage update.

---

## 4a. Lead management 🟢

Migrations `0055`–`0058` (docs/leads.md, ADR-051). Every table below has `tenant_id`, the
standard `tenant_isolation` policy and a restrictive `feature_switch` policy for its sub-module (ADR-118); grants
are explicit. Lists are switched off (`is_active`), never deleted.

### Columns added to existing tables
```sql
contacts:
  lead_type lead_type                      -- b2b | b2c; null for a plain contact
  lead_status_id uuid                      -- (tenant_id, …) → lead_statuses; set ⇔ the contact is a lead
  lead_status_changed_at timestamptz, lead_reason_id uuid, lead_reason_note text
  sub_source_id uuid                       -- (tenant_id, source_id, sub_source_id) → lead_sub_sources
  campaign_name text, utm jsonb, import_batch_id uuid
  job_title, company_name, company_website, company_size, industry, linkedin_url,
  language, interest text
  originator_user_id uuid                  -- the SDR/BDR, kept after handover
  assigned_at, first_contacted_at timestamptz
  handover_to_user_id uuid, handover_at, handover_due_at, handover_meeting_at timestamptz,
  handover_summary text
  rejected_reason_id uuid, rejected_note text, rejected_at timestamptz, rejected_by uuid
  converted_at timestamptz
  do_not_email, do_not_call boolean not null default false, consent_source text
  anonymized_at timestamptz                -- erased on request (docs/leads.md §6.5)
  index (tenant_id, lead_status_id, created_at desc) where deleted_at is null and lead_status_id is not null
  index (tenant_id, handover_to_user_id) …
organizations: domain, industry, company_size, linkedin_url text
pipelines: lead_type lead_type             -- the default pipeline for that workflow
pipeline_stages: owner_user_id, owner_team_id uuid (at most one), on_enter text (notify | reassign | task),
  last_assigned_user_id uuid, required_fields text[], checklist jsonb, requires_approval boolean
opportunities: sub_source_id, originator_user_id uuid, product text, probability int (0–100),
  next_step text (≤300), checklist_state jsonb
tasks: sequence_enrollment_id uuid
activity_type += status_changed, assigned, handover, handover_accepted, handover_rejected,
  converted, merged, approval, enquiry
```

### lead_sub_sources
```sql
id, tenant_id, source_id uuid not null, name text not null, is_active, position, created_at, updated_at
unique (tenant_id, source_id, id)          -- target of contacts' composite FK
```

### lead_statuses
```sql
id, tenant_id, name text not null,
kind lead_status_kind not null             -- new | working | pending_acceptance | returned | converted | closed
lead_type lead_type                        -- null = both workflows
requires_reason boolean, is_system boolean, color text, is_active, position, created_at, updated_at
unique index (tenant_id, kind, lead_type) nulls not distinct where is_system
```

### lead_reasons
```sql
id, tenant_id, kind lead_reason_kind not null   -- disqualify | reject
name text not null, is_active, position, created_at, updated_at
```

### custom_field_definitions
```sql
id, tenant_id, entity_type custom_entity not null   -- contact | organization | opportunity | opportunity_item
key text not null                          -- ^[a-z][a-z0-9_]{0,39}$, immutable
label text (1–60), description text,
field_type custom_field_type not null      -- text | textarea | number | date | boolean | select | multi_select | email | phone | url
options jsonb (choices), is_required, is_active, show_in_list, position, created_at, updated_at
unique (tenant_id, entity_type, key)
```
Values live in the entity's `custom_fields` jsonb, validated by `cleanCustomFields`.

### import_batches
```sql
id, tenant_id, file_name text not null, source_id, sub_source_id uuid, campaign_name text,
lead_type lead_type, duplicate_strategy text not null   -- skip | merge | create
row_count, created_count, merged_count, skipped_count, duplicate_created_count, error_count int
report jsonb not null                      -- {asLeads, assignment, rows: [{row, outcome, reason?, contactId?}]}
created_by uuid, created_at, completed_at timestamptz
```
Only its creator adds rows to a batch, until `completed_at` is set.

### contact_links (households and groups)
```sql
id, tenant_id, contact_id, related_contact_id uuid not null, relationship text not null, created_by, created_at
unique (tenant_id, contact_id, related_contact_id)
```

### opportunity_contacts (contact roles)
```sql
id, tenant_id, opportunity_id, contact_id uuid not null, role text not null, created_by, created_at
unique (tenant_id, opportunity_id, contact_id)
```

### stage_approvals
```sql
id, tenant_id, opportunity_id, stage_id uuid not null,
status text not null                       -- pending | approved | declined | withdrawn
note text, requested_by uuid not null, requested_at, decided_by uuid, decided_at, decision_note text
unique index (tenant_id, opportunity_id) where status = 'pending'
```

### routing_rules
```sql
id, tenant_id, name text, stage text not null        -- intake | handover
lead_type lead_type, conditions jsonb not null       -- {sourceIds, subSourceIds, countries, regions, industries, companySizes, languages, interests}
method text not null                                 -- round_robin | least_loaded
user_ids uuid[] not null, team_id uuid, last_assigned_user_id uuid, position, is_active, created_at, updated_at
```

### email_templates, sequences, sequence_enrollments
```sql
email_templates: id, tenant_id, name (1–80), subject (1–200), body (1–20000), is_active, created_by, created_at, updated_at
sequences: id, tenant_id, name, description, steps jsonb not null   -- [{id, day, type, title, templateId}]
  is_active, created_by, created_at, updated_at
sequence_enrollments: id, tenant_id, sequence_id, contact_id, assigned_to uuid not null,
  status text not null (active | completed | stopped), enrolled_by, enrolled_at, ended_at
  unique index (tenant_id, sequence_id, contact_id) where status = 'active'
```

### web_forms
```sql
id, tenant_id, name (1–80), public_key text not null unique   -- the form's address; unguessable
source_id uuid not null, sub_source_id uuid, lead_type lead_type not null,
thank_you_message text, heading (≤120), intro (≤1000), submit_label (≤40),
fields jsonb not null default '[]'          -- the questions the admin built, in order (≤30):
                                            -- [{id, target, label, required, help}]
ask_company, ask_message, ask_consent boolean -- kept in step with `fields` for older readers
is_active boolean                           -- false = draft; a new form starts as a draft
published_at timestamptz, created_by, created_at, updated_at
```
`target` is a standard contact field (`firstName`, `email`, `companyName`, `message`, `consent`,
…) or `custom.<key>`, one of the business's own active contact fields. The service checks that a
form asks for a required first name and a required email or phone, and that every `custom.` key
is an active contact field of the same business, on save and again on publish
(`src/modules/leads/form-fields.ts`).

### lead_intake_events
```sql
id, tenant_id, channel text not null, web_form_id uuid, payload jsonb not null,
status text not null                       -- received | created | matched | failed
contact_id uuid, error text, received_at, processed_at
```
Written only by the public form endpoint's privileged connection; `authenticated` may only read.

### notifications
```sql
id, tenant_id, user_id uuid not null, type text not null, title text not null, body text, url text,
dedupe_key text, email_wanted boolean not null default false, emailed_at, read_at, created_at
unique (tenant_id, user_id, dedupe_key)
```
RLS: a person reads and marks read only their own; anyone in the business may insert (a notice
for a colleague) but not as already read or emailed; only `read_at` is updatable.

### Functions
- `app.find_company_contact_duplicates(company, full_name, exclude_id)` — duplicate search on a
  similar name at the same company (security definer, active tenant only).
- `app.merge_contact_references(keep, drop)` — moves everything that points at a contact; checks
  `contacts.merge` in the active business itself (docs/leads.md §3.4).
- `app.erase_contact_traces(contact)` — clears website submissions, ticket and review contact
  details, linked social conversations' inbound messages and the customer's name and picture,
  and audit values for an erased person; checks `contacts.anonymize` (§6.5, ADR-065).
- `app.contacts_merged_into(contact)` — ids of every contact merged into this one, in turn,
  from the merge entries in `audit_logs`, so erasure reaches them without `audit.view`; checks
  `contacts.anonymize` (ADR-063).
- `app.sweep_lead_alerts(tenant)` — writes the SLA alerts (§6.4). Not granted to `authenticated`;
  run by the server for the scheduler and for a signed-in member's own business.

## 5. Activities & tasks 🟢

### activities
Built in `0007` without `opportunity_item_id`, `outcome` values free text; the system types used so far are
`stage_changed | owner_changed | created | task_completed | imported | document` (`document`,
migration `0104`: a checklist file uploaded, or a requirement verified, rejected, waived or reopened;
the subject names the document type, never the file).
Immutable-ish history (edit allowed to author within 24h; always audited).
```sql
id, tenant_id,
type             activity_type not null
  -- interactions: call | email | meeting | message | note
  -- system:       stage_changed | owner_changed | created | document |
  --               task_completed | imported | merged
channel          text          -- for type=message: 'whatsapp' | 'viber' | 'messenger' | 'sms' …
direction        activity_direction   -- inbound | outbound; null for notes/system
subject          text
body             text
outcome          text          -- calls: 'connected', 'no_answer', 'left_voicemail'…
duration_seconds int
occurred_at      timestamptz not null default now()
contact_id       uuid
opportunity_id   uuid
opportunity_item_id uuid       -- e.g. "emailed the university about this application"
organization_id  uuid
task_id          uuid          -- the task this completed, if any
actor_user_id    uuid          -- who did it; null for system
metadata         jsonb not null default '{}'   -- system events: {from_stage_id, to_stage_id} etc.
external_id      text          -- email message-id etc.; unique per tenant when set
created_at, updated_at, created_by, deleted_at

check (num_nonnulls(contact_id, opportunity_id, organization_id) >= 1)
index (tenant_id, contact_id, occurred_at desc)
index (tenant_id, opportunity_id, occurred_at desc)
index (tenant_id, actor_user_id, occurred_at desc)   -- activity-per-consultant reports
unique (tenant_id, external_id) where external_id is not null
```
Logging an interaction updates `last_activity_at` on the contact and opportunity (service layer).
System events do **not** update `last_activity_at` (moving a card isn't talking to the student).

### tasks
```sql
id, tenant_id,
title        text not null
description  text
type         task_type not null default 'follow_up'   -- call | email | meeting | follow_up | document | other
status       task_status not null default 'open'      -- open | completed | cancelled
priority     task_priority not null default 'normal'  -- low | normal | high
due_at       timestamptz
remind_at    timestamptz
assigned_to  uuid not null     -- (tenant_id, assigned_to) → tenant_memberships
contact_id, opportunity_id, opportunity_item_id  uuid
completed_at timestamptz
completed_by uuid
created_at, updated_at, created_by, updated_by, deleted_at

index (tenant_id, assigned_to, status, due_at) where deleted_at is null   -- My Day
index (tenant_id, opportunity_id) where status = 'open'
index (status, remind_at) where status = 'open' and remind_at is not null  -- cron
index using gin (title gin_trgm_ops) where deleted_at is null     -- command bar (ADR-115, 0117)
```
Overdue is computed (`status = 'open' and due_at < now()`), never stored.

---

## 6. Documents 🟢 (milestone 10, migrations `0103`–`0109`, ADR-106)

Files are kept in the private `documents` bucket under
`{tenant_id}/contacts/{contact_id}/{uuid}.{ext}`, a path the server chooses. Every table below has
the `tenant_isolation` policy and the restrictive `feature_switch` policy for its sub-module (ADR-118).

### document_types
```sql
id, tenant_id, name text not null,         -- 1..120 characters
description  text                           -- ≤ 500
level        document_level not null default 'contact'
             -- contact:     collected once per person and reused by every opportunity
             -- opportunity: once per opportunity (a signed agreement)
             -- item:        once per item (an order confirmation)
pipeline_id  uuid          -- an opportunity pipeline; null = every pipeline
is_required  boolean not null default false   -- added to the checklist automatically
is_sensitive boolean not null default true    -- download needs documents.download
position int, is_active boolean default true,
created_at, updated_at
unique (tenant_id, name)
```
Read: anyone in the business. Insert/update: `settings.manage`, on the listed columns only. A
type's level cannot change once a checklist uses it (`CONFLICT`); names are unique ignoring case.

### document_requirements (the checklist)
```sql
id, tenant_id, document_type_id,
contact_id          uuid not null
opportunity_id      uuid          -- set for opportunity- and item-level types
opportunity_item_id uuid          -- set for item-level types (check: needs opportunity_id)
status       document_status not null default 'pending'  -- pending | received | verified | rejected | waived
expires_on   date
due_date     date
notes        text                 -- ≤ 2000
rejection_reason text             -- set exactly when status = 'rejected' (check)
verified_by  uuid, verified_at timestamptz   -- who decided (verified, rejected or waived) and when
created_by, updated_by uuid,
created_at, updated_at
unique (tenant_id, document_type_id, contact_id, opportunity_id, opportunity_item_id) nulls not distinct
index (tenant_id, contact_id) ; index (tenant_id, opportunity_id) ; index (tenant_id, expires_on)
```
The checklist on an opportunity is its contact's contact-level requirements, plus its own
opportunity-level ones, plus those of its live items. A contact-level document verified once
counts on every opportunity of that contact.

Trigger `app.document_requirements_guard()` (before insert or update):
- the level of the row must match its type, and an item must belong to its opportunity;
- a signed-in person moving the status to or from `verified`, `rejected` or `waived` needs
  `documents.verify` (so inserting a decided row is refused too);
- `verified` needs a live file;
- it clears `rejection_reason` unless the status is `rejected`, and stamps `verified_by` /
  `verified_at` on a decision (clearing them when the row returns to pending or received).

Read: `documents.view`. Insert: `documents.upload`. Update: `documents.upload` or
`documents.verify`, on `status`, `expires_on`, `due_date`, `notes`, `rejection_reason`,
`updated_by` only.

### documents (files)
```sql
id, tenant_id,
contact_id      uuid not null
opportunity_id  uuid
opportunity_item_id uuid
requirement_id  uuid
document_type_id uuid
file_name       text not null     -- original name, display only, ≤ 255
storage_path    text not null unique   -- server-generated, see above
mime_type       text not null     -- pdf, jpeg, png, webp, heic, docx (check)
size_bytes      bigint not null   -- 1 .. 15 MB (check)
sha256          text
uploaded_by     uuid              -- null only for a customer's upload through a link (`0107`)
document_request_id uuid          -- fk (tenant_id, document_request_id) -> document_requests
created_at, deleted_at, deleted_by   -- both set or both null
check (uploaded_by is not null or document_request_id is not null)
index (tenant_id, contact_id) ; index (tenant_id, opportunity_id) ; index (requirement_id)
```
Trigger `app.documents_guard()`: a file linked to a requirement must belong to the same contact
and type; a removed file cannot be brought back, and `deleted_by` is stamped by the database.
Read: `documents.view`. Insert: `documents.upload`, `uploaded_by = auth.uid()`, not deleted, and a
path under the contact's own folder; a restrictive policy keeps `document_request_id` null, so only
the link's own code (`documents/public.ts`, privileged connection) writes a customer's file.
Update (removing): `documents.delete`, on `deleted_at` and `deleted_by` only.

### document_requests and document_request_items (customer upload links) 🟢 (migrations `0107`–`0109`)
```sql
document_requests:
id, tenant_id,
contact_id      uuid not null     -- fk (tenant_id, contact_id) -> contacts
opportunity_id  uuid              -- the opportunity it was sent from, if any
token_hash      text not null unique   -- sha256 of the link's secret; never granted to sessions
expires_at      timestamptz not null   -- 7, 14 or 30 days after sending
message         text              -- shown to the customer; cleared on erasure
emailed         boolean not null default false  -- set only by app.mark_document_request_emailed
last_upload_at, revoked_at, revoked_by
created_by      uuid not null, created_at
index (tenant_id, contact_id)

document_request_items:
id, tenant_id,
request_id      uuid not null     -- fk (tenant_id, request_id) -> document_requests
requirement_id  uuid not null     -- fk (tenant_id, requirement_id) -> document_requirements
unique (tenant_id, request_id, requirement_id) ; index (tenant_id, requirement_id)
```
A link a customer uses to upload requested documents without an account (ADR-106 §16). It is live
while not revoked or expired, the business is open with `contacts` on (ADR-118), the person is not removed or
erased, and the opportunity it came from (if any) is open and not removed. Read: `documents.view`.
Insert: `documents.upload`, in the sender's own name, unrevoked and unused, created now; the whole
row is granted because Drizzle writes `default` into columns it is not given (`0108`). Update:
`revoked_at`, `revoked_by` only, by `documents.upload`, in their own name. Sessions are granted
every column of `document_requests` for reading except `token_hash`. A request is saved with
`emailed` false and committed before the email goes out; `app.mark_document_request_emailed`
(security definer, `documents.upload`, `0109`) then sets it, only on the caller's own unrevoked
request. Items: read with `documents.view`; insert with `documents.upload`, only into the
inserter's own unrevoked request and only for a requirement of that request's person (`0109`); no
updates or deletes. Both have the
`feature_switch` policy for its sub-module (ADR-118). Merging people moves items onto the surviving requirement and
the requests onto the kept person; erasing a person closes their links and clears the messages.

### pipeline_stage_documents (stage gates) 🟢 (migration `0106`)
```sql
id, tenant_id,
stage_id          uuid not null   -- fk (tenant_id, stage_id) -> pipeline_stages, on delete cascade
document_type_id  uuid not null   -- fk (tenant_id, document_type_id) -> document_types
created_at
unique (tenant_id, stage_id, document_type_id) ; index (tenant_id, document_type_id)
```
The documents an opportunity must have verified or waived before it enters the stage, checked
with the stage's required fields on every forward move and when an opportunity is opened in a
later stage. Contact-level types are looked for on the opportunity's person (so one verified on
another opportunity counts), opportunity-level ones on the opportunity, item-level ones on each
live item that is not lost. Only on opportunity stages, never a lost stage or a pipeline's first
stage (records start there), and the type must be active and meant for that pipeline or every
pipeline (`crm-config/service.ts saveStageRules`). A gated type counts as needed on that
pipeline's checklists. Read: anyone in the business. Insert and delete: `settings.manage`; no
updates. `tenant_isolation`-style read policy plus the `feature_switch` policy for its sub-module (ADR-118).

### Functions
- `app.ensure_document_checklist(opportunity)` (security definer): adds the active types that
  match the opportunity's pipeline and are required or gate one of its stages, at all three
  levels, skipping any already there.
  Called when an opportunity or an item is created, so people without `documents.upload` can
  still open them.
- Checklists across records (`/checklists`): `documents/worklist-queries.ts` reads
  `document_requirements` with the record scope described in ADR-106 §14, by the
  `(tenant_id, expires_on)` index and the contact and opportunity indexes; keyset by a text sort
  key and the id.
- `app.stage_documents_missing(opportunity, stage)` (security definer, `0106`): the gated types
  not yet verified or waived for that opportunity, with the item title for item-level ones and the
  current status. Definer so someone who may move an opportunity but not see documents learns what
  blocks the move (names and statuses only). Called only by server code after its scope check;
  the `app` schema is not exposed over the API.
- `app.merge_contact_documents(keep, drop)` (`contacts.merge`): when both contacts have the same
  contact-level type, the better decision survives (verified, then waived, received, rejected,
  pending), the other row's files move to it, and the other row goes; then every requirement and
  file moves to the kept contact.
- `app.erase_contact_documents(contact)` (`contacts.anonymize`): clears notes and rejection
  reasons, deletes the files' rows and returns their storage paths, which are removed from the
  bucket after the erasure commits.

---

## 7. Partners 🟢 / 🟡

### partners 🟢
```sql
id, tenant_id,
organization_id  uuid not null     -- partner is always an organization
status           partner_status not null default 'active'   -- prospect | active | inactive
commission_type  commission_type not null default 'none'    -- none | percentage | fixed
commission_basis commission_basis                           -- item_revenue | direct_revenue | both | per_won_item
                                                            -- education: our institution commission | our service fee | both | flat per enrolment
commission_value numeric(14,2)
currency         char(3)
agreement_start, agreement_end date
primary_contact_id uuid            -- person at the partner
notes            text
custom_fields    jsonb not null default '{}'
created_at, updated_at, created_by, updated_by, deleted_at
unique (tenant_id, organization_id)
```

### revenue_entries 🟡 (receivables ledger)
What we expect and actually receive, per instalment. MVP reports use the expected amounts on
`opportunities.amount` and `opportunity_items.expected_revenue`; Phase 2 adds this ledger.
```sql
id, tenant_id,
opportunity_id      uuid not null
opportunity_item_id uuid              -- set for commissions; null for service fees
type         revenue_type not null     -- direct_fee | item_commission | bonus | other
payer_type   text not null             -- 'contact' | 'organization' | 'partner'
payer_organization_id uuid
description  text                      -- 'Semester 1 2027 commission'
period_label text                      -- 'S1 2027' — commissions are often paid per study period
amount       numeric(14,2) not null    -- ex-GST; tax handled in the accounting system
currency     char(3) not null
status       revenue_status not null default 'expected'   -- expected | invoiced | received | written_off | refunded
due_date     date
received_amount numeric(14,2), received_at timestamptz
external_invoice_id text               -- Xero invoice id once integrated
created_at, updated_at, created_by, updated_by
index (tenant_id, status, due_date)
index (tenant_id, opportunity_item_id)
```

### partner_commissions 🟡 (payables ledger)
Created from received revenue (not just won deals), snapshotting the partner's terms at that
moment so later rate changes don't rewrite history.
```sql
id, tenant_id, partner_id, opportunity_id,
revenue_entry_id uuid                  -- the receipt this share was calculated from; null for flat per-enrolment
basis_amount numeric(14,2), commission_type, rate numeric(9,4), amount numeric(14,2), currency char(3),
status  commission_status not null default 'pending'   -- pending | approved | paid | void
due_at date, paid_at timestamptz, payment_reference text, notes text,
created_at, updated_at, created_by, updated_by
unique (tenant_id, partner_id, revenue_entry_id)
```

### partner_users 🔵
External partner portal logins (a membership with a `partner` role + `partner_id` restriction).

---

## 7a. Team: rosters 🟢

Staff rostering (Stage 3 "Team & employees", pulled forward). Shifts are assigned to
memberships, so a roster only ever names people in the same workspace.

### rosters
One rostering period. A draft is visible only to people holding `rosters.manage`.
```sql
id, tenant_id,
starts_on    date not null             -- calendar day in the tenant timezone, inclusive
ends_on      date not null             -- inclusive; check (ends_on - starts_on in (6, 13)) = week | fortnight
status       roster_status not null default 'draft'   -- draft | published
published_at timestamptz, published_by uuid
created_at, updated_at, created_by, updated_by, deleted_at
unique (tenant_id, id)
index (tenant_id, starts_on) where deleted_at is null
```
Two live rosters never cover the same day; the service checks this on create.

### roster_shifts
Read policy: `rosters.manage` sees all; everyone else sees a shift only once that shift has been
published (`published_at is not null`) on a published roster — their own, or everyone's with
`rosters.view_all` (migrations 0032, 0045).

```sql
id, tenant_id,
roster_id     uuid not null            -- fk (tenant_id, roster_id) -> rosters
user_id       uuid                     -- fk (tenant_id, user_id) -> tenant_memberships; null = vacant shift
team_id       uuid                     -- fk (tenant_id, team_id) -> roster_teams
starts_at     timestamptz not null
ends_at       timestamptz not null     -- check (ends_at > starts_at); may fall on the next day
break_minutes integer not null default 0   -- unpaid break time; check: >= 0 and shorter than the shift
breaks        jsonb not null default '[]'  -- [{ minutes, paid }]; break_minutes is the sum of the unpaid ones
auto_breaks   boolean not null default false  -- breaks follow workforce_settings.break_rules
note          text
published_at  timestamptz              -- when staff were last shown this shift; null = never
unpublished_changes boolean not null default true  -- added, changed or removed since then
created_at, updated_at, created_by, updated_by, deleted_at
index (tenant_id, roster_id) where deleted_at is null
index (tenant_id, user_id, starts_at) where deleted_at is null
```
One person's live shifts never overlap; the service checks this on save. Vacant shifts may
overlap each other. A person given a team must be a member of it. A soft-deleted shift keeps
`unpublished_changes = true` while its removal has not been published, so the person on it can
still be told.

### roster_teams, roster_team_members
The named, coloured groups people are rostered into. Replaced the free-text `position` tag
(converted and dropped in migrations 0045 and 0046).
```sql
-- roster_teams
id, tenant_id,
name       text not null               -- unique per tenant among live teams, ignoring case
color      text not null               -- a design token: roster-blue … roster-lavender (check);
                                        -- one per live team while any is free (saveTeam, ADR-130)
created_at, updated_at, created_by, updated_by, deleted_at
unique (tenant_id, id)

-- roster_team_members: plain membership rows, removed outright
tenant_id, team_id, user_id, created_at, created_by
primary key (team_id, user_id)
fk (tenant_id, team_id) -> roster_teams, fk (tenant_id, user_id) -> tenant_memberships
```

### workforce_settings, public_holidays
How a business costs and fills its shifts. No row means ordinary rates and the default break
rules in `src/modules/roster/rules.ts`.
```sql
-- workforce_settings: one row per tenant
-- trades_late boolean not null default false: ordinary hours run later under some awards (ADR-139, migration 0140)
tenant_id              uuid primary key
saturday_loading       numeric(4,2) not null default 1   -- multiplier of the contract hourly rate
sunday_loading         numeric(4,2) not null default 1
public_holiday_loading numeric(4,2) not null default 1   -- check: each between 1 and 5
break_rules            jsonb not null default '[]'        -- [{ fromMinutes, minutes, paid }]; a rule applies to shifts longer than fromMinutes (ADR-082)
created_at, updated_at, created_by, updated_by

-- public_holidays: each tenant's own list, removed outright
id, tenant_id,
day   date not null                    -- calendar day in the tenant timezone
name  text not null
created_at, created_by
unique (tenant_id, day)
```

**RLS.** Unlike the other business tables, write access is enforced in the database as well as
in the service: `insert`, `update` and `delete` policies on all six roster tables require
`app.has_permission(tenant, 'rosters.manage')`. Team names, loadings and holidays are readable by
everyone in the tenant; team membership rows by `rosters.manage`, `rosters.view_all`, or the
person they are about. `rosters`, `roster_shifts` and `roster_teams` are soft-deleted and have no
delete grant.

---

## 7b. Team: hiring 🟢

All three tables are limited by RLS to holders of `employees.manage` (payroll details:
`employees.view_sensitive`, read-only), not merely to the tenant.

### departments
How a workspace groups its employees: department, division, site — the tenant's choice of word.
```sql
id, tenant_id,
name      text not null                -- unique per tenant among live rows, case-insensitive
position  integer not null default 0
created_at, updated_at, created_by, updated_by, deleted_at
unique (tenant_id, id)
```
Deleting a department unassigns its employees; it never removes them.

### employees
A person hired or offered work. Separate from `users`/memberships: `user_id` is set only if
they are later given a login.
```sql
id, tenant_id,
employee_number integer not null generated always as identity (start 100001)  -- the Employee ID; unique across the platform; a trigger refuses any change (migrations 0047, 0048)
user_id     uuid                       -- nullable
login_role_id uuid                     -- fk (tenant_id, login_role_id) -> roles; the role their login gets on accepting the offer, null for none (ADR-048)
first_name, last_name text not null    -- legal names, as on the contract
preferred_name text                    -- shown in lists instead, when set
email       text not null
phone       text
date_of_birth date
address     text
emergency_contact_name, emergency_contact_relationship, emergency_contact_phone text
department_id uuid                     -- fk (tenant_id, department_id) -> departments
status      employee_status not null default 'pending'   -- pending | active | ended
ended_on    date                       -- check: not null once status = 'ended'
end_reason  text
created_at, updated_at, created_by, updated_by, deleted_at
unique (tenant_id, id)
```
Profile edits are audited by field name only; values such as an address or date of birth are
never copied into `audit_logs`.

Someone hired who never started (their offer declined, withdrawn or never sent) can be removed:
the employee row and its contracts are soft deleted and the removal is audited. An offer still
out must be withdrawn first; anyone who accepted is ended, never removed.

### employment_contracts
Terms offered to one employee. Frozen once sent. A change to pay conditions is a new row that takes over
from an earlier one on its `start_date` (ADR-135).
```sql
id, tenant_id,
employee_id      uuid not null         -- fk (tenant_id, employee_id) -> employees
employment_type  employment_type not null   -- full_time | part_time | casual | fixed_term | contractor
position_title   text not null
start_date       date not null
end_date         date                  -- required for fixed_term and contractor (service rule)
hours_per_week   numeric(5,2)
pay_basis        pay_basis not null    -- hourly | annual
pay_rate         numeric(14,2) not null, currency char(3) not null
award_code, award_name, classification text
classification_ref text                -- id in the pay database the minimum was read from
minimum_rate     numeric(14,2)         -- hourly minimum the pay was checked against
rate_source      rate_source not null default 'none'   -- fair_work | manual | none
rate_schedule  jsonb                   -- the award's published rates for this classification and employment type as last read: minimum (casual loading included), penalty tables, whole-day rates, allowances, dates. Null = never looked up
below_minimum_reason text              -- required when pay_rate is under minimum_rate
contractor_abn   text
probation_months integer
supersedes_id    uuid                  -- a change to pay conditions: fk (tenant_id, employee_id, supersedes_id) -> employment_contracts. Null for the contract someone was hired on
change_reason    text
employer_signed_at, employer_signed_by, employer_signed_name, employer_signed_ip   -- the business's signature on a change
details          jsonb                 -- what the business filled in and chose for the wording (ADR-138, migration 0139). Null = nothing yet
body             text                  -- wording as sent; check: not null once status <> 'draft'
statements       jsonb not null default '[]'   -- statutory statements given: [{ key, title, url }]
status           contract_status not null default 'draft'   -- draft | sent | accepted | declined | withdrawn
token_hash       text unique           -- SHA-256 of the one-time link secret; the secret is never stored
token_expires_at timestamptz
sent_at, sent_by, viewed_at
accepted_at, accepted_name, accepted_ip, accepted_user_agent
declined_at
created_at, updated_at, created_by, updated_by, deleted_at
```

### award_data, employee_award_rates (ADR-140, migrations 0141 and 0142)
```sql
award_data:            award_code, kind, item_key, rows jsonb, checked_at     -- pk (award_code, kind, item_key)
employee_award_rates:  id, tenant_id, employee_id, contract_id   -- fk (tenant_id, employee_id, contract_id) -> employment_contracts
                       award_code, award_name, classification_ref, classification, schedule jsonb
                       effective_from date
                       reason (first_read | award_change | birthday | confirmed)
                       created_at, created_by                    -- created_by null = the daily check
```
`award_data` is our copy of what the Fair Work Commission publishes. It is public reference data with
no `tenant_id`; RLS is on with no policy and no grant, so only the server reads or writes it
(`src/server/award-store.ts`). `kind` also holds `part_copy` (pages of a full copy still being read, never
used as rates) and `last_run` (how the daily check went, shown in the platform console), ADR-142.

`employee_award_rates` says which award rates apply to an agreement from which day. Rows are only ever
added. RLS: everything with `employees.manage`; a person reads their own; an admin adds in their own
name; the `staff` feature switch applies. `awardRatesOn()` in `src/modules/hiring/award-in-force.ts`
picks the row for a day. `app.my_pay_conditions()` gives a signed-in person the pay terms of their own
accepted contracts, without the reason a lower rate was allowed, only that there was one.

### employee_documents (ADR-133, migrations 0134, 0135)
What a business keeps on file about one of its staff. A renewal is a new row naming the one it
replaces, so the history stays. Not the checklists' `documents` table, which is about customers.
```sql
id, tenant_id,
employee_id   uuid not null            -- fk (tenant_id, employee_id) -> employees
category      text not null            -- identity | work_rights | qualification | cv | contract | other
document_type text not null            -- key from src/modules/staff-files/catalog.ts
title         text not null, issuer text
issued_on, expires_on date             -- check: expiry not before issue
storage_path  text unique              -- {tenant}/staff/{employee}/{uuid}.ext, checked; null = no file
file_name, mime_type, size_bytes, sha256
replaces_id   uuid                     -- same person only (composite fk)
superseded_at timestamptz              -- set once the renewal has been checked
checked_at, checked_by                 -- null checked_at: sent in by the person, waiting for an admin
uploaded_by   uuid
reminded_stage text                    -- last reminder emailed to someone with no login; not granted
created_at, updated_at, updated_by, deleted_at, deleted_by
```
RLS: everything with `employees.manage`; a person reads their own rows except category `other`, and
may insert their own only with a file and unchecked, never `contract` or `other`. Which person a row
belongs to and which file it names can't be updated. Removing a document deletes the stored file.

### employee_notes, employee_availability (ADR-133, migrations 0134, 0135)
```sql
employee_notes:        id, tenant_id, employee_id, body (1-4000), created_at, created_by, deleted_at, deleted_by
employee_availability: tenant_id, employee_id, weekday (1 = Monday), kind (any | between | none),
                       from_time, to_time, updated_at, updated_by   -- pk (tenant_id, employee_id, weekday)
```
Both need `employees.manage`; the person can't read either. A note's wording can't be updated, only
removed. No availability row for a day means it was never recorded.

### Changes to pay conditions (ADR-135, migrations 0137 and 0138)
The terms in force on a day are the accepted row with the latest `start_date` on or before it, then the
latest `accepted_at` (`agreementOn()` in `src/modules/hiring/pay-changes.ts`). One change per person can
wait for signatures (`employment_contracts_one_open_change`).

Trigger `keep_contract_terms`, for every role: terms can't change once a row leaves `draft`; an accepted
row can't change at all, apart from its follow-up link and `rate_schedule`; and a change can become
`accepted` only with both signatures and a `start_date` on or after `app.contract_change_floor(tenant,
employee)`. That is today in the business's timezone, or the day after the last period the person has a
payslip for, whichever is later. `app.earliest_pay_change(employee)` gives the same date to a signed-in
person who holds `employees.manage`, and null to anyone else.

### Details fixed at acceptance (ADR-134, migration 0136)
Once a contract has `accepted_at`, `app.keep_accepted_staff_details` refuses any change to
`employees.first_name`, `last_name`, `email` and `phone`, for every role. `app.keep_accepted_login_details`
does the same for `users.full_name` and `phone` while the person works anywhere under an accepted
contract; `app.my_details_fixed()` tells the signed-in person so. A blank phone may be filled in once.

### employee_payroll_details
Entered once by the employee through their link, after accepting. Someone with both
`employees.manage` and `employees.view_sensitive` can also record or replace the tax file number, and
nothing else (ADR-134, migration `0136`): a row with no `bank_account_name` holds only that number, and
the person's own details are still wanted. Identifying numbers are
AES-256-GCM ciphertext bound to the tenant and employee (`src/server/crypto.ts`); the key lives
in `HR_ENCRYPTION_KEY`, never in the database. Each value starts with `v2.<key id>.` naming the
key that sealed it; keys being retired go in `HR_ENCRYPTION_KEYS_PREVIOUS` until the platform
console has re-encrypted every row (ADR-040).
```sql
id, tenant_id,
employee_id  uuid not null             -- unique (tenant_id, employee_id)
tax_file_number_ciphertext text        -- null when not provided
tax_resident, claims_tax_free_threshold, has_study_loan boolean
bank_account_name text
bank_bsb_ciphertext, bank_account_ciphertext text
bank_account_last3 text                -- for display without decrypting
super_fund_name, super_fund_usi text
super_member_ciphertext text
submitted_at, created_at, updated_at
```
`authenticated` has `select` only; rows are written by the public link path (ADR-026).

---

## 7c. Operations: inventory 🟢

Quantities are `numeric(14,3)` and all arithmetic on them happens in SQL. Reads are open to the
tenant (the service requires `inventory.view`); inserts and updates are limited by RLS to
holders of `inventory.manage`.

### inventory_categories
```sql
id, tenant_id,
name text not null                     -- unique per tenant, case-insensitive
created_at, updated_at, created_by
unique (tenant_id, id)
```
Created on first use from the item form; there is no delete.

### inventory_items
```sql
id, tenant_id,
name             text not null
sku              text                  -- optional; unique per tenant among live items, case-insensitive
category_id      uuid                  -- fk (tenant_id, category_id) -> inventory_categories
unit             text not null default 'each'   -- the tenant's own word: kg, box, litre
quantity_on_hand numeric(14,3) not null default 0   -- check >= 0; changed only with a movement row
reorder_level    numeric(14,3)         -- null = not watched; low when on hand <= this
reorder_quantity numeric(14,3)         -- what a low-stock automation puts on a draft order (ADR-114)
supplier_item_id uuid                  -- fk (tenant_id, supplier_item_id) -> supplier_items: what it is
                                       -- reordered as; set only with purchasing.manage (ADR-114)
unit_cost        numeric(14,2), currency char(3) not null   -- cost of the latest receipt
supplier_name    text
notes            text
is_active        boolean not null default true   -- false = archived
created_at, updated_at, created_by, updated_by, deleted_at
unique (tenant_id, id)
```

### inventory_movements
The ledger. `authenticated` has `select` and `insert` only, so it is append-only like `audit_logs`.
```sql
id, tenant_id,
item_id        uuid not null           -- fk (tenant_id, item_id) -> inventory_items
type           inventory_movement_type not null   -- received | used | wasted | adjusted | stocktake
quantity_delta numeric(14,3) not null  -- signed; non-zero except for a stocktake that confirms the count
quantity_after numeric(14,3) not null  -- check >= 0
unit_cost      numeric(14,2)           -- for receipts
note           text                    -- required by the service for waste and corrections
occurred_at    timestamptz not null default now()
created_at, created_by
index (tenant_id, item_id, occurred_at desc)
```
The item row is locked, updated and the movement inserted in one transaction. A movement that
would take the balance below zero is refused; the fix for a wrong count is a stocktake.

---

## 7d. Operations: purchasing 🟢

Every operation on these tables, reading included, is limited by RLS to holders of
`purchasing.manage`: supplier prices and order history are commercially sensitive.

### suppliers
```sql
id, tenant_id,
name           text not null           -- unique per tenant among live rows, case-insensitive
contact_name, phone, account_number, notes text
order_email    text                    -- where orders are sent
delivery_days  integer[] not null default '{}'   -- 0 = Sunday … 6 = Saturday; empty = any day
lead_days      integer not null default 1        -- days an order must be placed ahead; check 0..60
cutoff_time    text                    -- 'HH:MM' on the last ordering day, tenant timezone; null = any time
order_channel  text not null default 'email'     -- key into src/modules/purchasing/channels.ts
is_active      boolean not null default true
created_at, updated_at, created_by, updated_by, deleted_at
unique (tenant_id, id)
```

### supplier_items (the price list)
```sql
id, tenant_id,
supplier_id uuid not null              -- fk (tenant_id, supplier_id) -> suppliers
name        text not null
code        text                       -- the supplier's own product code
unit        text                       -- what one unit of the price buys
unit_price  numeric(14,2) not null     -- check >= 0
is_active   boolean not null default true   -- false once dropped by a replacing import
created_at, updated_at
```
An import matches existing rows by code (or by name when there is no code), case-insensitively.

### purchase_orders
```sql
id, tenant_id,
supplier_id   uuid not null            -- fk (tenant_id, supplier_id) -> suppliers
number        integer not null         -- unique (tenant_id, number); shown as PO-0001
delivery_date date not null
status        purchase_order_status not null default 'not_sent'   -- draft | sent | not_sent | cancelled
notes         text
total         numeric(14,2) not null, currency char(3) not null   -- sum of line totals, computed in SQL
channel       text not null            -- the channel it was placed through
sent_to       text, sent_at timestamptz   -- check: sent_at set once status = 'sent'
external_reference text                -- a supplier system's own reference, when a channel returns one
created_at, updated_at, created_by, updated_by
```
The order is committed before it is sent, so a failed send leaves a `not_sent` order to retry.
A `draft` (ADR-114) is started by a low-stock automation: one per supplier collects the low items,
with a provisional delivery date. It is never sent until a person chooses the date and sends it
(`sendDraftOrder`), which moves it to `not_sent` and then sends; resending refuses drafts.

### purchase_order_lines
Written once with the order (`select`, `insert` only). Name, code, unit and price are copied
from the price list so later price changes never alter a past order.
```sql
id, tenant_id,
order_id         uuid not null         -- fk (tenant_id, order_id) -> purchase_orders
supplier_item_id uuid
name, code, unit text
unit_price       numeric(14,2) not null
quantity         numeric(14,3) not null   -- check > 0
line_total       numeric(14,2) not null   -- round(unit_price * quantity, 2), computed in SQL
position         integer not null default 0
```

---

## 7e. Finance: invoices and payslips 🟢

### invoices
Limited by RLS to holders of `invoices.manage`, reading included.
```sql
id, tenant_id,
number        integer not null         -- unique (tenant_id, number); shown as INV-0001
status        invoice_status not null default 'draft'   -- draft | sent | paid | void
customer_name text not null
customer_email, customer_address text
from_details  text                     -- seller name, business number, address as printed
issue_date    date not null
due_date      date not null            -- check >= issue_date
notes         text
tax_rate      numeric(5,2) not null default 0   -- percent added to the subtotal; check 0..100
subtotal, tax_total, total numeric(14,2) not null   -- computed in SQL from the lines
currency      char(3) not null
sent_at, sent_to, paid_at
created_at, updated_at, created_by, updated_by
```
Only a draft can be edited; its lines are replaced as a set.

### invoice_lines
```sql
id, tenant_id,
invoice_id  uuid not null              -- fk (tenant_id, invoice_id) -> invoices
description text not null
quantity    numeric(14,3) not null     -- check > 0
unit_price  numeric(14,2) not null     -- check >= 0
line_total  numeric(14,2) not null     -- round(unit_price * quantity, 2), computed in SQL
position    integer not null default 0
```

### quotes 🟢 (ADR-116, migrations `0118`–`0120`)
```sql
id, tenant_id,
number         integer not null        -- unique (tenant_id, number); shown as Q-0001
status         quote_status not null default 'draft'  -- draft | sent | accepted | declined | withdrawn
contact_id     uuid not null           -- fk (tenant_id, contact_id) -> contacts
opportunity_id uuid                    -- fk (tenant_id, opportunity_id) -> opportunities; same contact
owner_user_id  uuid                    -- fk -> tenant_memberships; drives own/team scope
title          text not null           -- check 1..200 characters
customer_name  text not null ; customer_email, from_details, notes text
issue_date, valid_until date not null  -- check valid_until >= issue_date
tax_rate       numeric(5,2) not null default 0        -- check 0..100
subtotal, tax_total, total numeric(14,2) not null     -- computed in SQL from the lines
currency       char(3) not null
sent_at, sent_by
decided_at, decision_name, decision_note  -- written only by the portal; check: set iff accepted/declined
invoice_id     uuid                    -- fk (tenant_id, invoice_id) -> invoices; set once
created_at, updated_at, created_by, updated_by, deleted_at
```
Read: `quotes.view`; insert and update: `quotes.manage` (record scope in the app layer). Inserts
must be drafts with no decision, invoice or sending. Sessions are not granted `decided_at`,
`decision_name` or `decision_note`. `app.quotes_guard` (signed-in sessions only) allows status
changes draft→sent and sent→withdrawn only, refuses edits to a sent quote, sets `invoice_id` only
once on an accepted quote, and removes only draft, declined or withdrawn quotes. Restrictive
`feature_switch` for `invoices`.

### quote_lines 🟢
```sql
id, tenant_id,
quote_id    uuid not null              -- fk (tenant_id, quote_id) -> quotes, on delete cascade
description text not null
quantity    numeric(14,3) not null     -- check > 0
unit_price  numeric(14,2) not null     -- check >= 0
line_total  numeric(14,2) not null     -- computed in SQL
position    integer not null default 0
```
Read: `quotes.view`. Insert and delete: `quotes.manage`, only while the quote is a live draft
(lines are replaced as a set). No updates. `feature_switch` for `invoices`.

### portal_links (client portal) 🟢 (ADR-116)
```sql
id, tenant_id,
contact_id     uuid not null           -- fk (tenant_id, contact_id) -> contacts
opportunity_id uuid                    -- narrows the link to one opportunity
token_hash     text not null unique    -- sha256 of the link's secret; never granted to sessions
expires_at     timestamptz not null    -- 1..90 days (policy: at most 91 days ahead)
emailed        boolean not null default false  -- set only by app.mark_portal_link_emailed
last_viewed_at timestamptz             -- set by the portal at most every five minutes
revoked_at, revoked_by
created_by     uuid not null, created_at
```
Read (every column but `token_hash`), insert and revoke: `portal.share`, in the person's own name;
a new link must be unrevoked, unviewed, not emailed and expire within 91 days. Updates only
`revoked_at`, `revoked_by`. `feature_switch` for `client_portal`. The portal itself
(`src/modules/portal/public.ts`) reads and writes through `adminDb`, starting from the hash.

Functions (security definer, `0119`): `app.mark_portal_link_emailed(link)` (`portal.share`, own
unrevoked link); `app.merge_contact_portal(keep, drop)` (`contacts.merge`) moves quotes and links;
`app.erase_contact_portal(contact)` (`contacts.anonymize`) closes links, replaces the name with
"Erased", clears the address, decision name and reason, and withdraws a sent quote.
`activity_type` gains `quote` and `portal` (`0120`).

### payslips
One row per employee per authorised roster. `rosters.authorised_at` / `authorised_by` record the
sign-off; an authorised roster and its shifts can no longer be changed.
```sql
id, tenant_id,
roster_id     uuid not null            -- fk (tenant_id, roster_id) -> rosters
employee_id   uuid not null            -- fk (tenant_id, employee_id) -> employees
user_id       uuid not null            -- the employee's login; unique (tenant_id, roster_id, employee_id)
status        payslip_status not null default 'draft'   -- draft | released
period_start, period_end, payment_date date not null
employer_details text                  -- as printed
employee_name text not null, position_title text
employee_number integer             -- the Employee ID at the time; null on payslips older than migration 0044
number integer                      -- the employee's own count of payslips (1 for their first); null on older payslips
employer jsonb                      -- the business as it described itself when the payslip was made: { name, legalName, businessNumber, address, phone, email, website, payrollContact }
employment_type text, classification text
lines jsonb not null default '[]'   -- what the pay is made up of: [{ title, kind, minutes, units, rate, multiplier, amount, superable, clause }]; gross is their sum
minutes       integer not null         -- worked time after breaks
hourly_rate   numeric(14,2) not null   -- from the accepted contract
gross         numeric(14,2) not null   -- round(hourly_rate * minutes / 60, 2), computed in SQL
tax_withheld  numeric(14,2) not null default 0   -- calculated where the declaration allows (ADR-055), else entered
tax_note      text                               -- why the tax still has to be entered; blocks release while set (ADR-153)
review_notes  jsonb not null default '[]'        -- what to look over before releasing, in plain words (ADR-153)
net           numeric(14,2) not null   -- check: gross - tax_withheld
super_rate    numeric(5,2) not null, super_amount numeric(14,2) not null
super_fund_name text
currency      char(3) not null
shifts        jsonb not null default '[]'   -- [{ date, start, end, minutes }]
released_at   timestamptz              -- check: set once released
created_at, updated_at, created_by, updated_by
```
**RLS.** `select`: holders of `payroll.manage`, or the row's own `user_id` once
`status = 'released'`. `insert` / `update`: `payroll.manage` only. `employees` gains a unique
index on `(tenant_id, user_id)` so one login maps to one employee.

---

### invoice_payments 🟢 (ADR-061)
`id`, `tenant_id`, `date`, `amount numeric(14,2)` (> 0), `currency`, `payer_name`, `reference`,
`account_id` → `ledger_accounts` (composite FK; null means the books' receipts account),
`voided_at`, `voided_by`, `created_at`, `created_by`. Never edited except voiding once (trigger
`invoice_payments_immutable`, column grant); never deleted.

### invoice_payment_allocations 🟢
`id`, `tenant_id`, `payment_id` → `invoice_payments`, `invoice_id` → `invoices`, `amount` (> 0);
unique per payment and invoice. Insert and select only.

### invoice_credit_notes 🟢
`id`, `tenant_id`, `number` (CN-0001, unique per business), `invoice_id` → `invoices`, `date`,
`reason`, `subtotal` + `tax_total` = `total` (> 0), `currency`, `voided_at`, `voided_by`, timestamps.

Rules, checked at commit by constraint triggers (`app.invoice_money_check`): payments and credits
only on sent or paid invoices; `app.invoice_balance(tenant, invoice)` (total less live payments
and credits) never below zero; a payment's allocations add up to its amount. RLS: `invoices.manage`
plus the `invoices` feature switch.

## 7e-1. Calendar 🟢 (migrations `0143` and `0144`, ADR-141)

### calendar_entries
| Column | Type | Notes |
|---|---|---|
| id, tenant_id | uuid | |
| owner_user_id | uuid | Who added it; FK `(tenant_id, user_id)` to `tenant_memberships`; never granted for update |
| title, kind | text | 1 to 160 characters; `event`, `meeting`, `birthday`, `deadline`, `reminder`, `note`, `other` |
| starts_on, ends_on | date | First and last calendar day in the business's timezone; at most 366 days apart |
| all_day, starts_at, ends_at | boolean, timestamptz | Times only when it is not all day. A `reminder` or `note` has one time, so both are the same |
| repeats, repeats_until | text, date | `none`, `weekly`, `fortnightly`, `monthly`, `yearly`. Repeats are worked out when read (`src/modules/calendar/repeat.ts`), never stored |
| location, note | text | |
| audience | text | `me`, `people`, `roles`, `everyone` |
| audience_user_ids, audience_role_ids | uuid[] | Filled only for `people` and `roles`; the `calendar_audience_check` trigger requires each to belong to the business |
| updated_by, created_at, updated_at, deleted_at | | Soft delete |

**RLS.** Read needs `calendar.view` and one of: the owner; `everyone`; named in `people`; own role in `roles`
(or `calendar.manage`). Insert needs `calendar.create`, in one's own name, not from a support seat, and
`calendar.manage` for `roles` and `everyone`. Update: the owner, or `calendar.manage` for a shared date,
which can't then be made private. `feature_switch` on `calendar`.

**Functions.** `app.my_role_id()`, `app.is_own_member()`, and `app.staff_birthdays()`: name, month and day of
current staff, only with `calendar.birthdays` and the Staff sub-module on.

---

## 7f. Document library 🟢

Files live in the private `documents` storage bucket (no storage policies; server access only)
at `{tenant_id}/library/{uuid}.{ext}`. Reads of live documents are open to the tenant (the service
requires `files.view`); documents in the Bin are readable only with `files.manage` (ADR-110). Adding, renaming, moving and deleting need `files.manage`. Saving a version from
the browser editor needs `files.edit` (ADR-108). The trigger `app.library_documents_guard` limits
what `files.edit` alone may change:
- the version, by one, and only on a live document;
- the stored path, within the business's library;
- the size;
- `updated_by`, which must be the person saving.

The same trigger runs the Bin (ADR-110, migration `0112`):
- moving a document to the Bin needs `files.manage`; the trigger itself sets `deleted_at = now()`
  and `deleted_by = auth.uid()`, whatever the request sent, and nothing else may change in that step;
- restoring (clearing `deleted_at`) needs `files.manage` and `deleted_at` within the last 30 days,
  and clears `deleted_by`;
- a document in the Bin cannot otherwise change, and `deleted_by` cannot be set by hand;
- `purged_at` is never written by a session, and a purged document never changes again.

`app.library_bin_purge(tenant, document)` (security definer, not granted to anyone) is the daily
sweep's step: for a document binned at least 30 days ago by the database's clock, it sets
`purged_at`, drops editor rows, and returns the version paths to remove from storage, except any
path a `sign_requests.original_storage_path` names (ADR-094 keeps a pinned original).

Tenant, extension, MIME type and creator never change. The deferred constraint trigger
`library_documents_version_check` requires, at commit, a versions row with the document's version
and path.

### library_documents
```sql
id, tenant_id,
name         text not null             -- without the extension
extension    text not null             -- check in ('docx','xlsx','pptx','pdf')
mime_type    text not null
size_bytes   bigint not null           -- check > 0
folder       text                      -- free-text folder name; null = top level
storage_path text not null             -- the current version's object
version      integer not null default 1
created_at, updated_at, created_by, updated_by,
deleted_at   timestamptz               -- in the Bin since (set by the guard trigger)
deleted_by   uuid                      -- who moved it there (set by the guard trigger)
purged_at    timestamptz               -- its files removed for good; the row stays as the record
unique (tenant_id, id)
index library_documents_bin_idx (tenant_id, deleted_at desc, id) where deleted_at is not null
```

### library_document_versions
One row per upload or saved edit. Insert needs `files.manage` or `files.edit`, `created_by =
auth.uid()`, and a live document already pointing at this version and path. Sessions may update
only `storage_path` and `size_bytes` (column grant), and only:
- their own row;
- with an `edit_session`;
- less than 12 hours old;
- while it is the document's current version.

This is the editor replacing its own session's file. The trigger
`app.library_document_versions_guard` keeps the path in the library and refuses with SQLSTATE
55006 when an e-signature request pinned the old file.
```sql
id, tenant_id,
document_id  uuid not null             -- fk (tenant_id, document_id) -> library_documents
version      integer not null          -- unique (tenant_id, document_id, version)
storage_path text not null
size_bytes   bigint not null
edit_session uuid                      -- the browser editing session that saved it; null for uploads
created_at, created_by
```

### library_document_editors
Who has a document open in the browser editor, for the "also editing" notice (ADR-108). No `id`:
primary key `(tenant_id, document_id, user_id)`.
```sql
tenant_id    uuid not null             -- fk tenants
document_id  uuid not null             -- fk (tenant_id, document_id) -> library_documents
user_id      uuid not null
until        timestamptz not null      -- renewed every minute while open; stale after two
```
RLS: read with `files.view`. Each person inserts, updates and deletes only their own row, and
inserting or updating also needs `files.edit`. Restrictive `feature_switch` policy for `files`.

### Signature requests (ADR-094)

A PDF from the library sent out for electronic signature. Staff with `files.request_signatures`
read and write these through RLS; signers have no login and act only through
`src/modules/esign/public.ts` on the privileged connection, starting from their link's hash. The
request pins one stored version and, once sent, its SHA-256; stamping refuses a file that no
longer matches. Objects live in the `documents` bucket under `{tenant_id}/esign/{request_id}/`:
each signer's signature and initials images, and the finished `signed-{uuid}.pdf`. All four tables
have the restrictive `feature_switch` policy for `files` (ADR-038).

#### sign_requests
```sql
id, tenant_id,
document_id           uuid not null     -- fk (tenant_id, document_id) -> library_documents
document_version      integer not null
original_storage_path text not null     -- the pinned version's object; never changes
title                 text not null     -- 1–200 characters
message               text              -- shown to signers
status                text not null default 'draft'
                      -- check in ('draft','sent','completed','declined','voided')
signing_order         text not null default 'parallel'   -- or 'sequential'
verify_email          boolean not null default true      -- signers enter an emailed code
expiry_days           integer           -- 1–365; expires_at is set from it on sending
expires_at            timestamptz       -- a sent request past this is expired (not a status)
page_count            integer
original_sha256       text              -- hex; recorded on sending
signed_storage_path   text
signed_sha256         text              -- hex of the finished file; looked up by /verify
sent_at, sent_by, completed_at, declined_at, voided_at, void_reason,
created_at, updated_at, created_by, updated_by, deleted_at
-- created_by, sent_by: fk (tenant_id, ·) -> tenant_memberships (tenant_id, user_id)
unique (tenant_id, id)
index (tenant_id, created_at desc) where deleted_at is null
index (signed_sha256) where signed_sha256 is not null
```
Sessions may update only the drafting and voiding columns (column grants). The
`sign_requests_guard` trigger lets a session move a request only `draft → sent` or
`sent → voided`, refuses any change to a finished request, and freezes what was sent (title,
message, order, code check, fingerprint). `completed`, `declined` and the `signed_*` columns are
written on the privileged connection only, when the last signer signs, in the same transaction.

#### sign_request_signers
```sql
id, tenant_id,
request_id        uuid not null         -- fk (tenant_id, request_id) -> sign_requests, cascade
position          integer not null      -- 1–20; signing order; unique (request_id, position)
name              text not null
email             text not null         -- lower case; unique (request_id, email)
status            text not null default 'pending'   -- check in ('pending','signed','declined')
token_hash        text unique           -- sha256 of the link's secret
token_expires_at  timestamptz
otp_hash          text                  -- keyed hash of the current emailed code
otp_expires_at    timestamptz           -- 10 minutes
otp_attempts      integer not null default 0         -- five wrong tries spend the code
session_hash      text                  -- keyed hash of the browser session that passed the code
verified_at, invited_at, viewed_at, signed_at,
signed_ip         inet,
signed_user_agent text,
declined_at, decline_reason,
created_at, updated_at
unique (tenant_id, id)
```
Sessions are never granted `token_hash`, `otp_*`, `session_hash`, `signed_ip` or
`signed_user_agent` for reading. They may insert a signer only while the request is a draft and
only with every credential and outcome column empty (insert policy), and may update only
`token_hash`, `token_expires_at` and `invited_at` of someone still to sign (resending a link).

#### sign_request_fields
```sql
id, tenant_id,
request_id  uuid not null               -- fk (tenant_id, request_id) -> sign_requests, cascade
signer_id   uuid not null               -- fk (tenant_id, signer_id) -> sign_request_signers, cascade
kind        text not null               -- check in ('signature','initials','name','date','text','checkbox')
page        integer not null            -- 1-based
x, y, width, height double precision not null
            -- fractions (0–1) of the page as displayed (rotation applied), top-left origin
required    boolean not null default true
label       text                        -- hint shown to the signer
value       text                        -- text, 'true'/'false', or the image's storage path
filled_at   timestamptz,
created_at
unique (tenant_id, id)
```
Inserted and deleted by sessions only while the request is a draft, and only empty; `value` and
`filled_at` are written on the privileged connection when the signer signs.

#### sign_request_events
Append-only. The trail printed on the completion certificate.
```sql
id, tenant_id,
request_id    uuid not null             -- fk -> sign_requests, cascade
signer_id     uuid                      -- fk -> sign_request_signers, cascade
actor_user_id uuid                      -- a staff member, for events they caused
event         text not null
              -- check in ('created','sent','invited','code_sent','verified','viewed',
              --           'signed','declined','voided','completed')
ip inet, user_agent text,               -- signers' events only; never readable by sessions
created_at
index (tenant_id, request_id, created_at)
```
Sessions may add only their own `created`, `sent`, `invited` and `voided` events, without an
address.

---

## 7g. Time off 🟢

```sql
leave_types     id, tenant_id, name (unique per tenant), is_paid, is_active, created_at, updated_at, created_by
leave_requests  id, tenant_id, user_id            -- the person away
                leave_type_id                     -- (tenant_id, leave_type_id) → leave_types
                starts_on date, ends_on date      -- check ends_on >= starts_on
                days numeric(5,2)                 -- working days, entered by the person; > 0
                note, status                      -- pending | approved | declined | cancelled
                decided_by, decided_at, decision_note, created_at, updated_at, created_by
```
New businesses start with Annual, Sick and Unpaid leave (`src/modules/timeoff/defaults.ts`).
RLS: leave types are readable by the tenant and written with `timeoff.manage`. A request is
readable by its person and by holders of `timeoff.manage`; the person may insert a `pending`
request for themselves and may only move their own to `cancelled`; any other change needs
`timeoff.manage`. Overlapping pending/approved requests for one person are refused by the
service. Balances and accrual are not calculated: the page shows approved days per year.

## 7h. Timesheets 🟢

```sql
time_entries  id, tenant_id, user_id
              shift_id uuid                 -- fk (tenant_id, shift_id) -> roster_shifts; the rostered shift the time was worked against, set on the daily approval screen
              clock_in timestamptz, clock_out timestamptz   -- null while clocked in; out > in
              break_minutes int (0–720), note
              source                -- clock | manual | roster (paid from the roster, ADR-083; migration 0085)
              status                -- pending | approved | rejected (approved needs clock_out)
              decided_by, decided_at, created_at, updated_at, created_by, updated_by, deleted_at
              clock_in_distance_m, clock_out_distance_m     -- metres from the business; null when no location applies
unique (tenant_id, user_id) where clock_out is null and deleted_at is null   -- one open entry
```
RLS: a person reads their own entries and may insert or change them only while `pending`;
`timesheets.manage` reads and changes everyone's. Correcting an entry returns it to `pending`.
Payroll (§7e) can pay a period from approved entries instead of rostered hours
(`authoriseRoster` with `hoursFrom: 'timesheets'`): it refuses while any entry that started in
the period is still running or waiting, and skips rejected ones. Once a roster covering a date
is authorised, entries that started on that date can no longer be added, changed or decided.
Paid with rostered hours (`hoursFrom: 'roster'`), each paid shift is recorded as an approved
entry with `source = 'roster'` in the same transaction, unless time is already recorded against
or over it; migration `0085` did the same for periods authorised before then (ADR-083).

Location (ADR-033): `tenants.location_latitude numeric(9,6)`, `location_longitude numeric(9,6)`
(both or neither) and `clock_radius_metres int default 10 check 5–1000`, set only by the platform
owner. While set, clocking needs a position within the radius and staff cannot enter time by hand.

## 7j. Recruitment 🟢

```sql
job_openings    id, tenant_id, title, employment_type (casual|part_time|full_time|contract),
                location, description, status (draft|open|closed),
                public_token unique           -- the unguessable part of /jobs/{token}
                created_at, updated_at, created_by, updated_by, deleted_at
job_applicants  id, tenant_id, job_opening_id → job_openings, full_name, email, phone, cover_note,
                resume_path, resume_name      -- private bucket: {tenant}/recruitment/{opening}/{uuid}.{pdf|docx}
                source (website|manual), stage (applied|screening|interview|offer|hired|rejected),
                rating 1–5, rejection_reason, timestamps, deleted_at
                unique (tenant_id, job_opening_id, lower(email)) where deleted_at is null
applicant_notes id, tenant_id, applicant_id → job_applicants (cascade), body, created_at, created_by
```
Deleting an applicant erases them rather than only hiding the row: name, email, phone, cover
note, rejection reason and résumé are cleared, and `app.erase_applicant_traces(applicant)`
(security definer, `recruitment.manage`, only for an applicant already deleted) removes the notes
about them, which are otherwise append-only, and blanks the values in their audit entries.

RLS: all three tables are readable and writable only with `recruitment.manage`. Applications from
the public page are written by `src/modules/recruitment/public.ts` with the privileged client,
starting from the token of an **open** job in a business that is not suspended (ADR-034).

## 7k. Projects 🟢

```sql
projects        id, tenant_id, name, description, status (active|on_hold|completed),
                starts_on, due_on, lead_user_id, opportunity_id → opportunities (ADR-114:
                set when an automation starts it; one live project per opportunity),
                timestamps, deleted_at
project_tasks   id, tenant_id, project_id → projects, title, description,
                status (todo|in_progress|review|done), priority (low|normal|high),
                assignee_user_id, due_on, estimate_minutes, completed_at, timestamps, deleted_at
task_time_logs  id, tenant_id, project_task_id → project_tasks (cascade), user_id,
                started_at, ended_at (null = timer running), minutes (1–1440), note, created_at
                unique (tenant_id, user_id) where ended_at is null     -- one running timer
```
The command bar (ADR-115) searches `projects.name` and `project_tasks.title` through trigram GIN
indexes (`… using gin (… gin_trgm_ops) where deleted_at is null`, migration 0117).
These are separate from CRM follow-ups (`tasks`). RLS: projects and tasks are readable with
`projects.view` and written with `projects.manage`, except that a person may update a task
assigned to them. A time log is readable by its person, `projects.manage` and
`productivity.view`; a person inserts and updates only their own. The productivity report
(`src/modules/productivity`) reads rosters, time entries, time logs and tasks; it stores nothing.

## 7l. Customer reviews 🟢

```sql
review_links      id, tenant_id, name, prompt, public_token unique, is_active, timestamps, deleted_at
customer_reviews  id, tenant_id, review_link_id → review_links, rating 1–5, comment,
                  customer_name, customer_email, contact_allowed,
                  contact_id            -- the CRM contact with the same email, when one exists
                  status (new|read|resolved), internal_note, handled_by, handled_at, timestamps, deleted_at
```
RLS: readable with `reviews.view`; links are written and reviews updated with `reviews.manage`.
There is no insert policy on `customer_reviews`: reviews are written only by
`src/modules/reviews/public.ts` from `/r/{token}` (ADR-036). The QR code for a link is drawn by
`src/lib/qr.ts` when the page renders; nothing about it is stored.

## 7m. Helpdesk 🟢

```sql
helpdesk_forms   tenant_id pk, public_token unique, is_open, timestamps     -- one contact form per business
tickets          id, tenant_id, number (unique per tenant), subject, requester_name, requester_email,
                 contact_id, category, priority (low|normal|high|urgent),
                 status (open|pending|on_hold|solved|closed), assignee_user_id,
                 source (web_form|manual|conversation), public_token unique,
                 response_due_at, first_response_at, solved_at, last_activity_at, timestamps, deleted_at
ticket_messages  id, tenant_id, ticket_id → tickets (cascade), author_user_id (null = customer),
                 author_name, body, is_internal, created_at
```
RLS: tickets and messages need `tickets.work`; a message can only be inserted with
`author_user_id` equal to the signed-in person, so staff cannot write as a customer or a
colleague. Form settings and deleting need `tickets.manage`. Numbers are allocated under a
per-tenant advisory lock. Customer messages and form submissions are written by
`src/modules/helpdesk/public.ts` (ADR-037).

**Response targets and CRM links (migrations `0077`–`0078`, ADR-069).**
```sql
business_hours        id, tenant_id, name, timezone (checked by app.valid_timezone),
                      weekly jsonb  -- [{day 0-6 (Sunday 0), opens "HH:MM", closes "HH:MM"|"24:00"}],
                                    -- 1-70 spans, opens < closes (app.valid_business_week)
                      skip_public_holidays bool default true   -- uses public_holidays (Rosters)
                      created/updated_at/by; unique (tenant_id, id)
sla_policies          id, tenant_id, name, is_default (one per business, partial unique index),
                      business_hours_id (composite FK; null = around the clock),
                      at_risk_percent smallint 1-99 default 75,
                      escalate_to_user_id (composite FK → tenant_memberships), created/updated_at/by
sla_targets           tenant_id, policy_id (composite FK, cascade), priority (low|normal|high|urgent),
                      first_response_minutes, resolution_minutes (1-525600, resolution >= first)
                      pk (policy_id, priority)
ticket_opportunities  tenant_id, ticket_id (composite FK, cascade), opportunity_id (composite FK,
                      cascade), created_at, created_by; pk (ticket_id, opportunity_id)
tickets               + organization_id, conversation_id → social_conversations, sla_policy_id
                        (all composite FKs; contact_id now has one too: 0077 cleared orphans)
                      + resolution_due_at, first_response_at_risk_at, resolution_at_risk_at,
                        sla_paused_at, sla_paused_minutes int default 0,
                        first_response_breached_at, resolution_breached_at
                      indexes (tenant_id, conversation_id) where conversation_id is not null;
                        (response_due_at, resolution_due_at) where active and not deleted
```
- `app.business_add(hours, from, minutes)` and `app.business_minutes_between(hours, from, to)` count
  time inside the opening hours in their timezone (daylight saving included), skipping holidays when
  asked; null hours = clock time. `security definer`, refused to a signed-in person outside the
  hours' business.
- Trigger `tickets_sla` (before insert or update) owns every SLA column:
  - A new ticket gets the default policy, with due times measured from `created_at`.
  - `pending`, `solved` and `closed` stop the resolution clock (`sla_paused_at`). Leaving them adds
    the counted standing time to `sla_paused_minutes` and moves the resolution times on.
  - The first-response clock never pauses.
  - A priority or policy change recalculates every time; a breach whose new time is still ahead is
    lifted.
  - `first_response_at` is set once, to the moment it happens.
- Sessions have no update grant on the SLA columns. They may update `status, priority, category,
  assignee_user_id, first_response_at, solved_at, last_activity_at, updated_at, updated_by,
  deleted_at, contact_id, organization_id` only.
- `0040`'s `tickets_source_known` now also allows `conversation`.
- RLS: hours, policies and targets are read with `tickets.work` and written with `tickets.manage`;
  `ticket_opportunities` read and written with `tickets.work`. All four carry the restrictive
  `feature_switch` (`helpdesk`).
- `app.create_default_sla_policy(tenant)` gives every business "Standard": urgent 1 h / 4 h, high
  4 h / 1 day, normal 24 h / 3 days, low 72 h / 7 days, around the clock. It runs in the migration
  for existing businesses and in provisioning for new ones.
- `app.sla_reapply_policy(policy)` (`tickets.manage`) recalculates the open tickets on a policy after
  its settings change.
- `app.social_set_account_settings` also accepts `autoTicket` (boolean) and `autoTicketPriority`.

## 7m-2. Knowledge base 🟢 (migration `0080`, ADR-071)

Feature `knowledge_base`; every table below carries the restrictive `feature_switch` policy.
```sql
kb_portals           tenant_id pk, is_public bool default false, title, intro, created/updated_at, updated_by
                     -- the portal lives at /help/<tenants.slug>; closed until is_public
kb_categories        id, tenant_id, name, slug (^[a-z0-9]([a-z0-9-]{0,78}[a-z0-9])?$), description,
                     position, created/updated_at/by, deleted_at
                     unique (tenant_id, id); unique (tenant_id, slug) where deleted_at is null
kb_articles          id, tenant_id, category_id (composite FK), title (1-200), slug (unique per tenant
                     while live, up to 120), summary (<= 300), body_markdown (<= 100,000),
                     status draft|published, published_at,
                     search tsvector generated always ('simple': title, summary, body) + gin index,
                     view_count, helpful_count, not_helpful_count, created/updated_at/by, deleted_at
kb_article_feedback  id, tenant_id, article_id (composite FK, cascade), helpful bool,
                     comment (<= 1000, only with a "no"), created_at
kb_article_links     id, tenant_id, article_id, contact_id (composite FKs, cascade), source inbox|ticket,
                     conversation_id, ticket_id (composite FKs), token_hash (sha256, unique),
                     expires_at (365 days), created_at, created_by
kb_article_views     id, tenant_id, article_id, contact_id (composite FKs, cascade), link_id → links
                     (cascade), source, viewed_at; index (tenant_id, contact_id, viewed_at)
```
RLS:
- `kb_portals`: read with `kb.manage`, `social.reply` or `tickets.work` (so nobody links to a
  closed portal); written with `kb.manage`.
- `kb_categories`: read with `kb.manage`, `social.reply` or `tickets.work`; written with
  `kb.manage`.
- `kb_articles`: read in full with `kb.manage`; people with `social.reply` or `tickets.work` read
  **published, live** articles only. Written with `kb.manage`. Sessions may update only the
  editable columns: never the counters.
- `kb_article_feedback`: read with `kb.manage`; no session writes.
- `kb_article_links`: inserted by `social.reply` / `tickets.work` holders as themselves
  (`created_by`); read by their creator or `kb.manage`.
- `kb_article_views`: read with `contacts.view`, `tickets.work` or `social.view`; no session writes.

Public reads, counters, feedback and linked reads are written only by `src/modules/kb/public.ts`
(privileged, starting from the slug). `app.erase_contact_traces` also deletes the person's
`kb_article_views` and `kb_article_links`.

## 7m-3. AI assistant 🟢 (migration `0083`, ADR-074)

No tables. The assistant keeps no conversations and stores nothing a model says: a conversation
lives only in the open chat window. The migration maps the `ai` permission family to the
`ai_assistant` feature in `app.permission_feature`, and gives `ai.use` to every Admin and Manager
role. Writes happen only when a person approves a draft, through the owning module's service
(`invoices`, `roster_shifts` / `rosters`, `activities`), under that module's own policies.

- `audit_logs` gains two actions: `ai_assist` (one row per request: tool, model, steps, outcome,
  ids and counts, the attachment's type and size, never the prompt, the reply or record contents)
  and `ai_approve` (the record a person saved from a draft).
- `public_rate_limits` buckets `ai:person:<tenant>` (per person, hourly) and `ai:business`
  (per business, daily) share the one platform key's quota fairly.

## 7m-4. Trading hours 🟢 (migration `0084`, ADR-076)

```
trading_hours: id, tenant_id, weekday smallint (0 = Sunday … 6 = Saturday), opens_at time null,
  closes_at time null, staff_needed smallint not null default 1, created_at, updated_at, updated_by
  unique (tenant_id, weekday), unique (tenant_id, id)
  check weekday between 0 and 6; check (opens_at is null) = (closes_at is null);
  check staff_needed between 1 and 50
```
When the business trades, one row per weekday, in the business's timezone; no times means closed,
and a close at or before the open means trading past midnight. Set by the platform owner at
onboarding (`createBusiness`, in the same transaction as the workspace) and changed by the
business's admin in Settings → Workspace. MeroAI covers these hours when it builds a roster.
Business-wide, so no feature switch. RLS: `trading_hours_read` lets every member of the business
read them; `trading_hours_write` needs `settings.manage`. Grants: select, insert, update, delete.

## 7n. Questions and concerns 🟢

A question a member of staff sends to managers or to the admin only (ADR-049). Kept as the record
of what was asked and answered; never deleted.
```sql
concerns
id, tenant_id
raised_by        uuid not null        -- the signed-in user who asked (RLS)
raised_with      text not null        -- 'manager' | 'admin' (check)
category         text not null        -- pay | hours | roster | leave | workplace | other (check)
subject          text not null        -- 3–150 characters (check)
payslip_id       uuid                 -- fk (tenant_id, payslip_id) -> payslips; the asker's own (RLS)
status           text not null default 'open'   -- open | in_progress | resolved (check)
resolved_at      timestamptz          -- set exactly when status = 'resolved' (check)
resolved_by      uuid
last_activity_at timestamptz not null default now()   -- moved by a trigger on every reply
created_at, updated_at
unique (tenant_id, id); index (tenant_id, last_activity_at); index (tenant_id, raised_by)

concern_messages
id, tenant_id
concern_id     uuid not null          -- fk (tenant_id, concern_id) -> concerns
author_user_id uuid not null          -- the signed-in user (RLS)
body           text not null          -- 1–5000 characters (check)
created_at
unique (tenant_id, id); index (tenant_id, concern_id, created_at)
```
RLS: a question is readable by the person who asked it, by holders of `concerns.handle_all`, and by
holders of `concerns.handle` only when `raised_with = 'manager'`; messages follow their question.
Anyone may insert only as themselves: a question only with `concerns.raise`, status `open`, and a
`payslip_id` that is null or one of their own released payslips; a message only on a question they
can see that is not resolved (the service reopens a resolved one first). Updates are open to those
who may answer it and to the asker, who may set only `open` or `resolved`; `authenticated` may
update only `status`, `resolved_at` and `resolved_by`. Both tables carry the restrictive
`feature_switch` policy for `concerns`. `app.touch_concern()` (security definer) moves
`last_activity_at` when a message is added. Migration 0051 also adds `unique (tenant_id, id)` to
`payslips` for the composite key.

## 7o. Training 🟢

Courses of modules that staff complete online (ADR-050). All six tables are owned by the
`training` feature and carry its restrictive `feature_switch` policy.
```sql
training_courses        id, tenant_id, title (2–150), description (≤ 2000), position,
                        status 'draft' | 'published' | 'archived', created_by, updated_by,
                        created_at, updated_at; unique (tenant_id, id)
training_modules        id, tenant_id, course_id -> (tenant_id) training_courses, title (2–150),
                        body (≤ 50000, plain text), video_url (https, ≤ 500), pass_mark (1–100,
                        default 80), position, created_by, updated_by, timestamps
training_questions      id, tenant_id, module_id -> training_modules (cascade), prompt (3–500),
                        options text[] (2–6), position, timestamps
training_question_keys  (tenant_id, question_id) pk -> training_questions (cascade),
                        correct_option smallint (0–5)
training_assignments    id, tenant_id, course_id -> training_courses (cascade),
                        audience 'everyone' | 'role' | 'department' | 'person' with exactly the
                        matching role_id / department_id / user_id set (check), created_by,
                        created_at; unique (tenant_id, course_id, audience, target)
training_completions    id, tenant_id, module_id -> training_modules (restrict), user_id,
                        passed, best_score, last_score (0–100 or null without a quiz), attempts,
                        completed_at (set once passed), last_attempt_at;
                        unique (tenant_id, module_id, user_id)
```
RLS: courses are readable with `training.manage` or `training.view_all`, otherwise only when
published and assigned to the reader (`app.training_assigned_to_me`); modules and questions follow
their course. Question keys: `training.manage` only, for every operation. Assignments: read with
`manage` or `view_all`, written with `manage`. Completions: read your own, or everyone's with
`view_all` / `manage`; `authenticated` has no insert or update grant — results are written only by
`app.submit_training_module(module, answers jsonb)` (security definer). `app.training_progress()`
returns (user, course, modules, passed) for the caller, or for every active member with
`view_all`. `app.training_is_assigned` is internal (no execute grant).

## 7p. Bookkeeping 🟢 (ADR-060)

Feature `books`. Every table has the standard tenant policy plus a restrictive `feature_switch`
policy. Business deletion (ADR-056) removes them in foreign-key order like any other table.

### ledger_tax_codes 🟢
`id`, `tenant_id`, `code` (unique per business), `name`, `rate numeric(5,2)` (0–100), `kind`
(`taxable` · `gst_free` · `input_taxed` · `export` · `capital` · `out_of_scope`), `applies_to`
(`sales` · `purchases` · `both`), `system_key` (unique; set by the country pack, never changes; such
codes cannot be archived), `archived_at`, timestamps, `created_by`/`updated_by`.
RLS: read `books.view`; insert/update `books.manage`; no delete.

### ledger_accounts 🟢
`id`, `tenant_id`, `code` (unique per business), `name`, `type` (`asset` · `liability` · `equity` ·
`income` · `expense`), `subtype` (report section, checked against the type), `is_bank` (assets and
liabilities only), `system_key` (unique; accounts posting relies on), `default_tax_code_id` →
`ledger_tax_codes` (composite FK), `description`, `archived_at`, timestamps.
Trigger `ledger_accounts_guard`: a `system_key` never changes; a system account, or one chosen in
`ledger_settings`, cannot be archived; an account with lines keeps its `type` and `is_bank`.
RLS: read `books.view`; insert/update `books.manage`; no delete (archive instead).

### ledger_settings 🟢
One row per business; its presence means the books are set up. `tenant_id` (PK), `country_pack`,
`financial_year_start_month` (1–12), `start_date`, `lock_date`, `receipts_account_id` (a bank
account) and `invoice_income_account_id` (an income account), both composite FKs, checked by
trigger `ledger_settings_guard`. RLS: read `books.view`; insert/update `books.manage`.

### ledger_entries 🟢
`id`, `tenant_id`, `number` (per business, from 1), `date`, `kind` (`money_in` · `money_out` ·
`transfer` · `journal` · `opening_balance` · `invoice` · `invoice_payment` · `payslip` ·
`payslip_payment` · `reversal`), `description`, `reference`, `contact_name`, `is_adjustment` (journals
only), `source_type` (`invoice` · `invoice_payment` · `credit_note` · `payslip` · `bill` · `bill_payment` · `bill_credit`) + `source_id` + `source_event` (all or none; unique
together, so a document event posts once), `payroll`, `currency char(3)`, `reverses_entry_id` (set
exactly when `kind = 'reversal'`; unique) and `reversed_by_entry_id` (self composite FKs),
`created_at`, `created_by`.
Trigger `ledger_entries_immutable`: the only update allowed is setting `reversed_by_entry_id` once.
Constraint trigger `ledger_entries_balanced` (deferred): at commit the entry has ≥ 2 lines and equal
debits and credits. RLS: read `books.view`, and `books.view_payroll` for `payroll` rows. Grant:
`select` only.

### ledger_lines 🟢
`id`, `tenant_id`, `entry_id` → `ledger_entries`, `account_id` → `ledger_accounts`, `date` and
`payroll` (copies of the entry's, checked by the balance trigger), `debit`/`credit numeric(14,2)`
(≥ 0, exactly one positive), `description`, `tax_code_id` → `ledger_tax_codes`, `tax_amount` (the
GST on this line, for the BAS), `position`. Index `(tenant_id, account_id, date)` for reports.
Trigger `ledger_lines_immutable` refuses every update; constraint trigger `ledger_lines_balanced`
as above. RLS and grant as for entries.

### ledger_bills 🟢 (ADR-062)
`id`, `tenant_id`, `number` (BILL-0001, unique per business), `supplier_name`, `supplier_reference`,
`date`, `due_date` (≥ date), `amounts_are` (`inclusive` · `exclusive` · `no_tax`), `subtotal` +
`tax_total` = `total` (> 0), `currency`, `notes`, `voided_at`, `voided_by`, `created_at`,
`created_by`. Totals equal the sum of `ledger_bill_lines` (checked at commit).

### ledger_bill_lines 🟢
`id`, `tenant_id`, `bill_id`, `account_id` → `ledger_accounts`, `description`, `amount` (> 0,
before tax), `tax_code_id` → `ledger_tax_codes`, `tax_amount`, `position`. Insert and select only.

### ledger_bill_payments, ledger_bill_payment_allocations, ledger_bill_credits 🟢
Payments: `date`, `amount`, `currency`, `account_id` (must be `is_bank`), `payee_name`,
`reference`, `voided_at`/`voided_by`; allocations split a payment exactly across bills. Credits:
`bill_id`, `date`, `reason`, `supplier_reference`, `account_id`, `tax_code_id`, `subtotal` +
`tax_total` = `total`, `voided_at`/`voided_by`. `app.bill_balance(tenant, bill)` is the total less
live payments and credits, never below zero (constraint triggers `app.bill_money_check`).
Bills, payments and credits change only by voiding once (`app.bill_money_immutable`, column grants);
a bill with a live payment or credit cannot be voided. RLS: read `books.view`, write
`books.record`, plus the `books` feature switch. Posted by `app.ledger_post_bill_document(kind, id,
event)`.

### Payroll for STP Phase 2 (ADR-097)
`payslips` adds `tax_manual` (tax typed by hand is kept when pay items change),
`salary_sacrifice_super`, `salary_sacrifice_other` and `post_tax_deductions`;
`payslips_amounts_sane` now holds net = gross − salary sacrifice − tax − deductions, never below
zero. Pay items live in `payslips.lines` with `stpCode`, `leaveKind` and `manual`. `employees`
adds `address_line1`, `address_line2`, `address_suburb`, `address_state` (NSW … ACT, OTH),
`address_postcode`, `address_country`, `employment_basis` (F, P, C, L, V, D, N or null to follow
the contract), `income_type` (SAW default), `income_country`, `tax_treatment_code` (six
characters, or null to follow the TFN declaration) and `cessation_type` (V, I, D, R, F, C, T), each
with a check constraint. `app.ledger_payslip_released` posts salary sacrifice to super payable and
other deductions to `payroll_deductions` (827); `app.bas_payroll_totals(from, to, late_until,
since, as_of)` (`books.view_payroll`) gives W1 (gross less salary sacrifice) and W2 from released
payslips.

### leave_settings, leave_transactions 🟢 (ADR-098)
`leave_settings` (one row per business): `annual_leave_weeks` (4–6), `long_service_state` (NSW,
VIC, QLD, WA, SA, TAS, ACT, NT or null), `leave_loading_percent`. `employees` adds
`annual_leave_weeks` and `long_service_state` overrides. `leave_transactions`: `employee_id`,
`leave_kind` (annual, personal, long_service), `units` (ten-thousandths of an hour, signed),
`reason` (accrued, taken, paid_out from a payslip; opening, adjusted with a note of at least three
characters), `payslip_id`, `effective_date`, `note`; unique per payslip, kind and reason.
Select and insert only. RLS: payroll managers read and write; each person reads their own through
`app.my_employee_ids()`; `payroll` feature switch on both tables.

### payroll_tax_settings, payroll_tax_registrations, payroll_tax_people, payroll_tax_returns 🟢 (ADR-102)
`payroll_tax_settings` (one row per business): `default_state`. `payroll_tax_registrations`: `state`
(unique per business), `monthly_returns`, `concession`, `group_deduction` (a group member's annual
share), `entered_threshold` and `entered_rate` (percent, for a state without confirmed rules).
`payroll_tax_people`: `employee_id` (composite FK), `state`: where a person works when not the
default. `payroll_tax_returns`: `state`, `kind` (monthly · annual), `period_start`, `period_end`,
`payslip_wages`, `other_wages` (signed), `australian_wages`, `deduction`, `tax`, `currency`,
`lodged_on`, `reference`, `note`, `voided_at` + `void_reason`; one live return per state, kind and
period (`payroll_tax_returns_live_key`). Returns are inserted and voided only (column grants and
`app.payroll_tax_returns_guard`). States are the eight codes NSW · VIC · QLD · WA · SA · TAS · ACT ·
NT. RLS: `payroll.manage` on all four, plus the `payroll` feature switch.

### workers_comp_policies, workers_comp_declarations 🟢 (ADR-105)
`workers_comp_policies`: `state` (unique per business), `insurer`, `policy_number`,
`period_start_month` (1–12), `rate` (percent, for an estimate), `included_parts` (text[] of the
parts of pay the insurer's wage definition counts: ordinary · overtime · allowances · bonuses ·
directorsFees · leaveTaken · leavePaidOut · parentalLeave · workersComp · superGuarantee).
`workers_comp_declarations`: `state`, `period_start`, `period_end`, `actual_wages`, `other_wages`
(signed), `estimated_wages`, `breakdown` (jsonb by part), `included_parts` (as declared), `currency`,
`declared_on`, `reference`, `voided_at` + `void_reason`; one live declaration per state and policy
year (`workers_comp_declarations_live_key`). Declarations are inserted and voided only (column
grants and `app.workers_comp_declarations_guard`). RLS: `payroll.manage` on both, plus the `payroll`
feature switch.

### super_payments, super_payment_items 🟢 (ADR-100)
`super_payments`: `sent_on`, `received_on` (the day the fund received it; null until confirmed,
set once, not before `sent_on`), `method` (clearing_house · fund · other), `reference` (≤ 100),
`amount` (> 0, the sum of its items), `currency`, `note` (≤ 300), `voided_at` + `void_reason`
(together, reason 3–300). `super_payment_items`: `payment_id`, `payslip_id` (composite FKs),
`amount` (> 0); unique per payment and payslip. Select only for sessions; written only by
`app.super_record_payment` (released payslips, never more than `app.super_outstanding`: Super
Guarantee plus salary sacrificed to super, less payments not voided), `app.super_mark_received`
and `app.super_void_payment` (reverses the payment's ledger entry). `app.ledger_pay_super` posts
`super_payment` entries (Dr super payable, Cr bank, payroll). RLS: `payroll.manage`, plus the
`payroll` feature switch.

### fbt_benefits 🟢 (ADR-104)
`fbt_year` (the year the FBT year starts in), `recipient`, `category` (car_statutory · car_operating ·
loan · expense_payment · housing · living_away · property · residual · board · debt_waiver ·
meal_entertainment · car_parking), `description`, `gst_creditable` (type 1), `inputs` (jsonb: the
figures the value comes from), `employee_contribution`, `gross_value`, `taxable_value` (worked out by
`saveFbtBenefit`, never taken from the browser; taxable ≤ gross), `deleted_at`. RLS: `books.tax`,
plus the `books` feature switch. Soft delete only (no delete grant).

### tpar_payees, tpar_exclusions 🟢 (ADR-103)
`tpar_payees`: `name` (spaces collapsed; unique per business on `lower(btrim(name))`, matched to
bills' `supplier_name` and money out's `contact_name`), `abn` (11 digits), `address_line1`,
`address_line2`, `suburb`, `state` (the eight codes or OTH), `postcode` (4 digits), `phone`,
`reportable`. `tpar_exclusions`: `source` (bill · entry), `source_id`, `reason` (3–300); unique per
source. RLS: `books.tax` on both, plus the `books` feature switch. Exclusions are inserted and
deleted, never edited.

### bas_settings 🟢 (ADR-095)
One row per business (primary key `tenant_id`): `gst_registered`, `gst_frequency` (monthly ·
quarterly · annual), `gst_basis` (accrual · cash), `reporting_method` (simpler · full),
`payg_withholding`, `payg_instalments` (none · amount · rate), `instalment_amount`,
`instalment_rate`, `fuel_tax_credits`, `wine_equalisation_tax`, `luxury_car_tax`,
`fbt_instalments`, `lodges_through_agent`, `payg_withholding_frequency` (monthly · quarterly ·
null for the usual, ADR-101), `payg_instalment_frequency` (quarterly · monthly). Absent until first saved; the app then shows quarterly,
accrual, Simpler BAS. RLS: read `books.view`, write `books.tax`, plus the `books` feature switch.

### bas_returns 🟢 (ADR-095)
One statement per period: `period_start`, `period_end`, `frequency`, `basis`,
`reporting_method`, `status` (draft · lodged), `manual` (jsonb of what was typed: G7, G13, G15,
G18, W1–W4 outside payroll, T1–T9, 5B, 1C–1F, 6A, 6B, 7A, 7C, 7D, as text), `notes`; when lodged
`labels` (every label in whole dollars), `gst_on_sales`, `gst_on_purchases`, `payg_withheld`
(exact cents), `net_payable` (label 9, signed, whole dollars), `currency`, `due_date`,
`lodged_on`, `lodged_at`, `lodged_by`, `ato_reference`, `settlement_entry_id` →
`ledger_entries`; `voided_at`, `voided_by`, `void_reason`. What it carries (ADR-101): `form` (bas ·
ias), `withholding_from` (withholding runs from this day to `period_end`, inside the period; null
when not on it), `includes_instalments`, `includes_fbt`; rows from before were backfilled with
withholding for their whole period. `app.bas_lodge` refuses overlapping GST periods between BASs
and overlapping withholding between any two statements, keeps BASs in order, and moves the lock
date only for a BAS. Unique live row per period
(`bas_returns_live_period_key`, partial on `voided_at is null`). Sessions insert and update drafts
only (column grants + policies `status = 'draft'`); `app.bas_returns_guard` refuses any change to a
lodged row except voiding once. Lodging and voiding only through `app.bas_lodge` and
`app.bas_void`. RLS: read `books.view`, write `books.tax`, plus the feature switch.

Entries: kind `bas_settlement` with `source_type = 'bas_return'` and events `lodged` (GST, PAYG
instalments, other taxes to the ATO account) and `lodged_payg` (PAYG withheld, `payroll = true`);
their reversals carry `voided` / `voided_payg`. The statement never counts them.

### Functions (all `security definer`, `search_path = ''`)
Callable by `authenticated`, each checking membership of the active business first
(`app.ledger_caller`): `ledger_post_entry(kind, …, lines jsonb)` (money in/out and transfers need
`books.record` and a bank line; journals `books.journal`; opening balances `books.manage`),
`ledger_void_entry(id, reason)` (manual kinds only), `ledger_post_invoice(id, event)`
(`invoices.manage`; a no-op while `books` is off or not set up), `ledger_post_payslip(id)`
(`payroll.manage`; same), `ledger_pay_payslip(id, account, date)` (`books.record` +
`books.view_payroll`), `ledger_catch_up()` (`books.manage`). Internal only:
`ledger_insert_entry` (the single writer: lock date unless the caller holds `books.manage`, accounts
and tax codes of this business, whole cents, running number, immediate balance check),
`ledger_reverse_internal`, `ledger_invoice_event`, `ledger_payslip_released`, `ledger_today`,
`ledger_system_account`, `ledger_system_tax_code`, `ledger_entry_permission`,
`ledger_ensure_account(tenant, key, name, type, subtype, codes)` (finds a system account or adds it
with the first free code: `ato_clearing` 840, `payg_instalments` 625, `bas_rounding` 498).
BAS (ADR-095): `bas_cash_settlements(from, to, late_until, since, as_of)` (`books.view`; each
customer and supplier payment or its reversal in the window with the document it paid and that
document's lines less live credits, for the cash basis), `bas_lodge(…)` (`books.tax`; records the
labels, sets the lock date to the period end, posts the settlement, refuses a period overlapping or
before a lodged one), `bas_void(id, reason)` (`books.tax`; reverses the settlement on the first
open day). Reports (ADR-096): `books_aged_receivables(as_at)` (`books.view`; each sent or
paid invoice issued by the day with what was paid and credited by then, for aged receivables). Errors use SQLSTATE
`MB001` (locked), `MB002` (invalid), `MB003` (not set up), `42501` and `P0002`; the app maps them in
`src/modules/books/ledger-call.ts`.

## 7p-2. Integrations 🟢 (ADR-117, migrations `0121`–`0123`)

### email_mailboxes
A business's own mailbox behind an email inbox (`social_accounts.platform = 'email'`), read over
IMAP and sent through over SMTP. The app password lives in `social_account_credentials`.
```sql
account_id  uuid primary key         -- fk (tenant_id, account_id) -> social_accounts, cascade
tenant_id   uuid not null
imap_host, imap_port (993 | 143), smtp_host, smtp_port (465 | 587), username
uid_validity bigint, last_uid bigint -- the read position; written only by the sync
sync_claimed_at, last_checked_at, last_error   -- the sync's lease and outcome (our own words)
created_by uuid not null             -- fk membership; created_at, updated_at
```
Read: `social.view`. Insert: `social.manage`, own `created_by`, sync columns empty, a live email
account of the business. Update: `social.manage`, servers and username only (column grants);
changing the IMAP server or username resets the read position (`app.email_mailboxes_reset`).
`feature_switch` for `email_channel`. The sync (`social/mailbox-sync.ts`) uses `adminDb`.
`app.social_record_mailbox_message_id(message, id)` (`0123`, security definer, `social.reply`)
sets `social_messages.email_message_id` once on the business's own outbound message in a mailbox
account.

### calendar_feeds
```sql
id, tenant_id, user_id               -- fk membership
token_hash text not null unique      -- sha256 of the link's secret; never granted to sessions
last_fetched_at, revoked_at, created_at
unique (tenant_id, user_id) where revoked_at is null   -- one live link a person
```
Read, insert and revoke: the person themselves only. `/api/calendar/<token>.ics`
(`calendar/public.ts`, `adminDb`) starts from the hash.

### webhook_keys, webhook_receipts
```sql
webhook_keys      id, tenant_id, name, kind (pos_sales | invoice_status), key_prefix,
                  key_hash text unique (never granted), settings jsonb (posting accounts),
                  last_used_at, revoked_at, revoked_by, created_by, created_at
webhook_receipts  id, tenant_id, key_id, event_id, outcome (applied | unchanged | refused),
                  message, subject_type, subject_id, received_at; unique (key_id, event_id)
```
Keys: `webhooks.manage`; insert and update keep `created_by = auth.uid()` (a key acts as its last
saver). Receipts are read-only to sessions and written by `webhooks/inbound.ts` (`adminDb`).
`feature_switch` for `webhooks`.

### webhook_endpoints, webhook_deliveries
```sql
webhook_endpoints   id, tenant_id, name, url (https), events text[], secret_ciphertext
                    (encryptField; never granted), is_active, paused_reason, last_success_at,
                    last_failure_at, created_by, created_at, updated_at, deleted_at
webhook_deliveries  id, tenant_id, endpoint_id, event_type, subject_type, subject_id,
                    dedupe_key (unique per endpoint), status (pending | sent | failed |
                    abandoned), attempts, next_attempt_at, claimed_at, response_status, error,
                    occurred_at, sent_at
```
`webhooks.manage` reads both and writes endpoints (own `created_by`). Deliveries are written only
by `app.webhook_emit` (from the `*_webhook` triggers on contacts, opportunities, tasks, quotes and
invoices), `app.webhook_send_test`, `app.webhook_retry_delivery` and the sender
(`webhooks/outbound.ts`, `adminDb`). `feature_switch` for `webhooks`.

### daily_sales
```sql
id, tenant_id, business_date date, location text default '',
source (manual | webhook), external_id, key_id -> webhook_keys,
gross, tax, cash, card, other numeric(14,2), transactions int, currency char(3), notes,
ledger_entry_id -> ledger_entries, posting_error, created_by, created_at, updated_at, deleted_at
unique (tenant_id, key_id, external_id) where external_id is not null
```
Read `sales.view`; insert and update `sales.record` (new rows unposted, own `created_by`).
`app.daily_sales_guard`: linking an entry needs `books.record`; a posted day's date, amounts or
removal change only with its entry. `feature_switch` for `daily_sales`.

### duplicate_dismissals
```sql
id, tenant_id, kind (contact | organization), first_id < second_id, dismissed_by, created_at
unique (tenant_id, kind, first_id, second_id)
```
Read, insert and delete with `contacts.merge` or `organizations.merge` for its kind.
`app.merge_contact_inbox` and `app.merge_organization_references` (security definer) move a
merged record's rows to the one kept.

## 7q. Social inbox 🟢 (ADR-064)

Feature `social`; every table below also has the restrictive `feature_switch` policy (ADR-038).
Written by `src/modules/social`: from a person's request under RLS, or from a verified webhook in
`webhooks.ts`, the module's only code on the privileged connection.

### social_accounts
A connected Facebook Page, Instagram professional account, TikTok business account or WhatsApp
business number (ADR-066).
```sql
id uuid pk, tenant_id uuid not null → tenants
platform text not null            -- facebook | instagram | tiktok
external_id text not null         -- Page id, Instagram account id, TikTok business id (open_id)
name text not null, username text, avatar_url text
provider_business_id text         -- Meta: the client's business portfolio
status text not null default 'active'   -- active | needs_reconnect | disconnected
last_error text                   -- words for the business; never a token or payload
connected_by uuid, connected_at, disconnected_at, last_synced_at, created_at, updated_at
unique (tenant_id, id)
unique (platform, external_id) where disconnected_at is null   -- one live business per account
```
RLS: read with `social.view` or `social.manage`; insert with `social.manage`; update (named
columns only) with `social.manage` or `social.reply` (a reply that finds the token dead marks
`needs_reconnect`). Reconnecting an account the business had before reuses its row, so its history
continues.

### social_account_credentials
`account_id` pk, `tenant_id`, `access_token_ciphertext`, `access_expires_at`,
`refresh_token_ciphertext`, `refresh_expires_at`, `updated_at`; composite FK to the account,
`on delete cascade`. Tokens are sealed with `encryptField` bound to
`social:<tenant>:<account>:access|refresh`, and re-sealed with the payroll numbers on a key rotation
(ADR-040). **No grants at all to `authenticated`**: sessions use
`app.social_store_credentials(account, access, access_expires, refresh, refresh_expires)` (connect
needs `social.manage`; replacing existing tokens also allows `social.reply`),
`app.social_read_credentials(account)` (`social.reply` or `social.manage`, live accounts only) and
`app.social_clear_credentials(account)` (`social.manage`).

### social_conversations
One customer's thread with one account.
```sql
id uuid pk, tenant_id, account_id (composite FK)
external_id text                  -- the provider's conversation id (needed to reply on TikTok)
participant_id text not null      -- PSID / IGSID; TikTok: the conversation id
participant_name text, participant_username text
contact_id uuid                   -- composite FK to contacts, set by "Link to contact"
last_message_at, last_message_preview, last_inbound_at   -- the reply window counts from here
unread_count int not null default 0, status text default 'open'   -- open | done
unique (tenant_id, id), unique (account_id, participant_id)
index (tenant_id, last_message_at, id)
```
RLS: read and update (named columns) with `social.view`; insert with `social.manage` or
`social.reply`. A linked contact's name is shown only inside the reader's contact scope.

### social_messages
```sql
id uuid pk, tenant_id, conversation_id (composite FK), account_id (composite FK)
external_id text                  -- provider message id; null only while sending or after failing
direction text not null           -- inbound | outbound
body text, attachments jsonb not null default '[]'   -- [{type, url?}], https links only
sent_at timestamptz not null, sent_by_user_id uuid   -- who replied from Meroidea
status text default 'received'    -- received | sending | sent | failed
error text, created_at
unique (tenant_id, id), unique (account_id, external_id)   -- idempotent webhook delivery
index (tenant_id, conversation_id, sent_at)
```
RLS: read with `social.view`; insert and update (`external_id`, `status`, `error`) with
`social.reply` or `social.manage`. Raw webhook payloads are not kept: messages are stored once,
normalised (data minimisation; the lead-intake replay table is for leads).

**Part two (migration `0073`, ADR-065).** `social_conversations.participant_avatar_path` (the
customer's picture, saved); `social_messages.delivered_at`, `read_at` and statuses `received |
sending | sent | delivered | read | failed`; check constraints on every platform, direction and
status column. `attachments` entries are `{type, state: pending | stored | failed | skipped,
storagePath?, mimeType?, size?, url?, mediaId?}`: media go to the private `social-media` bucket
and the provider's link is dropped once stored. Sessions may also update `sent_at`,
`delivered_at`, `read_at`, `attachments` and `participant_avatar_path`.

Real time: triggers `social_messages_broadcast` and `social_conversations_broadcast` call
`realtime.send({conversationId}, 'changed', 'social:<tenant>', private)` through `security
definer` functions that skip where Realtime is absent. Policy `social_inbox_receive` on
`realtime.messages` (select, `extension = 'broadcast'`) allows a channel only when
`app.social_channel_allowed(realtime.topic())`: `social.view` in that business, feature on, business
open. Erasure: `app.social_media_paths_for_contact(contact)` lists the saved files of a person's
linked conversations (`contacts.anonymize`), and `app.erase_contact_traces` blanks their inbound
messages, name, handle and picture.

**WhatsApp (migration `0074`, ADR-066).**
- `social_accounts.platform` also allows `whatsapp`: `external_id` is the business phone
  number's id, `provider_business_id` its WhatsApp Business Account, and `username` the
  displayed number.
- New account columns:
  - `coexistence boolean not null default false`: the number is also used in the WhatsApp
    Business app;
  - `history_sync text`: `requested | in_progress | complete | declined | failed`;
  - `history_progress int`: 0 to 100.
- `social_conversations.participant_phone`: the customer's number, digits only. On WhatsApp,
  `participant_id` is that number, or the business-scoped user id when it is hidden.
- `social_messages.template jsonb`: `{name, language, parameterFormat, parameters, values}` for
  a message sent as a template, so Retry resends the same template.
- For a WhatsApp account, `social_account_credentials.refresh_token_ciphertext` holds the
  number's two-step PIN set when Meroidea registered it. It is sealed, rotated and cleared like a
  token.
- Sessions may also update `coexistence`, `history_sync`, `history_progress` and
  `participant_phone`.
- `app.erase_contact_traces` also clears `participant_phone` and, on WhatsApp, replaces
  `participant_id` with `erased:<conversation id>`.

**Reactions, unsent messages and sources (migrations `0128`, `0129`, ADR-128).** Written only by
verified webhooks: in no update grant, and restrictive insert policies
`social_messages_provider_columns` and `social_conversations_provider_columns` refuse them.
- `social_messages.reactions jsonb not null default '[]'`: `[{by: customer | business, emoji, at}]`,
  at most one a side.
- `social_messages.unsent_at timestamptz`: the sender took it back; `body` is then null and
  `attachments` and `reactions` are empty.
- `social_conversations.referral jsonb`: `{kind: ad | post | link | product, id, title, url, ref, at}`,
  the latest one.
- `app.erase_contact_traces` also clears both, and deletes the `conversation_message` notices that
  name the customer (`dedupe_key = 'conversation_message:<conversation id>'`).

**Bin and Important (migrations `0089`, `0090`, ADR-093).** Email threads only.
- `social_conversations.deleted_at timestamptz`: in the Bin since then. Partial index
  `social_conversations_bin_idx (tenant_id, deleted_at) where deleted_at is not null`. Every
  Email folder but the Bin leaves these out, as do the unread counts and MeroAI.
- `social_conversations.important boolean not null default false`, for the whole team.
- Sessions may update both columns. Trigger `social_conversations_bin_guard` (before update of
  either) needs `social.reply` and an email account for a session, sets `deleted_at` to `now()`
  when a thread goes in and keeps it while it stays, so a session cannot shorten the 30 days.
- A new inbound email (`recordMessage`) clears `deleted_at`.
- `app.email_delete_thread_rows(tenant, conversation)` (not granted to sessions) deletes a binned
  email thread's messages and the thread, unlinks tickets and tracked help links, and returns its
  files (`attachments[].storagePath`, the avatar) except any a signature or draft still names.
  `app.email_purge_thread(conversation)` calls it for a person with `social.manage`; the daily
  sweep (`/api/cron/email-bin`, `bin-sweep.ts`) calls it for threads binned over 30 days ago and
  writes a `system` audit row for each.

**Workflow (migration `0075`, ADR-067).**
- `social_conversations.assigned_user_id uuid`: composite foreign key
  `(tenant_id, assigned_user_id)` → `tenant_memberships (tenant_id, user_id)`, indexed
  `(tenant_id, assigned_user_id)`.
- `social_conversations.snoozed_until timestamptz`. `status` is now `open | snoozed | done`; the
  check `(status = 'snoozed') = (snoozed_until is not null)` keeps them together. The Open view
  treats a snooze whose time has passed as open.
- Sessions may update `assigned_user_id` and `snoozed_until`.
- Trigram indexes for search:
  - on `coalesce(participant_name,'') || ' ' || coalesce(participant_username,'') || ' ' ||
    coalesce(participant_phone,'')`;
  - on `social_messages.body`.
- A reply's own attachment is an `attachments` entry with `state: stored` and a `storagePath`
  under `{tenant}/social/{conversation}/outbound/`.

**Inbox foundations (migration `0076`, ADR-068).**
- `social_accounts.settings jsonb not null default '{}'`: `{createLeadForUnknown?: boolean,
  leadSourceId?: uuid}`. Not granted to sessions as a column: written only by
  `app.social_set_account_settings(account, settings)` (`social.manage`; known keys only; the lead
  source must be the business's own).
- `social_conversations.contact_match text`: how `contact_id` was set, `auto` (exactly one contact
  has the customer's number or email) | `created` (a new lead was made for them) | `suggested`
  (several matched; nobody linked) | `manual` (a person linked or unlinked it); empty when not
  looked up or nothing matched. Rows linked before `0076` were backfilled as `manual`. Sessions may
  update it.
- `social_messages.direction` also allows `note`: a private note between colleagues, never sent.
  Check `social_messages_note_check`: a note has `sent_by_user_id`, no `external_id`, status
  `sent` and no attachments. Restrictive insert policy `social_messages_note_author`: a session
  writes a note only as itself. The body is not in the update grants, so notes never change.
  Notes are kept when a contact is erased, as staff notes on tickets are.
- Presence: policies `social_presence_receive` (select) and `social_presence_track` (insert) on
  `realtime.messages` for `extension = 'presence'`, through
  `app.social_presence_allowed(realtime.topic())` on the private topic `social-presence:<tenant>`
  (`social.view`, business open). The payload is a user id, a conversation id and a typing flag.

**Email inbox (migration `0079`, ADR-070).**
- `social_accounts.platform` also allows `email`: `external_id` is the inbox's address (lower case,
  unique while live like any account), `username` the same. Email accounts have no credentials.
- `social_conversations` + `participant_email` (lower case), `subject`, `reply_token` (24 lower-case
  letters and digits, unique where set: the thread's own reply address `r-<token>@<inbox domain>`).
  An email conversation is one thread, so `participant_id` is `email:<random uuid>`.
  Index `(tenant_id, participant_email)`.
- `social_messages` + `email_message_id` (RFC Message-ID; unique per account where set),
  `email_meta jsonb` (`{from, fromName, to, cc, subject, verified, automated, inReplyTo}`). Both
  are written only by the privileged webhook path. Sessions have no update grant on them, so an
  inbound message's sender check cannot be altered.
- Feature: `email_channel`. The `social` permission family now needs the feature group `inbox`
  (`social` or `email_channel`):
  - `app.permission_feature` returns `inbox` for it, and `app.feature_enabled` and
    `app.my_context` understand the group.
  - The six inbox tables' `feature_switch` policies use `inbox`.
- Restrictive `inbox_channel` policies hide each account's rows while its own channel's feature is
  off:
  - on `social_accounts` via `app.inbox_platform_enabled(tenant, platform)`;
  - on credentials, conversations, messages and templates via `app.inbox_account_enabled(account)`.
- `app.erase_contact_traces` also clears `participant_email`, `subject` and inbound messages'
  `email_meta`.

**Live chat (migration `0081`, ADR-072).**
- `social_accounts.platform` also allows `livechat`: one row per website chat widget.
  `external_id` is the widget's public key (24 url-safe characters, in the embed code). Its
  identity secret is sealed in `social_account_credentials.access_token_ciphertext`, like a token.
- `social_accounts.settings` also accepts, through `app.social_set_account_settings`:
  `allowedOrigins` (up to 10 `https://` origins, or `http://localhost` / `127.0.0.1` for testing),
  `greeting` (up to 300 characters) and `requireEmail` (boolean).
- A visitor's conversation has `participant_id = 'visitor:<visitor id>'`. Their messages have
  `external_id = 'chat:<visitor id>:<client uuid>'`, so a retried send is stored once; the
  business's replies get `chat-out:<message id>`.
- Feature `live_chat` joins the `inbox` group (`social`, `email_channel`, `live_chat`), and
  `app.inbox_platform_enabled` maps `livechat` to it.

```sql
livechat_visitors  id, tenant_id, account_id (composite FK → social_accounts), token_hash (sha256,
                   base64url; unique), name (<= 120), email (lower case, <= 200),
                   email_verified bool default false, conversation_id (composite FK, set with the
                   first message), created_at, last_seen_at
                   unique (tenant_id, id); index (tenant_id, account_id, last_seen_at)
```
- RLS: read with `social.view`, plus the `inbox` `feature_switch` and `inbox_channel` policies.
  No session writes: only `src/modules/social/livechat-public.ts` (privileged, starting from the
  widget key) writes visitors.
- `app.erase_contact_traces` clears the name and email of visitors in the person's linked chats
  and of any visitor who gave the person's email. It now runs before the contact row is cleared.

**Email sender rules (migration `0082`, ADR-073).**
```sql
email_sender_rules  id, tenant_id, email (lower case, 3-200), kind 'not_customer',
                    created_by (composite FK → tenant_memberships), created_at
                    unique (tenant_id, id); unique (tenant_id, email)
```
- The Email area's folders are queries over existing columns: **Customers** = linked to a contact
  and not automated-only; **To review** = not linked, not automated-only, no rule; **Filtered** =
  automated-only (every inbound message has `email_meta.automated`), or not linked with a
  `not_customer` rule. Each email thread is in exactly one folder.
- RLS: read with `social.view`; insert (as yourself, `created_by = auth.uid()`) and delete with
  `social.reply`; restrictive `feature_switch` on `email_channel`. No update grant.
- `app.erase_contact_traces` also deletes a rule naming the person's email address.

**Compose (migrations `0086`–`0087`, ADR-089, ADR-090).**
- `social_messages.email_outbound jsonb`: an email the business wrote in Compose,
  `{ to: [], cc: [], bcc: [], doc }`. `doc` is the checked email document (`email-doc.ts`) the
  HTML is built from; `body` holds its plain text. Written by the sender's own session on an
  outgoing message only, never updated.
- A thread started from Compose has `participant_email` = the first To address. Its files are
  ordinary `attachments` entries (`fileName` added), stored under
  `{tenant}/social/compose/{user}/` in the `social-media` bucket.
- Restrictive insert policy `social_messages_email_columns`: a session may never set `email_meta`
  or `email_message_id` (only the verified webhook writes them, through the privileged client),
  and may set `email_outbound` only on an outgoing message. Until `0087` the table-wide insert
  grant let a session set them through the REST API.
- The Email area's **Sent** folder (ADR-089) = threads with no inbound message; the other three
  folders now require at least one.
- `app.erase_contact_traces` also removes `to`, `cc` and `bcc` from `email_outbound` in the
  person's threads.

**Drafts and signatures (migration `0088`, ADR-091).**
```sql
email_drafts      id, tenant_id, user_id (composite FK → tenant_memberships), account_id (composite
                  FK → social_accounts), subject (<= 200), content jsonb ({to, cc, bcc, subject,
                  doc, attachments}, <= 1 MB as text), created_at, updated_at
                  unique (tenant_id, id); index (tenant_id, user_id, updated_at)
email_signatures  id, tenant_id, user_id (composite FK), doc jsonb (<= 200 KB as text),
                  use_on_new bool default true, use_on_replies bool default true, updated_at
                  unique (tenant_id, id); unique (tenant_id, user_id)
```
- RLS: `email_drafts_own` / `email_signatures_own`: all actions only where `user_id = auth.uid()`
  and the person has `social.reply`. Restrictive `feature_switch` on `email_channel`; drafts also
  carry the `inbox_channel` rule on their inbox.
- Composed messages' `attachments` entries may carry `inline: true` and `contentId` (pictures in
  the text, ADR-091).

### social_canned_responses
A saved reply (ADR-068). Shared with the team when `owner_user_id` is empty, else one person's.
```sql
id uuid pk, tenant_id → tenants
owner_user_id uuid                 -- composite FK (tenant_id, owner_user_id) → tenant_memberships, on delete cascade
title text not null                -- 1–120 characters
shortcut text                      -- ^[a-z0-9][a-z0-9-]{0,31}$, typed after "/" in the reply box
body text not null                 -- 1–4096 characters; {{contact.first_name}}, {{contact.name}}, {{agent.name}}
created_at, updated_at, created_by, updated_by
unique (tenant_id, id)
unique (tenant_id, coalesce(owner_user_id, '00000000-…'), shortcut) where shortcut is not null
index (tenant_id, owner_user_id, title)
```
RLS: read with `social.reply`, shared rows and the reader's own. Write own rows with
`social.reply`; shared rows with `social.canned_manage`. Restrictive `feature_switch` (`social`).
Not soft-deleted: a saved reply is a tool, not a business record.

### social_message_templates
A WhatsApp template of a connected number's WhatsApp Business Account. Each live number of the
account holds the account's templates.
```sql
id uuid pk, tenant_id → tenants, account_id (composite FK to social_accounts)
external_id text not null         -- Meta's template id
name text not null, language text not null, category text not null   -- marketing | utility | authentication
status text not null              -- Meta's review status, lower case (approved, pending, rejected, …)
parameter_format text not null default 'positional'   -- positional | named
body text not null, header_text text, footer_text text
parameters text[] not null default '{}'   -- the body's placeholders in order
sendable boolean not null default true    -- false: media header, button value or code
reason text                       -- Meta's reason for a rejection or pause
created_by uuid, synced_at, created_at, updated_at
unique (tenant_id, id), unique (account_id, external_id)
index (tenant_id, account_id, name)
```
RLS: read with `social.view` or `social.manage`. Insert, update (named columns) and delete need
`social.manage`. The restrictive `feature_switch` policy applies too. Status changes also arrive
from Meta's `message_template_status_update` webhook, through the privileged connection after the
signature check.

## 8. Platform tables

### custom_field_definitions 🟢 (table + validation in MVP; admin UI milestone 9)
```sql
id, tenant_id,
entity_type  custom_entity not null      -- contact | organization | opportunity | product
key          text not null               -- snake_case, immutable; JSON key in custom_fields
label        text not null
description  text
field_type   custom_field_type not null
  -- text | textarea | number | currency | date | boolean | select | multi_select | email | phone | url
options      jsonb not null default '{}'  -- select: {choices:[{value,label,color}]}; number: {min,max,step}
is_required  boolean not null default false
is_active    boolean not null default true
show_in_list boolean not null default false
is_filterable boolean not null default false
section      text                          -- groups fields on the form
position     int not null default 0
pipeline_id  uuid                          -- opportunity fields shown only for this pipeline (optional)
created_at, updated_at
unique (tenant_id, entity_type, key)
```
Values live in `<entity>.custom_fields`. Select values store the option `value`, never the label.

### lead_intake_events 🟡 (web forms 🟢 if time allows)
Raw inbound leads from web forms, Meta Lead Ads, API — kept for replay and audit.
```sql
id, tenant_id,
channel      text not null        -- 'web_form' | 'meta_lead_ads' | 'api' | 'email'
external_id  text                 -- provider lead id; idempotency key
source_id    uuid
payload      jsonb not null
status       intake_status not null default 'received'   -- received | processed | duplicate | failed | ignored
contact_id, opportunity_id uuid
error        text
received_at  timestamptz not null default now(), processed_at timestamptz
unique (tenant_id, channel, external_id) where external_id is not null
```

### integrations 🟡
```sql
id, tenant_id, provider text not null,   -- 'meta', 'google', 'microsoft', 'inbound_email'
status text, config jsonb default '{}',  -- non-secret settings (page ids, form ids)
secret_id uuid,                          -- reference into Supabase Vault; tokens never in plain columns
connected_by uuid, created_at, updated_at
unique (tenant_id, provider)
```

### web_forms 🟡
```sql
id, tenant_id, name, public_key text unique, pipeline_id, stage_id, source_id,
default_owner_user_id, field_mapping jsonb, is_active, created_at, updated_at
```

### import_jobs / import_rows 🟢
```sql
import_jobs:
id, tenant_id, entity_type text not null,     -- 'contact' (MVP; creates opportunities optionally)
file_name text, row_count int,
status import_status not null default 'draft' -- draft | validating | ready | importing | completed | failed | cancelled
column_mapping jsonb not null default '{}',   -- {csvHeader: 'first_name' | 'custom:preferred_country' | null}
options jsonb not null default '{}',          -- {duplicateStrategy:'skip'|'update'|'create', ownerUserId, sourceId, pipelineId, stageId}
created_count, updated_count, skipped_count, error_count int default 0,
created_by uuid, created_at, completed_at

import_rows:
id, tenant_id, import_job_id, row_number int,
raw jsonb not null, normalized jsonb,
status import_row_status not null default 'pending'   -- pending | valid | invalid | duplicate | imported | skipped
errors jsonb, duplicate_of_contact_id uuid, result_contact_id uuid
index (import_job_id, status)
```
Every imported contact gets `metadata.import_job_id` on its `imported` activity, so a whole
import can be reviewed or rolled back (soft-deleted) as a unit.

### notifications 🟢
```sql
id, tenant_id, user_id,
type        text not null         -- 'task_due_soon' | 'task_overdue' | 'assigned' | 'stale_opportunity' | 'mention' | 'import_done'
title       text not null
body        text
entity_type text, entity_id uuid, url text
dedupe_key  text                  -- e.g. 'task_overdue:{task_id}' — cron can run repeatedly
read_at     timestamptz
created_at  timestamptz not null default now()
index (user_id, tenant_id, read_at, created_at desc)
unique (tenant_id, user_id, dedupe_key) where dedupe_key is not null
```

### automations, automation_actions, automation_events, automation_runs 🟢 (ADR-114, ADR-148)
```sql
automations         id, tenant_id, name, trigger text  -- one of TRIGGERS in
                                                       -- src/modules/automations/catalog.ts (check)
                    conditions jsonb (object, checked by Zod), is_active,
                    run_as_user_id uuid not null       -- fk (tenant_id, run_as_user_id) -> tenant_memberships
                    active_since timestamptz           -- last switched on; nothing older sets it off
                    created_at, updated_at (trigger), created_by, updated_by, deleted_at
                    index (tenant_id, trigger) where deleted_at is null and is_active
automation_actions  id, tenant_id, automation_id (cascade), position, type text  -- one of
                    ACTION_TYPES in the same file (check), config jsonb (object)
                    unique (automation_id, position)
automation_events   id, tenant_id, type, subject_type (check), subject_id,
                    payload jsonb (ids only), dedupe_key, actor_user_id, occurred_at,
                    claimed_at, attempts, processed_at
                    unique (tenant_id, dedupe_key); index (tenant_id, occurred_at) where processed_at is null
automation_runs     id, tenant_id, automation_id, event_id, status (running|waiting|needs_approval|
                    succeeded|failed|partial|skipped),
                    steps jsonb (per step: type, status, our own message, record type and id),
                    pending jsonb (the steps still to do), resume_at (when a wait ends, or when it was
                    taken up or its email became ready), claimed_by (who is sending its email)
                    started_at, finished_at
                    unique (automation_id, event_id)       -- the claim: a rule runs once per event
```
RLS on all four needs `automations.manage`. Sessions may insert and update `automations`
only with `run_as_user_id = auth.uid()` (whoever saves or switches a rule on is the one it runs
as), insert and delete its actions, and only read events and runs. Events are written only by the
`security definer` triggers `opportunities_automation_stage` (stage changed) and
`inventory_items_automation_low` (stock crossed its reorder level) through `app.automation_emit`,
and by `app.automation_emit_stale` (ungranted, called by the runner), and only while the business
has a live rule for that trigger. Migration `0149` adds triggers for a new contact (imports left
out), an invoice paid, a quote accepted, a ticket, a review and a leave request, and
`app.automation_emit_due(tenant, now)` (ungranted): schedules at their hour, birthdays, and
invoices, quotes and tasks that reached a rule's days, from 8am the business's time, up to six days
back and never from before `active_since`. Its events name their rule (`payload.automationId`).
`app.automation_answer(run, claim | release | sent | decline)` is the only way a session moves a
run: it needs `automations.manage` in the active business, and only the person who claimed a run
can finish it. Finished runs and handled events are kept 90 days.

### saved_views 🟡
Per-user saved filters/columns for lists and the board.

### public_rate_limits 🟢 (not tenant data; ADR-039)
Per-sender counters for the public forms, written only by `src/server/rate-limit.ts` through
`adminDb`. RLS is enabled with no policies, and `anon` and `authenticated` have no privileges.
```sql
bucket        text not null          -- one form or link, e.g. 'helpdesk:<tenant id>'
subject_hash  text not null          -- HMAC of the sender's address; never the address itself
window_start  timestamptz not null   -- start of the fixed one-hour window
hits          integer not null default 1
primary key (bucket, subject_hash, window_start)
index (window_start)                 -- for sweeping windows older than a day
```

### website_enquiries 🟢 (not tenant data; ADR-052)
Messages from the public website's "Let's talk" form. Written by `src/modules/enquiries/public.ts`
(no session, insert only, behind a honeypot and per-sender and hourly limits) and read or updated
by platform owners in `/platform/enquiries`, both through `adminDb`. RLS is enabled with no
policies, and `anon` and `authenticated` have no privileges.
```sql
id             uuid pk default gen_random_uuid()
name           text not null
email          text not null            -- lower-cased
phone          text
company        text not null
business_type  text                     -- free text: the public site stays industry-neutral
team_size      text                     -- one of TEAM_SIZES in src/modules/enquiries/schemas.ts
message        text not null
channel        text                     -- how they came to the website, as on website_events (ADR-149)
source         text
campaign       text
status         text not null default 'new' check (status in ('new', 'contacted', 'closed'))
handled_by     uuid                     -- the platform owner's auth user id
handled_at     timestamptz
created_at     timestamptz not null default now()
index (created_at)
```

### website_events 🟢 (not tenant data; ADR-149)
What happens on the public website, counted without knowing who: no address, browser string, cookie
or visitor number, hashed or not. Written by `src/modules/website-analytics/collect.ts` (no session,
insert only, behind per-sender and site-wide hourly limits) and read by platform owners in
`/platform/analytics`, both through `adminDb`. Rows older than 25 months are swept on about one
write in a hundred. RLS is enabled with no policies, and `anon` and `authenticated` have no
privileges.
```sql
id          bigint pk generated always as identity
kind        text not null check (kind in ('page_view', 'contact_seen', 'form_started'))
path        text not null            -- one of WEBSITE_PAGES
is_visit    boolean not null default false  -- a page view that began a visit (from outside)
channel     text                     -- search | ai | social | paid | email | referral | direct
source      text                     -- the site's name or host, or the link's utm_source
campaign    text                     -- the link's utm_campaign
device      text not null check (device in ('phone', 'tablet', 'computer'))
country     char(2)                  -- from Vercel's request header
created_at  timestamptz not null default now()
check (not is_visit or kind = 'page_view')
index (created_at)
```

### platform_audit_logs 🟢 (not tenant data; ADR-056)
What platform owners did that no business's own `audit_logs` can hold: today, deleting a business,
whose audit log is deleted with it. Written by `src/modules/platform/service.ts` through `adminDb`
in the same transaction as the deletion. `business_id` deliberately has no foreign key, and is not
called `tenant_id`, so the row outlives the business and is never mistaken for its data. RLS is
enabled with no policies, and `anon` and `authenticated` have no privileges.
```sql
id             uuid pk default gen_random_uuid()
actor_user_id  uuid not null            -- the platform owner's auth user id
actor_email    text not null
action         text not null            -- 'business_deleted'
business_id    uuid                     -- no FK: the business may be gone
business_name  text
context        jsonb not null default '{}'  -- e.g. { slug, rows, members }
created_at     timestamptz not null default now()
index (created_at)
```

### service_agreements 🟢 (not tenant data; ADR-047)
The agreement between Meroidea and the businesses it serves. A published version is never
edited; new wording is a new version. Written only through `adminDb` by the platform console.
RLS on; `authenticated` may read a version that an accepted `tenant_agreements` row it can see
points at.
```sql
id            uuid pk
version       integer not null unique   -- 1, 2, 3…
title         text not null
body          text not null             -- "## " lines are headings, blank lines split paragraphs
published_by  uuid not null             -- the platform owner's auth user id
published_at  timestamptz not null default now()
```

### tenant_agreements 🟢 (ADR-047)
One request to a business's admin to accept the agreement, and the record of their acceptance.
Written only through `adminDb` (the console, and `src/modules/platform/agreement-public.ts` from
the link's secret). RLS: `select` for members holding `settings.manage` in that tenant, and only
the columns `id, tenant_id, agreement_id, recipient_name, recipient_email, sent_at,
accepted_at, accepted_name` are granted, so the link's hash and the recorded IP and browser are
never readable through a session.
```sql
id                  uuid pk
tenant_id           uuid not null fk tenants
agreement_id        uuid not null fk service_agreements   -- the exact version shown
recipient_user_id   uuid not null       -- the admin login the acceptance opens
recipient_name      text not null       -- must be typed to accept
recipient_email     text not null
token_hash          text unique         -- SHA-256 of the link's secret; null once accepted
token_expires_at    timestamptz         -- 14 days after sending
sent_at             timestamptz not null default now()
accepted_at         timestamptz
accepted_name       text
accepted_ip         text
accepted_user_agent text
created_at          timestamptz not null default now()
unique (tenant_id, id)
unique (tenant_id) where accepted_at is null   -- at most one open request per business
```

### audit_logs 🟢
Append-only.
```sql
id            bigint generated always as identity primary key
tenant_id     uuid not null
actor_user_id uuid
actor_type    text not null default 'user'   -- user | system | integration | api
action        text not null                  -- 'create' | 'update' | 'delete' | 'restore' | 'stage_change' |
                                             -- 'owner_change' | 'export' | 'import' | 'download' | 'permission_change' | 'login'
entity_type   text not null
entity_id     uuid
changes       jsonb        -- {field: [old, new]} — diffs only; sensitive values masked
context       jsonb        -- {request_id, route, import_job_id…}
ip            inet
user_agent    text
created_at    timestamptz not null default now()
index (tenant_id, entity_type, entity_id, created_at desc)
index (tenant_id, actor_user_id, created_at desc)
index (tenant_id, created_at desc)
```
`UPDATE`/`DELETE` revoked from `authenticated`. When it grows, partition by month.

Read only with `audit.view` in the active business (policy `audit_read`, migration `0071`,
ADR-063); a member appends their own entries through `audit_append`. Features that need part of the
log without `audit.view` go through `security definer` functions that return only that part:
`app.record_field_changes(entity_type, entity_id, limit)` (who, when and field names for a contact's
or opportunity's timeline, to its view permission), `app.contacts_merged_into(contact)` (§4,
erasure) and `app.audit_actor_names(user_ids)` (names of present and former members for the viewer,
to `audit.view`, which only the Admin role may hold: ADR-119, migration 0125). The viewer is
Settings › Audit log, `/settings/audit-log` (`src/modules/audit`).

### report_access_logs 🟢 (ADR-120, migrations `0126`–`0127`)
The permanent record of the report library: every report generated, downloaded or discussed with
MeroAI. Append-only, like `audit_logs`, but its own table so the Admin can read "who looked at which
figures" in one place and so the record outlives the business's other settings.
```sql
id            uuid primary key default gen_random_uuid()
tenant_id     uuid not null references tenants(id) on delete restrict
user_id       uuid not null       -- no FK on purpose: the row outlives the membership
user_name     text not null       -- stamped by the trigger from users.full_name (or email)
role_name     text not null       -- stamped: the person's role at that moment
is_support    boolean not null default false   -- stamped: a platform owner's support seat
action        text not null       -- view | download_pdf | download_csv |
                                  -- ai_summary | ai_compare | ai_analysis | ai_question
report_key    text not null       -- catalogue key (src/modules/reports/catalog.ts)
report_title  text not null
category      text not null       -- financial | people | inventory | compliance | sales
period_label  text not null       -- "1 Jul 2026 to 31 Dec 2026", "As at 30 Jun 2026", …
parameters    jsonb not null default '{}'  -- period and options as the report's address holds them
row_count     integer not null default 0 check (row_count >= 0)
created_at    timestamptz not null default now()   -- stamped: the database's own time
unique (tenant_id, id)
index (tenant_id, created_at), index (tenant_id, user_id, created_at),
index (tenant_id, report_key, created_at)
```
- Grants: `select, insert` to `authenticated` only. Policies: `report_access_logs_read` (active
  business and `audit.view`, so the Admin alone) and `report_access_logs_append` (active business,
  `user_id = auth.uid()`, and `reports.library`).
- `app.report_access_logs_stamp` (before insert, `security definer`) overwrites the name, role,
  support flag and time from the membership, so nothing in the request can change who or when; it
  refuses a row for someone who is not a member.
- `app.report_access_logs_permanent` refuses every `UPDATE`, and every `DELETE` unless the business
  is already suspended (deleting a business, ADR-056); a statement trigger refuses `TRUNCATE`. The
  service role is bound by these too.
- What a person asks MeroAI is never stored here or in `audit_logs` (ADR-074): only the mode, the
  report and the period. Downloads also write an `export` audit row and MeroAI an `ai_assist` row,
  in the same transaction.

---

## 9. Tenant configuration (JSONB on `tenants`)

`labels` — any object can be renamed; missing keys fall back to code defaults.
```json
{
  "contact":      { "singular": "Student",     "plural": "Students" },
  "opportunity":  { "singular": "Application", "plural": "Applications" },
  "organization": { "singular": "Institution", "plural": "Institutions" },
  "partner":      { "singular": "Partner",     "plural": "Partners" },
  "product":      { "singular": "Package",     "plural": "Packages" }
}
```

`settings` — validated by a Zod schema in `src/lib/tenant/settings.ts`.
```json
{
  "staleAfterDays": 7,
  "consultantCanSeeUnassigned": true,
  "duplicateCheck": { "email": true, "phone": true, "fuzzyName": true },
  "organizationTypes": ["institution", "agency", "company"],
  "workingHours": { "start": "09:00", "end": "18:00", "days": [0,1,2,3,4,5] },
  "fiscalYearStartMonth": 1
}
```

---

## 10. Business rules enforced in services

| Rule | Where |
|---|---|
| Stage change: close current `stage_history` row, open a new one, set `stage_entered_at`, sync `status`/`closed_at`, log `stage_changed` activity, audit. Moving to `lost` requires a lost reason. Moving out of won/lost reopens. | `opportunities/service.ts moveStage()` |
| Document gate (ADR-106): moving forward into a stage, or opening an opportunity in a stage other than its pipeline's first, needs that stage's documents verified or waived; the error names each one and its status. Moving back is never gated. | `opportunities/service.ts performMove()` / `openOpportunity()`, `documents/service.ts assertStageDocuments()` |
| Stage must belong to the opportunity's pipeline. Changing pipeline requires choosing a stage in the new pipeline. | same |
| Item stage change: same history/activity/audit pattern, the activity on the parent's timeline. Item stages carry no gates of their own. If the new stage has `advances_parent_to_stage_id` and the parent is `open` in an earlier stage of that pipeline, the parent moves there in the same transaction, through the parent stage's own gates (required fields, checklist, approval), recorded as the person who moved the item. A gate that is not met leaves the parent where it is and says why; a stage needing approval becomes a request. Never moves the parent backwards (ADR-058). | `opportunities/item-service.ts moveItemStage()`, `service.ts advanceFromItem()` |
| `expected_revenue`: what was entered, else `base_amount × revenue_rate / 100`, rounded half up to the cent in integer arithmetic. | `opportunities/item-revenue.ts` |
| An opportunity that has items can be marked **won** only once one of them is won; one with no items is unaffected. (Not built: offering to withdraw open items when the opportunity is lost.) | `moveStage()` / `performMove()` |
| Source of type `partner` ⇒ `partner_id` required. | opportunity/contact Zod + service |
| New opportunity or item: add the required types' `document_requirements` at every level, never duplicating (`app.ensure_document_checklist`). Late-required types are added from the checklist's "Add them". | `openOpportunity()` / `createItem()`, `documents/service.ts` |
| Upload: ticket for a server-chosen path, then the finish step checks the path, size and leading bytes, deletes refused objects, and moves the requirement to `received`. Verifying needs a live file; rejecting needs a reason; removing the last file of a verified requirement needs `documents.verify` and returns it to pending. Every download writes an audit row; sensitive types need `documents.download`. | `documents/service.ts` |
| Owner change: audit + `owner_changed` activity + notification to new owner. | `assignOwner()` |
| Duplicate check: `email_normalized` or `phone_e164` exact match ⇒ strong duplicate; `similarity(full_name) > 0.6` and same DOB ⇒ possible. Returns match + owner **name only** (via the `security definer` function `app.find_contact_duplicates`) so a consultant learns "already owned by Sarah" without seeing the record; the record id is added only when the viewer's `contacts.view` scope covers it. Create returns `DUPLICATE` until the user confirms ("create anyway"), which is noted in the audit context. | `contacts/duplicates.ts` |
| Interaction activity ⇒ bump `last_activity_at` on contact + opportunity. | `activities/service.ts` |
| Task create/complete/cancel ⇒ recompute `opportunities.next_task_due_at`. | `tasks/service.ts` |

---

## 11. Row Level Security

### Why RLS matters even though the app filters by tenant

1. Supabase publishes the `public` schema through its REST API using the **public**
   (publishable/anon) key that ships to every browser. Any table without RLS is readable and
   writable by anyone who opens dev tools. **RLS on every table, no `anon` policies.**
   Additionally, remove `public` from the Data API's exposed schemas (Dashboard → API settings)
   since the app never uses PostgREST for data.
2. It's the backstop that makes a forgotten `where tenant_id = …` a non-event instead of a breach.

### How Drizzle queries get RLS applied

Drizzle connects with `DATABASE_URL` as the `postgres` role, which **bypasses RLS**. So
every user-driven query runs through `withRls()`:

```ts
// src/server/db/with-rls.ts  (sketch — implement per current Drizzle + Supabase docs)
export async function withRls<T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      select set_config('request.jwt.claims', ${JSON.stringify(ctx.claims)}, true),
             set_config('app.tenant_id', ${ctx.tenantId}, true);
      set local role authenticated;
    `);
    return fn(tx);
  });
}
```
`set_config(..., true)` and `set local` last only for the transaction, which works with
Supabase's transaction pooler (port 6543; `prepare: false` in postgres.js).

`adminDb` (no role switch) exists for migrations, seeds, cron, and verified webhooks, lives
in `src/server/db/admin.ts`, and must never be imported from a module that serves user requests.

### Helper functions (schema `app`, `security definer`, `stable`)
```sql
app.user_id()          → auth.uid()
app.tenant_ids()       → setof uuid: tenants where the user has an active membership
app.active_tenant_id() → current_setting('app.tenant_id', true)::uuid
app.has_permission(tenant uuid, perm text) → boolean   -- false while perm's feature is off
app.permission_feature(perm text) → text               -- feature a permission needs; null = always
app.feature_enabled(tenant uuid, feature text) → boolean
app.my_context(preferred uuid) → the signed-in person's workspace, live grants, features,
                                 support flag, clock-in location and team members, in one row,
                                 plus minimum_user_age and age_status
app.user_age_status(tenant uuid, person uuid) → 'ok' | 'unknown' | 'under_age'   -- not callable by sessions
app.declare_date_of_birth(tenant uuid, birth date) → saves the caller's date of birth, once
```

### Minimum age (ADR-131)
`app.user_age_status` compares the business's minimum with the younger of the date the person gave
and the date on their staff record in that business, on today's date in the business's timezone.
Support seats are always `ok`. `app.tenant_ids()` and `app.has_permission()` leave out businesses
where the person is `under_age`, so every policy built on them refuses at the database too.
`unknown` (not asked yet) is held at `/age-check` by the application and is not refused in SQL.

### Feature switches (ADR-038)
Every table owned by exactly one feature also has a restrictive policy, ANDed with the
permissive ones, so its rows vanish while the platform owner has the feature switched off:
```sql
create policy feature_switch on contacts as restrictive for all to authenticated
  using      ((select app.feature_enabled((select app.active_tenant_id()), 'contacts')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'contacts')));
```
Covered (per sub-module since ADR-118, migration 0124): contacts (`contacts`, `contact_links`,
`custom_field_definitions`, `email_templates`, `lead_reasons`, `lead_sources`, `lead_statuses`,
`lead_sub_sources`, `sequences`, `sequence_enrollments`, `duplicate_dismissals`), leads
(`lead_intake_events`, `routing_rules`, `web_forms`), imports (`import_batches`), organizations
(`organizations`, `contact_organizations`), opportunities (`opportunities`, `opportunity_contacts`,
`opportunity_items`, `pipelines`, `pipeline_stages`, `stage_history`, `stage_approvals`,
`lost_reasons`), checklists (`documents`, `document_types`, `document_requirements`,
`document_requests`, `document_request_items`, `pipeline_stage_documents`), staff
(`employee_documents`, `employee_notes`, `employee_availability`), partners, quotes,
suppliers (`suppliers`, `supplier_items`), orders (`purchase_orders`, `purchase_order_lines`),
automations (`automations`, `automation_actions`, `automation_runs`), helpdesk, reviews, recruitment, `project_tasks` and `task_time_logs`, inventory, purchasing,
the document library, expenses, invoices and time off. Shared tables (`employees`, `rosters`,
`roster_shifts`, `payslips`, `time_entries`, `tasks`, `activities`, `projects`) rely on
`has_permission` and the application.

### Standard policy (every tenant-owned table)
```sql
alter table contacts enable row level security;

create policy tenant_isolation on contacts
  for all to authenticated
  using      (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids()))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids()));
```
Wrapping calls in `(select …)` lets Postgres evaluate them once per statement, not per row.

**Policies are not privileges.** Because the Data API's auto-grant is switched off, every table
also needs `grant … to authenticated` in the same migration — RLS then narrows which rows those
verbs may touch. `tenant_subscriptions` is `select` only (changed by the platform console).
`tenants` is `select`, plus `update` of only `timezone`, `default_currency`, `default_country`,
`settings`, `labels` and `updated_at`, behind the `tenant_settings` policy that requires
`settings.manage` in the active business; who the business is, its features, status and location
stay with the platform console (migration `0067`, ADR-059). `users` is `select`, plus `update` of
only `full_name`, `phone`, `avatar_path` and `updated_at` on one's own row: `email` is the login's
and never writable from a session. `audit_logs` is `select, insert` so it stays append-only. Business records with soft delete (`contacts`, `organizations`, …) get
`select, insert, update` only — no `delete`.
A hosted project may have been created with the auto-grant on; migration `0054` resets every
`public` table to exactly the grants the migrations give (`anon` gets nothing) and revokes those
default privileges, and `tests/db/database.test.ts` fails if `anon` gains any privilege, a
soft-deleted table gains `delete`, or anyone gains `truncate`.

`audit_logs` also has an insert policy (`audit_append`, migration `0006`): a member may append
rows only for their active tenant, with `actor_user_id` = themselves and `actor_type = 'user'`.
System, integration and API rows are written through `adminDb`. Reading needs `audit.view`
(`audit_read`, migration `0071`, ADR-063).
Outside `withRls` the GUC is unset, `active_tenant_id()` is null, and every policy denies —
so PostgREST access with a user token also sees nothing.

Non-tenant tables: `users` — a user can read profiles of users who share an active tenant and
update only their own row. `tenants` — members can read their tenants; updates only via
`adminDb` in the settings service after a `settings.manage` check.

### Phase 1 vs later

| Concern | Phase 1 enforcement | Hardening (milestone 13 / Phase 3) |
|---|---|---|
| Tenant isolation | **RLS** + app filter | same, plus automated isolation test on every table in CI |
| Record scope (own/team/all) | App layer: `scopeFilter()` + tests | Mirror scope in RLS via `app.can_view(tenant, perm, owner_user_id)` |
| Audit immutability | Revoke UPDATE/DELETE | Same |
| Storage | Private bucket, server-issued signed URLs only | Same |

Required test (tests/db/tenant-isolation.test.ts): for every table with `tenant_id`, a user
in tenant A running through `withRls` sees 0 rows of tenant B and cannot insert a row with
tenant B's id. The test enumerates tables from `information_schema` so new tables are covered automatically.

---

## 12. Scheduled jobs (Supabase pg_cron)

Defined in custom migrations; each calls a SQL function that inserts `notifications` with a `dedupe_key`.

| Job | Schedule | Does |
|---|---|---|
| `notify_tasks_due` | every 15 min | tasks with `remind_at` or `due_at` in the next 30 min → `task_due_soon` |
| `notify_tasks_overdue` | hourly | open tasks past due → `task_overdue` (once per task per day) |
| `notify_stale_opportunities` | hourly; acts for tenants where local time is 08:00 | open opps with `last_activity_at` older than stage/tenant threshold → owner |
| `app.sweep_document_alerts` 🟢 (migration `0105`) | daily with the lead alerts (`/api/cron/lead-alerts`), and at most every 15 minutes while the business's people use the app | received or verified documents 60 days before expiry (`document_expiring`) and on expiry, within 30 days of the date (`document_expired`); pending or rejected ones past their due date, within 7 days (`document_overdue`). To the record's owner (the contact, else the item's or the opportunity's owner) when they hold `documents.view`, otherwise to everyone who verifies documents business-wide. One notice per requirement and date (dedupe key); emailed without names. Closed opportunities, lost items (`0109`; won items are still chased, as on the Checklists page), deleted and erased contacts are skipped |
| `app.sweep_staff_document_alerts` 🟢 (ADR-133, migration `0135`) | with the lead alerts: daily, and at most every 15 minutes while the business's people use the app | staff documents that have been checked, not replaced, of staff who have not ended: one notice at 60, 30 and 7 days before expiry (`staff_document_expiring`) and once expired, within 30 days (`staff_document_expired`), to every active holder of `employees.manage` except the person; the person gets their own (`my_document_expiring`, `my_document_expired`), except for category `other`. All are emailed too |
| `app.claim_staff_document_emails` 🟢 (ADR-133, migration `0135`) | daily, straight after | the same stages for staff with no active login: returned once each to `staff-files/reminders.ts`, which emails the address on their staff record, and released again if sending fails |
| `purgeExpiredDocumentBin` 🟢 (ADR-110) | daily, `/api/cron/document-bin` (vercel.json, 15:40 UTC) | for every business, documents in the Bin for 30 days or more: `app.library_bin_purge` marks each removed for good and returns its version paths (minus any a signature request pinned); a system `delete` audit row (`permanent: true, bin: 'expired'`) in the same transaction; the objects are removed after the commit. The row stays as the record of what was deleted, by whom and when (`files/bin-sweep.ts`) |
| `removeAbandonedUploads` 🟢 (ADR-106) | daily, `/api/cron/document-uploads` (vercel.json) | removes objects in the `documents` bucket shaped like checklist uploads (`{tenant}/contacts/{contact}/{uuid}.{ext}`) or staff documents (`{tenant}/staff/{employee}/{uuid}.{ext}`) that are older than 24 hours and named by no `documents` or `employee_documents` row, removed rows included: an upload whose finish step never ran. Reads `storage.objects` through the privileged connection (`documents/upload-sweep.ts`) |
| `runDailyAwardRates` 🟢 (ADR-140) | daily, `/api/cron/award-rates` (vercel.json, 18:20 UTC) | updates `award_data`: awards in use first, then new or changed ones, then the rest every 14 days, stopping when its time is up and carrying on the next day. Then checks everyone employed under an accepted agreement in Australia, adds `employee_award_rates` rows where a rate changed or a junior had a birthday, and notifies the person and whoever manages staff (`hiring/award-daily.ts`) |
| `runAllAutomations` 🟢 (ADR-114, ADR-148) | hourly, `/api/cron/automations` (vercel.json `schedules`, up to 15 minutes late), and daily with the lead alerts (`/api/cron/lead-alerts`) as a backstop; for one business at most every 15 minutes while its people use the app (`sweepIfDue`); and right after any Server Action that leaves an event waiting (`after()`) | `app.automation_emit_stale` records quiet opportunities and `app.automation_emit_due` what the clock starts, for businesses with such a rule. Runs whose wait is over go on; a run stuck for 10 minutes is marked failed, never redone; an email nobody approved in 14 days is dropped. Then waiting events are claimed (`for update skip locked`, 10-minute claim, 5 tries) and each matching rule runs as its `run_as_user_id` through the module services (`automations/runner.ts`, allowed `adminDb` only to read rules and events and write runs). Prunes runs and events older than 90 days |
| `purge_soft_deleted` 🟡 | weekly | hard-delete rows soft-deleted > 90 days (and their files) |
| `sla_sweep` 🟢 | every 5 min | `app.sla_sweep()` (ADR-069): sets `*_breached_at` on running targets past due, and notifies (`sla_at_risk`, `sla_breached`, dedupe key per ticket and target) the assignee, the policy's escalation person on a breach, or everyone with `tickets.manage` when nobody else applies. Scheduled by migration `0078` where `pg_cron` is available |
| `calendar_reminder_sweep` 🟢 | every 5 min | `app.calendar_reminder_sweep()` (ADR-150): notifies (`calendar_reminder`, dedupe key per entry, day and time) the owner of a due reminder and whoever it is shared with, if their role has `calendar.view`. With no time it is due at 8:00 am in the business's timezone. Over an hour late, it is dropped. Scheduled by migration `0153` where `pg_cron` is available |

pg_cron runs in UTC. "Tenant local time" jobs run hourly and select tenants whose
`now() at time zone tenants.timezone` is in the target hour — this handles Sydney's daylight
saving and future tenants in other time zones.

---

## 13. Seed / demo data (`src/db/seed.ts`)

Synthetic only. Idempotent (safe to re-run). Uses a fixed random seed so demos are stable.

- Tenant: **ABC Education Consulting**, Sydney — `Australia/Sydney`, AUD, country AU, locale en-AU.
- Roles: owner, manager, consultant, ops (matrix in `permissions.md`).
- Users (password set via Supabase admin API, printed once): admin@example.com, manager@example.com,
  sarah@example.com, james@example.com, emily@example.com, ops@example.com. Team "Sydney" (manager + 3 consultants).
- Labels: Student / Case / Application (item) / Institution / Partner / Course & Package (product).
- Case pipeline "Study Abroad": New Lead · Contacted · Consultation Booked · Consultation Done ·
  Application in Progress · Application Submitted · Offer Received · Enrolled (won) · Lost (lost).
- Item pipeline "Applications": Preparing · Submitted (→ case "Application Submitted") ·
  Conditional Offer (→ case "Offer Received") · Unconditional Offer · Offer Accepted · CoE Issued ·
  Enrolled (won) · Rejected (lost) · Withdrawn (lost) · Deferred (open).
- Lost reasons — cases: Not responsive · Chose competitor · Financial · Visa refused · Not eligible · Postponed · Spam/invalid.
  Applications: Rejected by institution · Student declined offer · Visa refused · Did not meet conditions.
- Sources: Facebook, Instagram, TikTok, Website, Google, Referral, Partner, Walk-in, Education expo, CSV import.
- Partners: ABC Education Agency (10% of commission), Global Student Services (flat per enrolment), XYZ Migration (15% of service fee).
- Institutions: 10 fictional institutions — 6 in AU (universities + colleges), 2 UK (GBP), 2 CA (CAD).
- Products: service packages (Study Consultation, Full Application Service, Visa Support) with AUD fees;
  ~20 fictional courses linked to institutions with tuition fees and commission rates (10–20%).
- Custom fields — contact: Nationality (select), Onshore/offshore (select), Current visa (select), Visa expiry (date),
  Preferred level (select), Preferred field of study (text), Highest qualification (select), GPA/percentage (number),
  English test (select), English score (number), Passport number (text, sensitive).
  Case: Target intake (select), Destination countries (multi-select), Budget (currency).
  Application: Intake (select), Campus (text), Onshore/offshore at application (select), CRICOS code (text), Study duration (number).
- Document types — contact: Passport, Academic transcripts, English test result, CV.
  Case: Service agreement, Genuine Student (GS) statement, Financial documents, OSHC.
  Application: Application form, Offer letter, Acceptance form, CoE.
- 80 contacts (mixed nationalities, onshore and offshore; phones from ACMA's reserved fictional ranges
  or clearly fake international numbers; `@example.com` emails), ~95 cases, ~160 applications (1–4 per
  case), realistic funnel with some stale cases and partner referrals, 400+ activities over 120 days,
  150 tasks (some overdue), stage history consistent with dates.
