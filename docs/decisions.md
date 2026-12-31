# Architecture Decision Records

Short records of decisions that shape the codebase. New decisions get a new number;
superseded ones are marked, not deleted.

---

### ADR-001 · Modular monolith on Next.js + Supabase + Drizzle
**Decision:** One Next.js app; Supabase for Postgres, Auth, Storage, and scheduled jobs;
Drizzle for schema, queries, and migrations.
**Why:** One developer with Claude Code. Owning the schema in TypeScript (Drizzle) keeps the
data model portable and ours; Supabase removes auth/storage/infra work.
**Consequence:** No extra services until a measured need exists (see `roadmap.md` non-goals).

### ADR-002 · No separate Lead object
**Decision:** A lead is a Contact plus an Opportunity in the pipeline's first stage. Junk leads
go to Lost with reason "Spam/invalid".
**Why:** The requested pipeline starts at "New Lead", and consultants shouldn't have to
"convert" anything. One board shows the whole funnel; reports stay simple.
**Trade-off:** Opportunity counts include unqualified leads — reports use stage-reached
metrics, so this is visible rather than hidden.

### ADR-003 · Custom field values in JSONB, not an EAV table
**Decision:** `custom_fields jsonb` column on each extensible entity; definitions in
`custom_field_definitions`; values validated by a Zod schema generated from definitions.
**Why:** The EAV table in the original plan (`custom_field_values` with `value_text/number/…`)
needs one join per field on every list, makes filtering/sorting/import/export painful, and
is a well-known source of CRM performance problems. JSONB reads with the row, filters with
`->>`, indexes with GIN or expression indexes, and maps 1:1 to CSV columns.
**Trade-off:** Types aren't enforced by Postgres — enforced by the single Zod builder instead.

### ADR-004 · Memberships instead of `users.tenant_id`; permission catalog in code
**Decision:** `users` is global; `tenant_memberships(tenant_id, user_id, role_id, team_id)`
links users to tenants. Permission keys are a TypeScript catalog; the DB stores only
`role_permissions(role_id, permission, scope)`.
**Why:** Resale is 6–12 months out. Resellers, partner staff, and our own support staff will
need access to more than one tenant; changing `users.tenant_id` to a join table later touches
every auth path. A `permissions` table adds nothing a typed constant doesn't, and a typed
constant makes typos a compile error.

### ADR-005 · Record scope (own / team / all) as part of every grant
**Decision:** Each record permission carries a scope. Enforced in one helper (`scopeFilter`).
**Why:** The original plan had permissions but no data scope, which can't express
"consultants see only their own leads" or "managers see their team". This is the single most
common permission request in CRMs.

### ADR-006 · RLS applies to Drizzle queries via `withRls`; RLS is the tenant wall
**Decision:** User-driven queries run in a transaction that sets `request.jwt.claims`,
`app.tenant_id`, and `role authenticated`. RLS policies enforce tenant isolation on every
table. Record scope is enforced in the app layer in Phase 1 and mirrored into RLS later.
**Why:** Drizzle's `DATABASE_URL` connects as `postgres`, which bypasses RLS entirely — so
without this, the RLS policies in the original plan would never run for app queries. Scope-in-RLS
is deferred because roles will change a lot early on and per-row permission functions are
harder to debug; tenant isolation is not deferred because it's the resale-critical guarantee.

### ADR-007 · RLS on every table; Data API not used for data
**Decision:** Every table has RLS enabled with no `anon` policies. Remove `public` from the
Supabase Data API's exposed schemas. The browser uses Supabase only for auth.
**Why:** Supabase exposes `public` over REST with a key that is shipped to every browser. A
Drizzle-created table without RLS is readable by anyone.
**Consequence:** Grants are explicit per migration. A project created with Supabase's default
"expose new tables" privileges is brought back to them by migration `0054`; every policy except
the self/colleague ones on `users` and the agreement reads also needs `app.tenant_id`, which only
`withRls` sets, so a user token sent straight to the Data API sees nothing.

### ADR-008 · Local development on the Supabase CLI stack, not plain Docker Postgres
**Decision:** `npx supabase start` runs Postgres + Auth + Storage + pg_cron locally.
**Why:** Plain Postgres lacks the `auth` schema, `authenticated` role, `auth.uid()`, Storage, and
pg_cron — so RLS, auth flows, and uploads couldn't be tested locally.
**Consequence:** Drizzle Kit remains the **only** migration tool; `supabase/migrations` stays
empty. After `supabase start`, run `npm run db:migrate && npm run db:seed`.

### ADR-009 · Stage history table
**Decision:** `stage_history` with one row per stage visit, for opportunities and their items.
**Why:** Time-in-stage, funnel conversion, and "stuck" reports need entry/exit times per stage.
Reconstructing them from activity JSON is slow and fragile.

### ADR-010 · Document checklist separate from files; server-issued signed URLs
**Decision:** `document_requirements` (what's needed + status) vs `documents` (files).
Private bucket, no storage policies for users; the server issues short-lived signed URLs after
permission checks, and audits downloads.
**Why:** "Pending" means no file exists yet, so status can't live on the file. Server-mediated
access keeps all authorization in one place.

### ADR-011 · Scheduled work via Supabase pg_cron
**Decision:** Reminders, overdue flags, and stale alerts are generated by pg_cron jobs calling SQL functions.
**Why:** The requirements need time-based notifications; "no background jobs" can't deliver
"task due in 30 minutes". pg_cron is included in Supabase at no cost and needs no new service.
Vercel Cron on Hobby runs at most daily. Trigger.dev (or similar) comes only with heavy
async work like 50k-row imports or email campaigns.

### ADR-012 · Composite tenant foreign keys
**Decision:** `(tenant_id, x_id) → x(tenant_id, id)` for all intra-tenant references.
**Why:** Makes it impossible — not just unlikely — for an opportunity in tenant A to reference
a contact in tenant B, even through a bug or a crafted request. Near-zero cost.

### ADR-013 · Soft delete for business records
**Decision:** `deleted_at` on contacts, organizations, opportunities, activities, tasks,
documents, partners, products. Purge after 90 days (Phase 2 job).
**Why:** Accidental deletes in a sales team are routine; audit requirements need history.

### ADR-014 · Email logging via BCC address before mailbox sync
**Decision:** Phase 2 starts with a per-user BCC/forward address that logs emails as
activities. Full Gmail/Outlook sync comes later.
**Why:** Works with any mail client, no OAuth. Gmail read access uses *restricted* scopes:
for an app used by other companies (resale), Google requires verification plus an annual
third-party security assessment. That's worth doing once there are paying tenants, not before.
An internal-only Google Workspace app avoids verification if we want Gmail sync for our own team sooner.

### ADR-015 · Hosting plan matches usage, not just price
**Decision:** $0 tiers for prototype/demo only. Before consultants enter real student data:
Vercel Pro + Supabase Pro (≈ $45/month).
**Why:** Vercel Hobby is limited to non-commercial use; Supabase Free has no backups and pauses
idle projects. Passports without backups aren't acceptable.

### ADR-016 · Tenant-configurable lists are tables, code states are enums
**Decision:** Stages, sources, lost reasons, document types, org types → tables/JSON config.
Task status, stage category, permission scope → Postgres enums.
**Why:** Anything a tenant may rename or extend must not require a migration.

### ADR-021 · Self-serve sign-up and provisioning are core, not Phase 3
**Decision:** A company subscribes on the marketing site, answers a few profile questions, and a
workspace is provisioned in one transaction (tenant, industry template, owner membership, team,
trial). See `onboarding.md`.
**Why:** This is the product's actual front door and the business model. Retrofitting it later
would mean rewriting auth, tenant resolution, seeding and billing at once.
*(Superseded by ADR-029 and ADR-047: the platform owner onboards each business; public sign-up
is closed.)*

### ADR-022 · Every workspace answers on its own branded address
**Decision:** `{slug}.meroidea.app` (wildcard DNS + TLS), with `/w/{slug}` as a fallback and
custom domains later. Invitation, verification and reset links all point at the workspace, and
its sign-in page carries the company's logo, name and colour — never the Meroidea marketing site.
**Why:** Staff of a customer should never see our marketing pitch; they should see their own
company. Supersedes the Phase 3 timing in ADR-017; `getTenantContext()` stays the only place
that resolves a tenant, so the change is contained.

### ADR-023 · Our own transactional email provider from day one
**Decision:** Invitations, verification, resets and notices are sent through Resend or SES on a
verified domain (SPF/DKIM/DMARC), using auth links generated server-side and our own templates.
**Why:** Supabase's built-in mailer is rate-limited and can't carry per-workspace branding. An
invitation is the first thing a customer's staff ever see of the product.

### ADR-024 · Stripe for subscriptions, entitlements enforced server-side
**Decision:** Stripe Checkout and Customer Portal; `tenant_subscriptions` mirrors status, seats
and period; plan entitlements (seats, storage, features) live in code and are checked on the
server before invites, uploads and gated features.
**Why:** Billing correctness is not worth building. Reversing the "no Stripe" line in ADR-001 is
deliberate: self-serve subscription is the business model.
*(Superseded for now by ADR-057: businesses pay the platform owner directly and access is
switched by hand; Stripe may come back as a new decision.)*

### ADR-025 · One platform, one login — not installable apps
**Decision:** Everything the business needs — sales, people, work, documents, finance,
resources, insight, admin — is part of one system. Modules exist for code organisation; they are
never sold, installed or enabled per tenant. What a person sees is decided by role and scope.
**Why:** The customer we're describing has nothing digital today and shouldn't have to assemble a
suite or decide which apps to buy. They sign in and their business is there. It also keeps one
person = one record across sales and HR, one timeline, and one audit log.
**Cost:** The surface area is large, so `roadmap.md` sequences it — but each part ships into the
same workspace, not as a separate product.

### ADR-017 · Tenant resolution isolated in `getTenantContext()`
**Decision:** MVP resolves the tenant from the user's membership (+ cookie if several).
Subdomains/custom domains arrive in Phase 3 by changing only this function and `proxy.ts`.
**Why:** Avoids baking `/t/[slug]/` into every route now while keeping the switch cheap.

### ADR-018 · Opportunity items with their own stage track (applications)
**Decision:** An opportunity (education: the student's *case*) has many `opportunity_items`
(education: *applications*, one per institution + course + intake). Items move through their own
configurable pipeline (`pipelines.object_type = 'opportunity_item'`) and carry their own revenue.
Item stages can push the parent case forward (`advances_parent_to_stage_id`).
**Why:** Students apply to several universities/colleges at once, each with its own outcome and
commission. One opportunity per application would scatter one student's sales relationship across
many cards and duplicate the early stages (contacted, consultation). One opportunity with no items
couldn't track per-institution offers or commissions.
**Generic:** Real estate = offers on several properties in one buyer deal; recruitment = candidate
submitted to several jobs. The code name stays neutral; labels make it "Application".

### ADR-019 · Two revenue streams: expected values in MVP, ledger in Phase 2, invoicing stays in accounting
> **Partly superseded by ADR-060:** Meroidea now keeps its own double-entry ledger under invoices and payroll. Expected revenue on opportunities is unchanged.

**Decision:** Direct revenue (service fee) on `opportunities.amount`; item revenue (institution
commission = tuition × rate, editable) on `opportunity_items.expected_revenue`. Phase 2 adds
`revenue_entries` (per-instalment expected → invoiced → received) and `partner_commissions`
calculated from **received** revenue. GST, invoices, and payments stay in the accounting system
(Xero integration later).
**Why:** The business earns both fees and commissions, and commissions usually arrive per study period,
months after enrolment. The owner needs forecast visibility now; exact cash tracking needs the
ledger; rebuilding accounting would be wasted effort and a compliance risk.

### ADR-020 · Hosted in Sydney
**Decision:** Supabase `ap-southeast-2`, Vercel functions `syd1`, tenant default `Australia/Sydney` / AUD / AU.
**Why:** Users and business are in Sydney; keeps personal data in Australia and query latency low.
Tenants in other regions later can still use this deployment (per-tenant timezone/currency), or a
second regional deployment if data-residency rules require it.

### ADR-026 · Hiring: one-time links, encrypted payroll details, guard rails not guarantees
**Decision:** A new hire accepts their contract and enters tax, bank and super details through a
one-time link, without an account. That path (`src/modules/hiring/public.ts`) uses the privileged
database connection; the link's secret (stored only as a SHA-256 hash, 14-day expiry) is the
credential, and every function starts from it and touches only the one contract it names.
Identifying numbers are encrypted in the application with a key held outside the database, and
each reveal to an admin is audited. Country rules (Australia only so far) live in
`src/modules/hiring/compliance.ts`; minimum rates come from the Fair Work Commission's pay
database when connected and are never hard-coded.
**Why:** People are hired before they can have a login, so RLS has no session to match — the same
situation as provisioning (ADR-021). App-level encryption means a database dump alone does not
expose tax file numbers. The rule checks stop required steps being skipped but cannot confirm a
classification, a rate for a junior, or contract wording is right, so anything the system cannot
know is a warning the admin must decide on, recorded in the audit log, not a silent pass.
**Consequences:** Losing `HR_ENCRYPTION_KEY` makes stored numbers unreadable. The public link has
no rate limiting yet. Contract wording is a starter template until a workspace supplies its own.

### ADR-027 · Supplier orders go through a channel interface; spreadsheets are read in-house
**Decision:** Placing an order talks only to `OrderChannel` (`src/modules/purchasing/channels.ts`).
Email via Resend is the one implementation; a supplier with an ordering API gets its own channel
registered there and named in `suppliers.order_channel`. Price lists are read from `.xlsx` and
`.csv` in the browser by a small reader in `src/lib/spreadsheet.ts`, not a spreadsheet library.
**Why:** Most suppliers take orders by email, but each API that exists is different, so the
honest abstraction is the seam, not a generic "API" setting that would let an admin point the
server at any URL. Reading only shared strings and first-sheet cell values is small and avoids a
new runtime dependency (the stack rule) and the known issues of the common spreadsheet packages.
**Consequences:** Old binary `.xls` files and password-protected workbooks are not readable.
Dates and number formats come through as Excel stored them, which is fine for names and prices.

### ADR-028 · Payslips are a record of hours and rate; tax is entered, not calculated
**Decision:** Authorising a roster drafts a payslip per linked employee as worked minutes × the
accepted contract's hourly rate, with super as a percentage chosen at authorisation. The tax
withheld is typed in by whoever runs payroll before release. The system applies no award
penalty rates, overtime, allowances or leave, and does not report to the tax office.
**Why:** Withholding schedules, award penalty rules and reporting obligations change yearly and
are exactly where a wrong figure is a legal problem. ADR-019 already keeps accounting in the
accounting system; the same holds for payroll calculation. What this module can do reliably is
tie pay to authorised hours and a signed contract rate, show staff their payslip, and keep it
unchangeable once released.
**Consequences:** A workspace still needs payroll software or tax tables for the withheld
amount. Salaried employees and anyone on the roster without a linked employee record are skipped
at authorisation and listed for the admin.

### ADR-029 · Platform-owner onboarding and per-business feature switches
**Supersedes:** the "never enabled per tenant" part of ADR-025 and self-serve sign-up in ADR-021.
**Decision:** Meroidea is operated by its owner for client businesses of different kinds. The
owner onboards each business from a platform console (`/platform`): creates the workspace and its
first admin login, and switches on the features that business needs. Feature keys live on
`tenants.features`; the catalogue and the map from permission family to feature are in
`src/lib/features.ts`. `loadTenantContext` drops any grant whose feature is off, so every page,
menu and action already guarded by a permission follows the switch. Public sign-up is refused at
the action *(and, since ADR-123, at the auth server itself)*. Platform owners are named by email
in the server-only `PLATFORM_ADMIN_EMAILS`.
To act inside a business, a platform owner starts support access: a real owner membership marked
`is_support`, recorded in that business's audit log and visible in its team list, removed on
leaving. Businesses remain isolated from each other exactly as before.
**Why:** A restaurant needs inventory and rosters but not a sales pipeline; a consultancy the
reverse. One codebase with switches serves both without forks. Onboarding by the owner fits a
sales-led, configured service better than self-serve. A visible support seat was chosen over a
hidden bypass so that RLS, the tenant wall, is never weakened and the client can see when their
data was accessed.
**Consequences:** RLS itself does not know about features: a switched-off feature is refused by
the application layer, and its rows stay in place for when it is switched back on. The marketing
site's "Start free", trial and pricing copy no longer match the model and need rewriting. A new
admin receives a temporary password; password change and reset (milestone 4) are still to build.

### ADR-030 · Office documents are edited through a self-hosted OnlyOffice Document Server
**Status:** Editing approach superseded by ADR-108 (2026-12-14). Storage, versions and audited
downloads still stand.
**Decision:** Documents (docx, xlsx, pptx, pdf) are stored in Supabase Storage and edited in the
browser by OnlyOffice Document Server (Community Edition), run as a separate container beside
the app (`docker-compose.onlyoffice.yml`). The app signs the editor configuration, serves the
file to the editing service through a short-lived signed link, and receives the edited file on
a callback that requires both a signed link and a token signed by the editing service. An edit
becomes one new version when the last person closes the document.
**Why:** Faithful editing of Office formats is a product in itself; building it in-house or
converting to simpler formats loses formatting. OnlyOffice is open source, self-hosted (files
never leave our infrastructure for a third party), supports co-editing, and its free edition
covers a small business. This is the one deliberate exception to "no second service": it holds
no business data of its own beyond working copies during an editing session.
**Consequences:** Production needs the container hosted and reachable by browsers and by the
app; the free edition allows 20 simultaneous editing connections. If the service is down,
documents can still be downloaded and uploaded. The callback fetches the edited file only from
the editing service's own address, so the endpoint cannot be used to make the app fetch
arbitrary URLs.

## ADR-031 — Staff logins: added directly, password chosen through a one-time link

**Decision.** A business's admin (`users.manage`) adds a person in Settings → Team or from a
staff profile. The login and an active membership are created at once; there is no pending
`invitations` row. The person receives a one-time link issued by Supabase Auth
(`auth.admin.generateLink`, type `recovery`) that lands on `/auth/confirm`, signs them in and
sends them to `/set-password`. The same link is used for "send a new password link" and for
"forgot password". We deliver the link ourselves (ADR-023); when no email provider is set up it
is shown once to the admin to pass on, and never stored.

**Why.** Nobody but the person ever knows their password, admins included. One mechanism covers
first sign-in, reset by an admin and self-service reset. Skipping the invitations table removes
an accept step that small businesses do not need; the table stays in the spec for when seat
limits or expiring invitations matter.

**Consequences.** An email address can hold one login, so a person already on the platform
cannot yet be added to a second business from this screen. Deactivating a membership is the way
to remove access; the auth user is kept so history stays attributed. Link lifetime is the auth
server's recovery-token setting.

## ADR-032 — Payslip hours: rostered or clocked, chosen per pay run

**Decision.** A pay run is still anchored on a published roster (it defines the period and is
what gets authorised and locked). When authorising, whoever runs payroll chooses whether the
hours come from the roster's shifts or from approved timesheet entries that started in the
roster's period. Paying from timesheets is refused while any entry in the period is still
running or waiting for a decision.

**Why.** Businesses that do not clock in keep working exactly as before; those that do are paid
for the time actually worked, which the roster-only version could not do. Refusing on
undecided entries means nobody is silently left unpaid.

**Consequences.** A business that pays from timesheets still needs a published roster for the
period. Penalty rates, overtime and leave loading are still not calculated (ADR-028).

## ADR-033 — Clocking in only at the workplace

**Decision.** The platform owner records a business's coordinates and a radius (default 10 m,
5–1000 m) on its page in the platform console (`tenants.location_latitude/longitude`,
`clock_radius_metres`). While a location is set, clock-in and clock-out must carry the device's
position; the server measures the distance (haversine, `src/lib/geo.ts`) and refuses anything
outside the radius, a missing position, or a reading the device itself rates worse than 100 m.
The distance in metres is stored on the entry (`clock_in_distance_m`, `clock_out_distance_m`);
the coordinates are not. Staff can no longer add or correct their own time by hand, since that
would bypass the check; managers still can.

**Why.** Hours that feed pay should be recorded at work. Storing only the distance keeps
people's whereabouts out of the database.

**Consequences and limits.** The position is reported by the person's own phone or browser, so
this deters casual misuse; it is not proof, and a determined person can fake a location. Phone
GPS is typically accurate to 5–20 m outdoors and worse indoors, so a 10 m radius will sometimes
refuse someone who is genuinely inside: the radius is adjustable per business for that reason.
Browsers only share location over HTTPS (or localhost) and after the person allows it.

## ADR-034 — Recruitment: a public apply page per job, hand-off into hiring

**Decision.** Each job opening has an unguessable public address (`/jobs/{token}`). The page and
its intake endpoint (`POST /api/jobs/{token}/apply`, multipart) have no session and use the
privileged client in `src/modules/recruitment/public.ts`, which only reads an open job's wording
and inserts one application. Protections: a hidden honeypot field, a per-job hourly cap, one
live application per email per job (a repeat is answered as success without revealing it),
Zod validation, and a résumé limited to PDF/DOCX ≤ 5 MB checked by its leading bytes. Applicants
are tracked through fixed stages; a successful applicant is handed to the existing hiring flow
(`/hiring/new?applicant={id}`), which stays the only place contracts and pay are set.

**Why.** Small businesses advertise wherever they like and need one link to collect replies.
Keeping contracts in hiring avoids a second, weaker path to employing someone.

**Consequences.** Applicants are not emailed by the system. Stages are fixed, not configurable.
Deleting an applicant removes their résumé from storage. The hourly cap is per job, not per
visitor, because no rate-limit store is in the stack. *(Superseded by ADR-039: a per-sender limit
now sits alongside the per-job cap, counted in Postgres.)*

## ADR-035 — Projects, task time and productivity

**Decision.** Project work lives in its own tables (`projects`, `project_tasks`,
`task_time_logs`), separate from CRM follow-up `tasks`. People time tasks assigned to them with
a start/stop timer (one running at a time, capped at 24 h) or by typing hours in. The
productivity report is computed on request from rosters, timesheets, task time and finished
tasks; nothing is stored. A figure is shown only when the viewer may see everyone's records of
that kind, otherwise a dash.

**Why.** Follow-ups hang off a contact or opportunity; project tasks hang off a project with
status, estimate and time. Mixing them would complicate both.

**Consequences.** "Activity tracking" here means recorded time and finished work. The platform
does not capture screenshots, keystrokes, apps or websites used: that needs software installed
on each person's device and raises consent and workplace-surveillance obligations.

## ADR-036 — Customer reviews by link and QR code

**Decision.** A business creates review links, each with an unguessable address (`/r/{token}`)
and a QR code for it. A customer rates 1–5, may add a comment, name and email, and may agree to
be contacted. The review is private to the business; it is not published anywhere. Intake
(`POST /api/reviews/{token}`) has no session and uses the privileged client in
`src/modules/reviews/public.ts`, with a honeypot, a per-link hourly cap and Zod validation. A
review with an email matching a CRM contact is linked to that contact. QR codes are generated
in-house (`src/lib/qr.ts`: byte mode, level M, versions 1–6) rather than adding a dependency.

**Why.** Small businesses want feedback at the counter and on receipts without sending
customers to a third party, and want to see which sign or message it came from.

**Consequences.** Reviews are unverified: anyone with the link can leave one, more than once.
They cannot be pushed to Google or other public sites. A link's address must stay under 106
bytes for the QR generator, which every address the platform produces does.

## ADR-037 — Helpdesk tickets with a public form and a customer page

**Decision.** Tickets are numbered per business, carry a priority with a first-reply target
(urgent 1 h, high 4 h, normal 24 h, low 72 h, in clock hours), a status, a category and an
assignee. Staff write replies the customer can see, or private notes. A business may switch on
one public contact form (`/support/{token}`); each ticket also has its own unguessable page
(`/support/ticket/{token}`) where the customer reads replies and writes back, which reopens the
ticket. Both public paths use the privileged client in `src/modules/helpdesk/public.ts`, never
return private notes, and are capped per hour. When email is configured, a staff reply is also
emailed with the link; otherwise staff copy the link to the customer.

**Why.** A customer needs a way to follow a request without an account, and the team needs one
queue with clear ownership.

**Consequences.** Customers cannot reply by email: incoming email is not read, so replies happen
on the ticket page. Targets are not business-hours aware and nothing is escalated automatically;
overdue tickets are flagged in the queue. All staff with `tickets.work` see all tickets.


## ADR-038 — Feature switches enforced by the database too

**Decision.** A switched-off feature is hidden by Postgres, not only by `loadTenantContext`.
Migration `0043` adds `app.permission_feature(perm)` (the SQL twin of `FAMILY_FEATURE` in
`src/lib/features.ts`) and `app.feature_enabled(tenant, feature)`. `app.has_permission` now
returns false for a permission whose feature is off, and `app.my_context` returns only live
grants. Every table that belongs to exactly one feature carries a restrictive `feature_switch`
policy, so its rows can be neither read nor written while the feature is off. Tables shared
across features (`employees`, `rosters`, `roster_shifts`, `payslips`, `time_entries`, `tasks`,
`activities`, `projects`) are left to `has_permission` and the application, because hiding them
would break a feature that is still on. The same migration makes `app.my_context` return the
feature list, support flag, clock-in location and team members, so building a request's context
is one query in one transaction instead of three.

**Why.** Every other rule in the design has a second layer in the database. Before this, a
service that forgot `requirePermission` would have exposed a switched-off module's data.

**Consequences.** A new permission family must be added to both `FAMILY_FEATURE` and
`app.permission_feature` (in a new migration); `tests/db/hardening.test.ts` fails if they differ.
A new table owned by one feature gets a `feature_switch` policy in its RLS migration. Pages that
read a feature's tables must check the feature first, as Settings now does for the pipeline.

## ADR-039 — Per-sender limits and capped bodies on public forms

**Decision.** Each public form keeps its hourly ceiling across all senders (raised to 200
tickets per form, 200 reviews per link, 100 applications per job) and adds a per-sender limit of
5 an hour. Senders are counted in `public_rate_limits`: fixed one-hour windows keyed by the form
and an HMAC of the sender's address (key derived from the server secret), incremented with one
atomic upsert. Old windows are swept on about one call in fifty. The address comes from
`clientAddress()` (`x-vercel-forwarded-for`, then `x-real-ip`, then the first `x-forwarded-for`
hop, valid IPs only). Every public route reads its body through `readBodyWithLimit()`, which
stops at the limit whatever `Content-Length` says, so a chunked request cannot get past the cap.
Over-limit requests get `RATE_LIMITED` and HTTP 429.

**Why.** A per-form ceiling alone let one script use up a business's allowance and lock its
real customers out. Rejecting a request by its declared length alone let a chunked upload
(which declares none) through.

**Consequences.** A distributed flood from many addresses can still reach a form's ceiling;
add a challenge such as Cloudflare Turnstile if that is ever seen. Off Vercel, the proxy in
front must overwrite the forwarding headers, or a sender can choose its own address. People
behind one shared address share its limit.

## ADR-040 — Rotating the staff details encryption key

**Decision.** Field ciphertext now names its key: `v2.<key id>.<iv>.<tag>.<body>`, where the key
id is a truncated SHA-256 fingerprint. `HR_ENCRYPTION_KEY` seals all new values;
`HR_ENCRYPTION_KEYS_PREVIOUS` (comma-separated) may only read. Original `v1` values, which name
no key, are read by trying each key, with GCM authentication picking the right one. The platform
console shows how many staff records are still on an older key and has a "Re-encrypt now"
control (`src/modules/hiring/key-rotation.ts`). It re-seals each row in its own transaction,
leaves values no configured key can open untouched, and writes a `platform` audit row per
business.

**Why.** A key that cannot be replaced has to stay valid forever, even after a suspected leak
or a staff change.

**Consequences.** To rotate: add the old key to `HR_ENCRYPTION_KEYS_PREVIOUS`, set the new key,
deploy, re-encrypt from `/platform`, confirm nothing is pending, then remove the old key.
Removing it before re-encrypting makes those values unreadable.

## ADR-041 — Rosters: teams, shift-by-shift publishing, and costed shifts with day loadings

**Decision.** The roster keeps its week or fortnight container, and gains four things.

1. **Teams** (`roster_teams`, `roster_team_members`) replace the free-text shift tag. Each
   business names and colours its own, and a person can only be rostered into a team they
   belong to. Existing tags were converted to teams with their people as members.
2. **Vacant shifts.** A shift may have no person yet (`user_id` null). It is never paid.
3. **Publishing is per shift.** Each shift records when staff were last shown it
   (`published_at`) and whether it has changed since (`unpublished_changes`). Staff see a shift
   only once it has been published; a shift added to a published roster stays hidden until the
   next publish. A change to an already-published shift is visible at once and stays flagged
   until published, which is when the person can be emailed. A removed published shift is kept
   flagged until its removal is published. Publishing can email each affected person their own
   shifts; mail is sent after the change is saved and never undoes it.
4. **Shift cost with day loadings.** A shift is costed as paid hours × the person's accepted
   contract hourly rate × a loading for the day it starts on. Each business sets its own
   Saturday, Sunday and public-holiday multipliers and keeps its own list of public holidays
   (`workforce_settings`, `public_holidays`). Breaks are a list of paid and unpaid breaks, filled
   in from the business's break rules unless set by hand; only unpaid breaks come off the hours.

**Why.** The owner asked for the roster to work the way the scheduling tool their clients
already know does: build by day, see the cost as you go, and publish changes without
re-announcing the whole week. A single weekend multiplier chosen by the business is honest about
what it is, where a built-in award table would claim an accuracy the platform cannot keep up to
date (the reasoning in ADR-028 still stands).

**Consequences.** This amends ADR-028 for **cost on the roster only**: payslips are still hours
× contract rate with no loading, so a roster's cost can be higher than the gross on the payslips
made from it until loadings are applied to pay, which is planned with the timesheet milestone.
A whole shift takes the loading of its start day; a shift that runs past midnight is not split.
Salaried staff and anyone without an accepted hourly contract are not costed. Cost is shown only
to someone who holds both `rosters.manage` and `employees.manage`. Loadings and break rules are
changed with `rosters.manage`. An edit to a published shift is seen by staff before it is
announced; a business that wants edits held back should move the roster back to draft first.

## ADR-042 — Award rates are read from the Fair Work pay database, by employment type

**Decision.** For anyone hired under a modern award, the rates Meroidea shows and checks pay
against are the Fair Work Commission's own published rows, read through its Modern Awards Pay
Database API (`src/server/fair-work.ts`) and shaped by `src/modules/hiring/award-rates.ts`:

- The **minimum for an ordinary hour depends on the kind of employment**. For a full-time,
  part-time or fixed-term employee it is the classification's base rate. For a casual it is the
  award's published casual rate, which includes the casual loading. Juniors and apprentices are
  separate classifications with their own rates. The offer check compares pay with that figure.
- The full **rate schedule** for the classification (ordinary and penalty rates, overtime,
  allowances) is stored on the contract (`employment_contracts.rate_schedule`), shown in the hire
  form and on the staff profile, and summarised in the contract wording at the date of the offer.
  It can be read again at any time from the staff profile; if the award has since risen above the
  agreed rate, the profile says so.
- **Roster cost** uses the award's whole-day rates (Saturday, Sunday, public holiday) for a
  person whose award publishes exactly one for that day, as a ratio of the award's ordinary rate
  applied to the person's agreed rate. The workspace's own loadings (ADR-041) remain the
  fallback for staff with no award or no such rate.

Only rows in force today are used, in their latest published edition, and every page of a result
is read. No dollar figure is typed into the code or multiplied out by it: where the database does
not publish a figure (a casual rate, a whole-day rate) the schedule says so and nothing is assumed.

**Why.** The previous check compared a casual's pay with the base rate, without the loading, and
read only the first page of an award's classifications. Rates change at least every July, and the
only defensible source is the Commission's own.

**Consequences.** The pay database gives rates, not rules. *When* a rate applies (the hour
overtime starts, minimum shift lengths, evening and night windows, split shifts, how penalties
combine, when an allowance is owed) is in each award's text and is **not** applied automatically:
roster cost covers whole-day rates only and is an estimate, and payslips are still hours × the
agreed rate (ADR-028). Tax and superannuation are unchanged. Which award and classification
covers a person remains the employer's decision; a wrong choice gives wrong rates. A contract
whose classification was typed in before the database was connected cannot be looked up.
Groups of rates are matched to casual or permanent employment by the Commission's wording of the
group title, which holds for the awards tested (restaurant, hospitality, retail, fast food,
clerks) but is a reading of text, so the source wording is always shown beside the figure.

## ADR-043 — Award rules are written down award by award, from the award's text

**Decision.** For an award whose rules have been encoded, Meroidea works out what each rostered
shift pays under the award. The first is the Restaurant Industry Award 2020 (MA000119), in
`src/modules/awards/ma000119.ts`, written from the Fair Work Commission's consolidated text
incorporating amendments to 1 July 2026. Each rule carries its clause number, and every pay line
shown names the clause it applies.

- The file holds **rules, never rates**. Dollar figures come from the person's rate schedule
  (ADR-042), found by the Commission's own wording. If a rate the rules need is not published,
  nothing is worked out and the screen says which rate is missing.
- A person's shifts are costed **together for the roster period**, because overtime depends on
  their other shifts. Applied: ordinary, Saturday, Sunday and public holiday rates by the hour
  worked (cl 24.2), with the change of rate at midnight; the extra amounts for 10 pm to midnight
  and midnight to 6 am, per hour or part, on ordinary Monday to Friday hours (cl 24.2); overtime
  past 11.5 ordinary hours in a day (12 for a casual) or 38 a week averaged over the roster
  cycle, in the two bands of Table 7 (cl 10.13, 11.2, 11.5, 23); the casual 2-hour minimum
  (cl 11.3); the public holiday minimum payment (cl 24.4(a), (b)); and the split shift allowance
  (cl 21.3).
- **Rostering limits are warnings**, not blocks: meal breaks (cl 16.2), part-time and full-time
  daily minimums (cl 10.7(b), 15.1(a)), 10 hours between days (cl 15.1(e)), the 12-hour spread of
  a split day (cl 15.1(g)), under-18 shift length (cl 13.3), two days off for a part-timer
  (cl 10.7(c)).
- Someone paid above the award keeps that margin on every rate in the cost; nobody is costed
  below the award. The award minimum is kept alongside.
- Staff under any other award, or none, are costed as before (ADR-041, ADR-042).

**Readings of the text that a reviewer should confirm.**
1. Every hour worked on a public holiday is paid at the public holiday rate, including hours
   that would otherwise be overtime: Table 7 has no public holiday row and its note points to
   clause 24.
2. The late-evening and night amounts are not added to overtime hours (cl 24.1) or to weekend
   and public holiday hours (Table 8 limits them to Monday to Friday).
3. The daily limit counts all shifts that start on the same day; a shift that runs past
   midnight is one day's work for that limit, but each hour is paid at the rate of the calendar
   day it falls on.
4. With no recorded time for the meal break, it is assumed to fall in the middle of the shift.
5. The weekly limit is 38 hours times the number of weeks in the roster (one or two).

6. On hours actually worked, a part-timer is paid overtime for time beyond what they were
   rostered for that day, and for all of a day they were not rostered on (cl 10.13(b)(iii)). A
   written agreement to vary their hours is not recorded, so it is not taken into account.

**Not applied**, and listed on the interpreter (`notApplied`): rostered days off, the break
after overtime and time off instead, the four-week limits, meal, tool and clothing allowances,
the missed-meal-break penalty, part-day and substituted public holidays, annualised wages,
apprentice conditions, and juniors serving liquor.

**Consequences.** This is a calculation aid, not legal advice. The award text must be re-read
when the Commission varies the award; `textAsAt` records what it was written from. Payslips do
not use it yet (ADR-028 still describes them). Each further award is its own file and its own
review.

## ADR-044 — Timesheets are approved day by day against the roster

**Decision.** Someone with `timesheets.manage` approves time on a daily screen
(`/timesheets?view=day`). Each row is one published rostered shift, or one stretch of recorded
time with no shift. A person's clocked time is paired with their shift (the nearest start when
there are several); a manager can correct it or, where nobody clocked in, type what was worked,
then approve it. Time recorded this way is linked to the shift (`time_entries.shift_id`).
Each row shows worked against rostered hours and, for whoever may see pay, the cost of each
under the same rules as the roster (ADR-041 to ADR-043), now on hours actually worked.

A pay period screen (`/timesheets?view=period`) covers the roster's period for the day, or the
calendar week when no roster covers it: per person, rostered and approved hours, gross from
approved time, and what still stands in the way (time waiting, finished shifts with nothing
recorded, people still clocked in). Approved time can be exported as a CSV file, one line per
rate it was paid at, with the award clause; the export is audited.

**Why.** Approving a week's list of entries does not show what was planned, so overruns and
no-shows were invisible. Costing worked hours with the award's rules is also the only place a
part-timer's overtime beyond their roster can be seen.

**Consequences.** Typing time for a day is manager-only, which keeps the workplace location
rule for clocking intact (ADR-033). Correcting an entry sends it back to waiting unless it is
approved in the same step. Rostered shifts are read under the roster's own access rules, so a
person who manages timesheets but may not see everyone's roster sees others' time as "not
rostered". Breaks on recorded time are a single unpaid figure. The export is CSV, not an Excel
workbook, and is not a payroll file for any particular accounting system. **Payslips are still
drafted on the Payroll screen as approved hours × the agreed rate (ADR-028, ADR-032): the award
figures on these screens are not yet what a payslip is made from.**

**Addendum (Excel workbook export).** The pay period can also be exported as an Excel workbook
laid out like the timesheet export of the rostering tool the owner's clients already use:
Overview (name, employee ID, gross wage, age, then hours per pay rate and counts of flat
amounts), Details (start, break and end for each day), By Team, By Shift Award Tag, By Comments,
a sheet per day and a sheet per person. `src/modules/timesheets/workbook.ts` arranges the
figures and `src/server/xlsx.ts` writes the file without a spreadsheet library (the stack rule;
compare ADR-027). Differences from that tool's file, by design: the file is `.xlsx`, not the old
binary `.xls`; pay columns are named for the award's own rates ("Ordinary hours", "Saturday",
"Overtime, …") rather than that tool's pay categories; the location column is the business's
name, since locations are not modelled; Employee ID is present but empty, since payroll numbers
are not kept; the break on the Details sheet is a time of day placed on the hour before the middle of
the shift (ADR-082), since break times are not recorded;
By Shift Award Tag lists people only. Gross wage, age and pay columns are left out for anyone
who does not manage employee records.

## ADR-045 — Every employee has an Employee ID the database assigns and nobody can change

**Decision.** `employees.employee_number` is an identity column the database always generates,
starting at 100001. It is assigned the moment the employee record is created at hire, by every
path that can create one, because the database does it rather than the application. No value can
be supplied on insert, and a trigger (`app.keep_employee_number`) refuses any later change,
including drawing a new one, for every role including the privileged connection. Numbers are
never reused: a removed employee keeps theirs.

It is shown as **Employee ID** on the staff list, the staff profile, the hiring list and
payslips (kept on the payslip as it was at the time), fills the Employee ID column of the
timesheet workbook, and a staff search made only of digits looks a person up by it.

**Why.** Names change and repeat; a person needs one identifier that payroll, timesheets and the
people themselves can rely on. Letting the database assign it means there is no screen, import or
script that can forget to, and making it unchangeable in the database means no later feature can
weaken that by accident.

**Consequences.** The sequence is shared by the whole platform, so IDs are unique everywhere but
a business's own IDs are not consecutive, and the size of the gaps hints at how many people other
businesses have hired. Employees that existed before this were numbered in the order the database
held them, not by hire date. A business cannot bring its own numbering from another system; if
that is needed it should be a separate, editable "payroll reference" field, not this one. The
internal `id` (uuid) remains what tables reference.

## ADR-046 — Payslips are made of pay lines, carry the employer's details, and show the year to date

**Amends** ADR-028 (gross was hours × rate), ADR-032 and the payslip note in ADR-041 to ADR-044.

**Decision.**
- **Pay lines.** A pay run turns each person's hours (rostered, or approved timesheet time)
  into lines with `src/modules/payroll/lines.ts`: under an award with written-down rules, the
  award's own lines (ordinary hours, Saturday, Sunday, public holiday, overtime bands, minimum
  payments, the split shift allowance and late amounts) from the engine in ADR-043; otherwise
  hours at the agreed rate, with the workspace's Saturday, Sunday and public-holiday loading
  (ADR-041). **Gross pay is the sum of the lines.** Each line of hours is settled once on its
  total, so hours × rate equals the amount shown.
- **Super** is the chosen percentage of ordinary time earnings: every line except overtime.
- **The employer's details** are kept per business (`tenants.settings.business`: name on
  documents, business number, address, phone, email, website, payroll contact; edited under
  Settings by someone with `settings.manage`, ABN checked in Australia) and copied onto each
  payslip when it is made, so a later change never rewrites a payslip already issued.
- Each payslip also keeps the employee's **Employee ID**, their **payslip number** (their own
  count), employment type and classification.
- **Year to date** is worked out when the payslip is read: this payslip plus the released ones
  before it in the same financial year (from 1 July in Australia, otherwise 1 January), in
  total and per line.
- The payslip is laid out for print on one A4 page in the ordinary case: employer, employee and
  pay details, payments, deductions, employer super, net pay, year to date, and the time the
  pay covers.

**Why.** The owner's clients are used to payslips that show what the pay is made of, the
business it came from and running totals for the year. A single "hours × rate" figure also hid
weekend, public holiday and overtime rates that the roster and timesheets already show.

**Consequences.** Payslips for staff under the Restaurant Industry Award now depend on the six
readings of that award listed in ADR-043, which should be confirmed by a qualified person
before a business relies on them for pay. Tax is still typed in, not calculated. Leave is not
paid, accrued or shown. There is no logo upload yet: the payslip shows the business's initial.
Payslips made before this have no lines, employer details or number; they are shown as one line
of hours at their hourly rate, with the employer text typed at the time. Treating all
non-overtime lines as ordinary time earnings for super is a simplification an accountant
should confirm (expense-type allowances, when they are added, will need excluding).

## ADR-047 — Onboarding records who the business is; its admin accepts a service agreement before getting in

**Supersedes:** the temporary password in ADR-029.

**Decision.** When onboarding a business, the platform owner records its name, legal name, ABN
(check digit validated), primary contact (name, email, phone), and optionally its clock-in
location, alongside its features and its admin's name and email. These identity fields live in
columns on `tenants` that only the platform console writes; the business's admin sees them in
Settings but cannot change them (contact details printed on payslips, such as address and phone,
stay theirs to edit).

The admin's login is created with an unusable password and the business starts as
`awaiting_agreement`, closed to its own people (a support seat can still enter). The workspace,
its identity, the agreement request and the audit entry are written in one transaction
(`provisionTenant`'s `finish` step), so a failure leaves no half-made business; the login is
removed again if anything fails. The admin is
emailed a one-time link (`/agreement/{token}`, secret stored as a SHA-256 hash, 14 days) to the
current version of the service agreement. Accepting requires ticking a box and typing the name
the platform owner recorded; the acceptance stores the version, time, typed name, IP address and
browser, spends the link and opens the business. The admin is then sent straight into the
existing set-your-password flow (ADR-031). Agreement versions are immutable; new wording is a
new version, and businesses keep the version they accepted. Reactivating a suspended business
that has not accepted returns it to `awaiting_agreement`.

**Why.** If the platform owner chose or saw the admin's password, nothing done under that login
could be told apart from the platform owner's own actions, which defeats the audit log in any
dispute; the platform owner already has audited support access, so they never need it. One
link that both records the agreement and leads to choosing a password is one step for the
client. Recording the exact version, typed name, time and network details is what makes a
click-through acceptance defensible as an electronic signature (Electronic Transactions Act 1999
(Cth) s10: a method that identifies the person and shows their intention, as reliable as is
appropriate). Locking identity fields keeps payslips and invoices from being issued under a
name or ABN the platform owner never verified.

**Consequences.** A service agreement must be published before any business can be onboarded.
Its wording is for a lawyer to write; the system only stores and records it. The ABN check
catches typing errors but does not prove the ABN is registered to that business (the ABN Lookup
web service could, later; ADR-152 now does). Businesses onboarded before this change have no agreement record and
stay active; asking them to accept, and asking every business to accept a new version, are not
built yet. Changing a business's admin to someone else is not built yet. The accept page has no
per-sender rate limit; the link's 256-bit secret is the protection.

## ADR-048 — Admin, Manager and Staff; a login when a hire accepts their offer

**Decision.**
- A business's roles are **Admin**, **Manager** and **Staff**: the display names of the role keys
  `owner`, `manager` and `member`. Keys stay as they are because code and database policies refer
  to them. New businesses no longer get the `support` role, a leftover of the CRM-only design;
  businesses that already have it keep it. Migration 0050 renames roles that still carry their
  old default name and description, and leaves any name a business chose.
- Everyone added to a business, by an admin or by accepting an offer, joins the team made when the
  business was created. Existing members without a team join it in the same migration (support
  seats excepted).
- The hire form asks which login the person gets when they accept: Staff (default), Manager or
  none. Choosing one needs `users.manage` as well as `employees.manage`; the Admin role cannot be
  chosen. It is stored on `employees.login_role_id`. When the hire accepts, after that acceptance
  is committed, `src/modules/access/hire-login.ts` creates the login with an unusable password,
  adds it to the business with that role and team, links it to the employee record, audits it,
  and emails them a one-time link to choose their password (ADR-031). The offer page tells them
  they have a login and how to get in.

**Why.** The owner's clients have one admin and two levels of staff; the old names (Owner,
Member, Support) came from a sales CRM. A Manager's records are scoped to their team, and staff
added until now had no team, so a Manager who assigned a task to a staff member could no longer
see it. One team per business by default makes "Manager sees their staff" true without giving
Managers every record in a business that does split into teams later. Creating the login on
acceptance removes a step the admin would otherwise forget, and links the person's roster,
timesheets and payslips to them from day one.

**Consequences.** Logins are only created on acceptance, so someone who never accepts never gets
one. If the hire's email already belongs to an active member of the same business (an admin added
them before they accepted), the staff record is linked to that login instead. If it belongs to
anyone else (one email holds one login, ADR-031), or anything else fails, the acceptance still
stands, nothing is created, the reason is audited, and the admin can give a login from the
profile. Without an email provider the hire is not sent the
password link; the admin sends one from Settings → Team (shown once to pass on), or the hire uses
"Forgot password" once email is set up. Moving people between teams has no screen yet.

## ADR-049 — Questions and concerns: staff ask managers or the admin, inside the workspace

**Decision.** A feature, **Questions & concerns** (`concerns`), gives staff one place to ask the
business something and get an answer: hours on a payslip that look wrong, a shift swap, leave, or
anything they need to talk about. A question has a topic (pay, hours, shifts, leave, workplace,
anything else), a title and a conversation, and is sent to **managers** or to **the admin only**.
From one of their own released payslips, staff can press "Ask about this payslip": the question
is sent to the admin, filed under pay, and linked to that payslip, which the admin can open from
the question. Statuses are open, being looked at (set automatically when the business first
replies) and resolved. The person who asked can mark it resolved when they have their answer, or
reopen it; replying to a resolved question reopens it. Those who answer can set any status.

Permissions: `concerns.raise` (everyone), `concerns.handle` (Manager and Admin: questions sent to
managers) and `concerns.handle_all` (Admin: every question). RLS decides who can read a question,
so one sent to the admin only is invisible to managers at the database. A question can link only
to the asker's own released payslip (checked in the service and by the insert policy). What was
asked, to whom and about which payslip never changes afterwards (column grants). Those who can
answer are emailed that a question is waiting, without its content, which also stays out of the
audit log. Questions are never deleted. The feature is in the starting set for every kind of
business with staff; existing businesses get the role grants, but the feature stays off until the
platform owner switches it on (ADR-029).

**Why.** Staff otherwise ask in passing on shift or by text, the answer is lost, and a pay mistake
is easy to forget. Keeping the conversation next to the payslip it is about means the admin sees
exactly which pay run is questioned. Managers have no access to pay (they lack `payroll.manage`),
so pay questions belong with the admin; "the admin only" is also there for anything a person would
rather not share with their manager, and RLS makes that a guarantee rather than a screen setting.

**Consequences.** It is not anonymous and not a formal complaints or whistleblowing process; the
asker's name is always shown. A Manager's question sent to managers is visible to the other
managers. Questions can link a payslip but not yet a timesheet day or a roster shift. There are no
attachments, reminders or reports yet. Without an email provider, nobody is notified and questions
wait on the list.

## ADR-050 — Staff training: courses and modules, assigned by role, department or person

**Decision.** A feature, **Training** (`training`), lets a business put its training online and
see who has done it. A **course** (for example "Welcome to the cafe" or "Cash handling") holds
**modules**. A module has content written as plain text (headings, paragraphs, bullet points),
an optional video (YouTube and Vimeo play in the page from their privacy-enhanced addresses; any
other https address is a link), and an optional multiple-choice **quiz** with a pass mark.
Without a quiz, staff mark the module as read and understood. A course is **assigned** to
everyone, to everyone with a role (Manager, Staff), to everyone in a department (from their staff
record), or to named people, in any combination; it reaches staff only once **published**, and
**archiving** takes it out of everyone's training while keeping every result.

Permissions: `training.learn` (everyone: see and complete your own assigned training),
`training.view_all` (Admin and Manager: everyone's progress) and `training.manage` (Admin only:
write courses, modules and quizzes, and assign them). The platform owner writes training for a
business through support access, which is an Admin seat (ADR-029).

Staff see their overall completion as a ring, each course's progress as a bar, and the selected
course's modules with status and best score. Those with `training.view_all` see every person as a
completion ring on a searchable grid, open anyone's individual page, and see each course's average
across the people assigned to it.

Rules enforced by the database: a learner can read a course, its modules and questions only when
the course is published and assigned to them; the right answers live in
`training_question_keys`, which only `training.manage` can read; results are written only by
`app.submit_training_module`, which runs with the function owner's rights, checks the module is
published and assigned to the caller, marks the answers and records the result (passed stays
passed, the best score is kept, attempts are counted); `app.training_progress` returns the caller's
own progress, or everyone's with `training.view_all`, working out assignment where department
records can be read. A module someone has completed cannot be deleted, nor the only module of a
published course (it would read as complete); a course with modules cannot be deleted, only
archived. Assigning checks the role or department belongs to the business.

**Why.** Small businesses train new starters on the menu, customer service, policies, cash and
emergency procedures, and need to know who has done what; the kitchen does not need the till
course. Assigning by role, department or person covers how these businesses are actually split.
Marking in the database is what keeps the answers from ever reaching a browser: any design that
sent them to be checked in the page, or let a learner read the answer table, could be read off
by anyone who opened the developer tools.

**Consequences.** Content is text and video only: no uploaded images, slides or PDFs in a module
yet, and no SCORM packages. Questions have one right answer each. Editing a quiz does not reset
results already earned. There is no due date, reminder, certificate or expiry yet, and no shared
library from which the platform owner can copy a course into several businesses; each business's
training is its own. Department assignment needs the person's staff record linked to their login.

## ADR-051 — Lead management: a lead is a contact being qualified

**Decision.** Lead management for B2B and B2C (docs/leads.md) is built on the existing contact,
not on a new Lead table. A contact becomes a lead when it has a **lead status**; the status's
**kind** (new, working, pending acceptance, returned, converted, closed) drives behaviour and its
name is the business's. A lead has a **type**, B2B or B2C, and the business chooses which of the
two workflows it runs. B2B leads go from the SDR/BDR to a sales rep through a **handover** that
the rep accepts (creating or linking the account, the contact's role and an opportunity) or
returns with a reason, against a deadline in business days. B2C leads convert directly, with an
optional SDR step and an optional approval. Pipelines become several per business, and stages
gain owners, required fields, checklists and approvals. Sources gain **sub-sources**, both
required for a lead. Routing rules, statuses, reasons, custom fields, templates, sequences and
website forms are all per-business configuration; nothing about an industry is in code.

The originator (SDR) and the rep a lead is handed to are responsible for it alongside its owner:
`scopeFilter` and `assertCanAccess` take extra responsible columns, and contacts always pass the
same two (`contactScope` / `contactRecord`), so the rule is the same in every list and check.

Three things are deliberately done in the database: the duplicate search (security definer, so it
sees records outside the person's scope and reveals only the owner's name); merging and erasing
a person, which reach other features' rows and rows people cannot write (support tickets,
reviews, website submissions, audit values) and each check the permission and the business
themselves; and the SLA sweep, one set-based function whose dedupe keys make every run safe to
repeat.

Alerts run from the app (after a page is sent, at most every 15 minutes per business) and daily
from Vercel Cron. pg_cron was not used: it is not installed on the project yet, and it could
write notices but not send their emails, which needs the app's mail sender.

**Why.** Every screen, permission, report and integration in Meroidea already works on contacts;
a separate Lead object would have meant copying a person at conversion, keeping two records in
step, and deduplicating across two tables. Most of the brief is about the *state* of a person
(qualifying, waiting for a rep, converted), which a status with a kind models directly while
letting each business name its steps. Doing merge, erase and alerts in SQL keeps them complete
(every table that points at a person is covered in one place) and atomic.

**Consequences.** A "lead" in a report is a contact with a lead status; plain contacts are not
counted. Rejecting a handover clears its handover fields, so acceptance rates are read from the
timeline events, which are kept. Alerts can be up to a day late for a business nobody opens
(the daily run covers it). Not built, because each needs an outside account first: mailbox sync
(Gmail, Microsoft 365) and open tracking, automatic call logging from a phone system, enrichment
from a data provider, and WhatsApp/SMS. Email is sent from the CRM under the person's name with
replies to their own inbox; calls and enrichment are entered by hand.

## ADR-052 — The public site asks businesses to get in touch, not to sign up or pick a plan

**Context.** Businesses are onboarded by the platform owner after a conversation (ADR-029,
ADR-047), and public sign-up is closed. The home page still showed placeholder prices and "Start
free / 14-day trial" buttons that led to a closed sign-up page.

**Decision.** The pricing section is removed, and every "Start free" call to action becomes "Talk
to us", pointing at a "Let's talk" form at the end of the home page. A submission is saved in
`website_enquiries` (platform data, no tenant), emailed to every address in
`PLATFORM_ADMIN_EMAILS` with the sender as reply-to, and listed for platform owners in
`/platform/enquiries`, where each can be marked contacted or closed. The form keeps the rules of
every public intake: Zod validation, a silent honeypot, at most 3 messages per sender an hour and
40 across all senders an hour (ADR-039).

**Why.** Saving before emailing means a failed or missing email never loses an enquiry. Platform
owners already receive platform email and own onboarding, so no new setting is needed.

**Consequences.** Prices are discussed, not published. `/signup` still exists for the first
platform owner's own account (`ALLOW_PUBLIC_SIGNUP`), but nothing on the site links to it.
*(Superseded by ADR-123: sign-up is closed on the auth server, `ALLOW_PUBLIC_SIGNUP` is gone, and
platform owners get their login from `npm run platform:owner`.)*

## ADR-053 — One email layout, in three looks, for everything Meroidea sends

**Context.** Each of the 13 kinds of email built its own one-line HTML, with three copies of an
escaping helper. They looked unfinished, and nothing said who sent them or why.

**Decision.** Every email is built by `renderEmail()` (`src/server/email-template.ts`) from plain
text blocks (paragraph, list, details, table, message, button, note). It returns HTML and a text
part from the same blocks and does all the escaping. Three looks:

- **platform**: from Meroidea itself (service agreement, features switched on, logins and
  password links, notifications, staff questions), signed "The Meroidea team";
- **business**: from a business to its customers, suppliers or staff (invoice, purchase order,
  roster, offer, helpdesk reply, hire login), in the business's name and its own colour when that
  is a plain `#rrggbb` value, signed by the business, with "Sent by … with Meroidea" below;
- **personal**: an email a person writes to a contact from the CRM, with no banner and no added
  signature, because it should read like their own email.

Every email ends with why the reader got it.

**Why.** Built for inboxes: tables and inline styles, no web fonts and no images (the mark is drawn
in HTML, so nothing is blocked and no email is "image only"), every link also written out, and a
text part that says the same as the HTML. These are the parts of deliverability the app controls.

**Consequences.** Landing in the inbox also needs the sending domain authenticated: SPF, DKIM and
DMARC for the `EMAIL_FROM` domain, verified in the email provider. A new email must use
`renderEmail()`; what an email may say is unchanged (no lead details or question content in
inboxes, rules/security.md).

## ADR-054 — Motion: one easing, quick feedback, and none for those who ask for less

**Context.** The public site already moved (scroll reveals, the hero handing its buttons to the
header), but inside the workspace clicks gave no feedback until the next page arrived, and pages
appeared without transition.

**Decision.** Motion is CSS-first and shares one easing (`--ease-out-expo`):

- a thin progress bar in the brand gradient (`NavigationProgress`, in the root layout) runs
  from a link's click until the next page is on screen;
- every page plays a short fade-and-rise entrance from a `template.tsx` in the workspace, the
  sign-in pages and the platform console (`.page-enter`, 420 ms, filled backwards only so no
  transform is left to re-anchor `position: fixed` elements);
- buttons sink slightly when pressed, and primary buttons lift on hover;
- anchor links on the public site scroll smoothly; page-to-page navigation still jumps to the top
  (`data-scroll-behavior="smooth"`, Next.js 16).

Everything above turns off under `prefers-reduced-motion: reduce`. No animation library was added.

**Why.** Feedback within a tenth of a second is what makes an app feel fast; long or decorative
motion inside a tool people use all day makes it feel slow, so the workspace stays quick and
quiet while the public site keeps its richer, scroll-driven movement.

**Consequences.** New pages get their entrance for free. A new animation should use the shared
easing and add itself to the reduced-motion block in `globals.css`.


## ADR-055 — Tax withheld is worked out with the ATO's formulas, and a person checks it

**Amends** ADR-028 (tax was entered, not calculated) and the tax note in ADR-046.

**Context.** Every pay run asked whoever runs payroll to look up each person's tax in the ATO's
tables and type it in. The new hire already answers the tax file number declaration questions
that decide the figure (ADR-026): residency, the tax-free threshold and a study loan.

**Decision.** Authorising a roster works out the tax withheld on each draft payslip with
`src/modules/payroll/payg.ts`, a copy of the ATO's Schedule 1 (NAT 1004) and Schedule 8
coefficients as made in the Taxation Administration (Withholding Schedules) Instrument 2026
(F2026L00716), for payments from 1 July 2026:

- the weekly equivalent of the period's gross, the coefficients, the rounding and the weekly to
  fortnightly conversion are the schedule's own, in integer cents;
- the scale comes from the declaration: 2 with the tax-free threshold, 1 without, 3 for a
  foreign resident; a study loan adds the Schedule 8 component (the tax-free threshold column
  for foreign residents);
- the figure stays editable until the payslips are released, and the pay run says who still
  needs tax entered by hand and why.

Tax is left at zero for a person to enter, and named on the pay run, when any of these hold: the
person has no declaration, or did not answer residency or the tax-free threshold; there is no tax
file number on record (they may have applied for one in the last 28 days, otherwise scale 4
applies); they are a contractor; the period is not a week or a fortnight; the payment date falls
outside 1 July 2026 to 30 June 2027; or whoever runs payroll lacks `employees.view_sensitive`,
which the declaration is read under. The tax file number itself is never read, only whether one
is held.

**Why.** Copying a published schedule is mechanical, and the ATO supplies sample data to prove a
copy: `tests/unit/payg.test.ts` checks every row of it (weekly, fortnightly and monthly, scales 1,
2, 3, 5 and 6) and the schedules' worked examples. A guess at a missing answer moves the figure by
hundreds of dollars, so anything the declaration does not settle stays with a person.

**Consequences.** Not applied, and left to whoever runs payroll: Medicare levy variations (scales
5 and 6 and the levy adjustment), tax offsets claimed on a withholding declaration, working
holiday makers (Schedule 15), seniors and pensioners, the extra amount for a 53rd weekly or 27th
fortnightly pay, and bonuses or back pay (Schedule 5 methods). There is no Single Touch Payroll
reporting. The coefficients must be replaced each time the ATO issues a new schedule; payments
after 30 June 2027 are refused until then, rather than taxed with old rates.

## ADR-056 — A platform owner can delete a suspended business, and the platform keeps the record

**Context.** Test and example businesses pile up in production, and the only way to remove one was
to delete rows by hand across some eighty tables, which the project rules forbid and which is easy
to get wrong. Suspending (ADR-029) hides a business but keeps everything.

**Decision.** `/platform/[id]` gets "Delete this business", served by `deleteBusiness` in
`src/modules/platform/service.ts`:

- only a **suspended** business can be deleted, and the platform owner types its **name exactly**;
- every table with a `tenant_id` is emptied for that business, then the `tenants` row, all in **one
  transaction**. The order comes from the database's own foreign keys at the time of deletion
  (`src/modules/platform/delete-order.ts`), so a table added later is neither missed nor deleted
  out of order, and a cycle refuses before anything is removed;
- a row in the new **`platform_audit_logs`** table records who deleted which business and how many
  rows went, in the same transaction, because the business's own `audit_logs` go with it;
- after the commit, its files under `{tenant_id}/` in the `documents` bucket are removed, and the
  logins of its people are removed **only** when they belong to no other business and are not a
  platform owner.

**Why.** Deleting is for businesses that were never real; for a real client, suspension remains
the tool, which is why deletion requires it first. Reading the order from the catalogue keeps the
feature correct as the schema grows, where a hand-kept table list (as in the test helpers) would
silently fall behind.

**Consequences.** Deletion cannot be undone; backups are the only way back. A file whose removal
fails is left orphaned in the private bucket, unreachable by anyone, and is reported in the count.
Migration 0065 must be applied to production before this ships.

## ADR-057 — Businesses pay the platform owner directly; access is switched by hand

**Supersedes:** ADR-024 (Stripe self-serve subscription) and the self-serve billing in
`onboarding.md` §7, for now.

**Context.** Businesses are onboarded after a conversation and prices are discussed, not published
(ADR-029, ADR-047, ADR-052). Milestone 13 still described Stripe Checkout, a customer portal,
trials and dunning, which assumed a business subscribes, adds seats and cancels on its own.

**Decision.** A business pays the platform owner directly, by bank transfer, on terms agreed in
person. Meroidea takes no payment and issues no invoice for it. The platform owner gives and
withdraws access by hand with the controls the console already has: onboarding opens the business
once its admin accepts the service agreement, **Suspend** closes it to its people while keeping
every record, and **Reactivate** opens it again. Both are written to the business's audit log.
Nothing is built for billing now; `tenant_subscriptions` stays as it is, unused.

**Why.** With a handful of clients met in person, a bank transfer and a switch are all that is
needed, and anything more would be built before anyone has asked for it. ADR-019 already keeps
invoicing in an accounting system.

**Consequences.** Nothing is charged or chased automatically: the platform owner notices a missed
payment and suspends by hand. A business opens as soon as its admin accepts the agreement, so
onboard once the first payment has arrived, or suspend straight after onboarding. Taking payment
by Stripe later is still open: it would add a record of each business's plan and payment status,
and could drive the same suspend and reactivate steps automatically. That would be a new decision
when it is wanted.

## ADR-058 — Opportunity items: access, gates and the parent move

**Builds on** ADR-018 (opportunity items with their own stage track).

**Decision.**
- Items live in the opportunities module (`item-service.ts`, `item-queries.ts`), because an item
  has no life outside its opportunity. They have no permissions of their own: viewing needs
  `opportunities.view`, adding, changing and moving need `opportunities.edit`, and removing needs
  `opportunities.delete`, each on the parent and within its record scope. Every write locks the
  parent first, as an opportunity write does.
- Item pipelines are ordinary pipelines with `object_type = 'opportunity_item'`, edited on the same
  Settings screen. An opportunity pipeline names the item pipeline its items use, or follows the
  default one; the first item pipeline a business adds becomes the default.
- Item stages have no owners, required fields, checklists or approvals. Their one rule is
  `advances_parent_to_stage_id`: entering the stage moves the opportunity forward to an open or won
  stage, never back and never to a lost one. That move goes through the opportunity stage's own
  gates. When a gate is not met the item still moves, the opportunity stays, and the person is told
  why; a stage that needs approval becomes an approval request.
- An opportunity that has items is won only once one of its items is won.
- Expected revenue is what was entered, or base × rate ÷ 100, worked out in integer cents.

**Why.** Following the parent keeps one place where access is decided, and an application cannot
be seen by someone who cannot see the student's case. Letting an item bypass the opportunity's
gates would let a clerk skip a required field or a manager's approval by moving an application;
refusing the item's move instead would block the record of what happened at the institution.

**Consequences.** Ops staff who process an item need edit access to the opportunity. The
"Submitted" stage moving a case works only for opportunities in the pipeline that stage belongs
to; an item pipeline shared by two opportunity pipelines can move only one of them per stage.
Not built yet: a board of items, reordering items, a products catalogue for `product_id`, item
documents (milestone 10), commissions from received revenue (ADR-019), offer-rate reports, and
offering to withdraw open items when an opportunity is lost.

## ADR-059 — Security review, first pass: verified emails, settings under RLS, security headers

**Context.** Milestone 14 starts with a review of how requests reach data: every Server Action,
every use of the privileged connection, row-level security and grants on every table, the
`security definer` functions, the route handlers, the response headers, and the production
project's Data API.

**Findings and decisions.**
1. *Profile email trusted as identity (fixed).* `authenticated` could update every column of its
   own `users` row, including `email`, and two paths trusted that column: an admin's "send password
   link" generated a recovery link for whichever login owned the address, and a hire whose email
   already had a login was linked to a member of the business with that profile email. A member
   who rewrote their profile email could therefore have an admin hand them a sign-in link to
   someone else's account (when email is not configured and the link is shown to the admin), or
   receive a new hire's staff record and payslips. Migration `0067` limits the update grant to
   `full_name`, `phone`, `avatar_path` and `updated_at`; the password link and the hire link read
   the verified email from Supabase Auth. Tests reproduce both paths and fail without the fix.
2. *Workspace settings written with the privileged connection (fixed).* `settings/workspace.ts`
   checked `settings.manage` in the application and then wrote `tenants` through `adminDb`, against
   rule 1 of the project rules. A request holding a context from before its admin was switched
   off could still write. The settings columns are now granted to `authenticated` behind a
   `tenant_settings` policy requiring `settings.manage` in the active business, and the writes go
   through `withRls`.
3. *No security headers (fixed).* The site sent only HSTS. It now sends `X-Frame-Options: DENY`
   and `frame-ancestors 'none'` (website forms at `/f/*` excepted, since businesses embed them),
   `nosniff`, a referrer policy (`no-referrer` on pages whose address is a one-time secret), a
   permissions policy allowing only same-origin location (for clocking in), and the CSP directives
   that need no nonces (`base-uri`, `form-action`, `object-src`).
4. *Production exposes the `public` schema on the Data API (owner action).* ADR-007 says it should
   not; the hosted project does. Nothing leaks: `anon` has no grants, and every business table's
   policy needs `app.active_tenant_id()`, which only the server sets. But it is the route finding 1
   used, and it widens what a session token can try. Remove `public` from the exposed schemas in
   the Supabase dashboard (Project settings → Data API).
5. *Checked and sound.* Every Server Action outside public links, sign-in and the platform console
   is built with `authedAction`; the platform's go through `assertPlatformAdmin`, which trusts the
   verified auth user. Every `adminDb` use is one of the documented exceptions (provisioning,
   cron, platform console, one-time public links, the editor callback). Every public table has RLS;
   `anon` has no privileges; every `security definer` function callable by a session checks the
   active tenant, membership and permission.

**Not done in this pass.** A full script `Content-Security-Policy` with nonces (it must allow the
editing service and the training video hosts); revoking PUBLIC execute on `app` helper functions
(no route reaches them without a session, and revoking risks the triggers); a review of each
public route handler's input limits beyond what ADR-039 already tests; dependency audit; backup
restore drill; Playwright journeys; the audit log viewer.


## ADR-060 — Bookkeeping: a double-entry ledger under invoices and payroll (supersedes part of ADR-019)

**Context.** Investors asked for a bookkeeping module ("Bookkeeping Module – Requirements for
Developer"): a chart of accounts, automatic posting from receivables, payables and payroll, money
in and out, bank reconciliation, GST and the core reports, resold to other businesses and
countries. ADR-019 had kept accounting in the customer's accounting system, and the roadmap listed
"replacing the customer's accounting ledger" as a non-goal. The business owner chose to build the
ledger, starting with its core, for Australia first.

**Decision.**
1. *A real double-entry ledger, never a simplified income/expense register.* `ledger_entries` and
   `ledger_lines` hold every movement as debits and credits in `numeric(14,2)` with the business's
   currency. People see plain words ("Money in", "Money out"); an accountant view shows the debits,
   credits and codes. Changing this later would have meant re-deriving every business's history.
2. *Only the database writes the ledger.* Signed-in users hold `select` on the two ledger tables
   and nothing else. Every entry goes through an `app.ledger_*` function, which checks the
   permission for that kind of entry, the lock date, that every account and tax code belongs to
   the business, and that amounts are whole cents. A deferred constraint trigger refuses, at
   commit, any entry whose debits and credits differ or that has fewer than two lines.
3. *Entries are never edited.* A trigger refuses every update except linking the reversal.
   Voiding posts a reversing entry: on the original date while it is open, otherwise the first
   open day after the lock date. Both stay on record. Deleting is left to the platform owner's
   removal of a whole test business (ADR-056).
4. *Documents post themselves, in their own transaction.* Marking an invoice sent posts
   receivables, income and GST; paid posts the bank and clears receivables; voiding reverses the
   issue. Releasing a payslip posts wages and super as expenses and what is owed for net pay, PAYG
   withheld and super. Each entry keeps its source and event, unique per document and event, so
   re-sending or re-running never posts twice, and every document shows the entries it made.
   Entries from a document change only through that document. Nothing posts while the books are
   switched off or not set up; setting up (and "bring in missing") posts documents dated from the
   start date.
5. *Pay is private inside the books.* Entries from payroll carry `payroll = true` and are hidden by
   RLS from anyone without `books.view_payroll`. Whole entries are hidden, so every report still
   balances, and says what it leaves out.
6. *Reports compute the year end.* Income and expenses count from the start of the financial year;
   earlier years' profit is added to retained earnings and this year's appears as "Current year
   earnings", so the Balance Sheet balances without anyone posting a closing entry.
7. *Country packs.* The chart and tax codes come from a pack (`src/modules/books/packs.ts`);
   Australia is first (GST 10%, July–June year, PAYG and super accounts). A business renames,
   adds and archives its own. Accounts and tax codes that posting relies on carry a `system_key`
   and cannot be archived or re-purposed; an account with transactions keeps its type.
8. *A feature of its own (`books`)*, switched on per business like the others (ADR-029, ADR-038),
   with six permissions: `books.view`, `books.view_payroll`, `books.record`, `books.journal`,
   `books.export`, `books.manage`. Role templates Bookkeeper, Accountant or tax agent, and Books
   viewer match the requirements' roles.

**Not in this milestone** (next, in this order): supplier bills (accounts payable does not exist
yet) and supplier credit notes; customer payments as records (part payments, several invoices per
payment) and credit notes; bank statement import (CSV/OFX) with suggested matches,
reconciliation, bank rules and duplicate detection; the GST/BAS report with drill-down and tax
payments; aged receivables and payables; cash-basis reports; tracking categories; recurring
transactions; attachments on entries; comments for accountants; PDF/Excel exports and the
accountant export pack; monthly columns on the Profit and Loss; merging accounts; payroll
remittances of PAYG and super.

**Consequences.** The ledger is the source of the financial reports, so a wrong posting rule is a
wrong report: the chart, tax codes and posting rules need review by a qualified Australian
accountant before businesses rely on them, as the requirements themselves ask. Invoices still
carry one tax rate per invoice, so invoice income posts to one income account (chosen in the
books settings). Businesses with the feature off are unaffected: the posting functions return
before touching anything.

## ADR-061 — Invoice payments and credit notes are records of their own

**Context.** An invoice was either unpaid or paid ("Mark as paid"). The bookkeeping requirements
need part payments, one payment settling several invoices, and credit notes, each posting to the
books (ADR-060).

**Decision.**
1. `invoice_payments` holds money received (date, amount, payer, reference, and the bank account in
   the books when they are on); `invoice_payment_allocations` splits it across invoices. A credit
   note (`invoice_credit_notes`, CN-0001…) is against one invoice, entered including tax, with the
   tax worked out at the invoice's own rate.
2. What is owed is `app.invoice_balance`: the total less live payments and live credit notes. An
   invoice is `paid` exactly when that reaches zero, and returns to `sent` if a payment or credit
   is voided. "Mark as paid" now records a payment of the whole balance.
3. The database keeps the money honest whoever writes: deferred constraint triggers refuse, at
   commit, any payment or credit on a draft or void invoice, any invoice paid or credited beyond
   its total, and any payment not split exactly across its invoices. Payments and credit notes are
   never edited or deleted: `authenticated` may update only `voided_at`/`voided_by`, once.
4. Each payment and credit note posts its own entry (receivables against the bank; income and GST
   against receivables) and a reversal when voided. An invoice's "Ledger entries" lists them all.
   An invoice cannot be voided while a live payment or credit note is on it.
5. Migration `0069` gives every invoice already marked paid the payment it stood for, dated the day
   it was marked in the business's timezone, so balances are unchanged.

**Not covered.** Refunds of money already received, and credit left over after an invoice is
settled (a credit cannot exceed what is owed); overpayments.

## ADR-062 — Supplier bills live in the books

**Context.** The bookkeeping requirements post "bill entered", "bill paid" and "supplier credit
note" from an accounts payable module. Meroidea had none: purchase orders carry no tax and are not
bills, and expense claims are staff reimbursements.

**Decision.**
1. Bills are part of the `books` feature (`ledger_bills`, `ledger_bill_lines`), entered like money
   out: lines across accounts and tax codes, typed including or excluding GST, worked out on exact
   cents per line. `books.view` reads them; `books.record` enters, pays, credits and voids them. No
   new permission family: a bookkeeper's day already covers this.
2. Payments (`ledger_bill_payments` + allocations) settle one or several bills, in part or in
   full, from a bank, cash or card account. A supplier credit (`ledger_bill_credits`) is against one
   bill, up to what it still owes, with its own account and tax code.
3. The database keeps it honest, as for invoices (ADR-061): a bill's totals equal the sum of its
   lines; nothing is paid or credited on a void bill or beyond what it owes; a payment is split
   exactly; nothing is edited or deleted, only voided once, and a bill with a live payment or credit
   cannot be voided.
4. Posting: a bill debits each line's account and the GST paid, and credits accounts payable; a
   payment moves payables against the bank; a credit reverses expense and GST. Voids post
   reversals. A bill dated before the books' start date is what was already owed then: it posts
   against Opening balances on the start date, not as an expense of a period these books do not
   cover. This is how a business brings in the bills it owed when it starts.
5. A bill that looks already entered (same supplier and reference, or same supplier, date and
   total when either has no reference) is refused as a duplicate until the person confirms. The
   supplier's last account and tax code fill in the next bill from them.

**Not covered yet.** Attachments (the bill's PDF or photo), recurring bills, a supplier record of
its own with payment terms and a default account (suppliers in purchasing are linked by name only),
aged payables (milestone 5).

## ADR-063 — The audit log viewer, and the log readable only with audit.view

**Context.** Milestone 14 lists an audit log viewer, and `audit.view` ("Audit log viewer and
export") was in the catalogue with nothing behind it. The log holds more than "who did what": the
values before and after an edit (a contact's phone and address), figures behind a contract, the
address and browser of whoever acted. Yet its policy since migration `0001` let every active member
read every entry in their business. No screen asked, so nothing leaked, but a viewer turns "read
the whole log" into a real code path, and the next query to touch the table would have inherited
the open policy.

**Decision.**
1. `/audit` (Admin menu, `audit.view`): entries newest first with who, what, which record, the
   changed values and the request details; filters by day range in the business's timezone,
   person, action, record type and one record ("History of this record"); keyset pages of 50 over
   `(created_at, id)` carried at microsecond precision, since a millisecond cursor skips entries
   written together. Ids and dates only in the URL: no free-text search, because what people
   search an audit log for is names and email addresses (rules/security.md).
2. Export to CSV under the same filters, up to 10,000 entries, needs `audit.view` and is itself an
   audit entry recording the filters and row count.
3. Migration `0071` replaces the select policy with `audit_read`, which needs `audit.view` in the
   active business. Inserting is unchanged (`audit_append`). Only the Admin role holds
   `audit.view` by default; a custom role can be given it.
4. Two features read the log without being the log viewer, and get exactly what they need through
   `security definer` functions instead of the rows:
   - a record's timeline ("Changed phone, city") — `app.record_field_changes(type, id, limit)`
     returns who, when and the field names, never values, for contacts and opportunities, to a
     member holding that record's view permission. The caller still checks the record's scope
     first, as before;
   - erasing a person on request also erases records merged into them, found from the merge
     entries — `app.contacts_merged_into(contact)` returns record ids to `contacts.anonymize`. A
     person allowed to erase but not to read the log must still find every merged copy, or the
     person's details would survive in it without anyone noticing.
5. `app.audit_actor_names(ids)` names the people behind entries, including those who have left:
   the `users` policies show former members only to `users.manage`, and an audit is often read
   about someone who has gone. Names only, of people who are or were members of the active
   business, to `audit.view`.

**Consequences.** Granting `audit.view` grants every value the log recorded, across all records
and payroll, whatever the person's other permissions; give it only to someone trusted with all of
it. Sensitive values are masked when written (`diffChanges`) and stay masked here. Not built: a
retention period and archiving, monthly partitioning (docs/database.md), and platform owners'
own log (`platform_audit_logs`, ADR-056) in the console.

## ADR-064 — Social inbox: Facebook, Instagram and TikTok direct messages in one place

**Context.** Businesses asked to connect their social media accounts and see customers' direct
messages inside Meroidea instead of three apps. What each platform allows (checked against their
documentation in November 2026):
- *Meta.* One Meta app serves Facebook Pages (Messenger) and Instagram professional accounts.
  Meta recommends "Instagram API with Unified Login" for new integrations: the business logs in
  with Facebook or Instagram through Facebook Login for Business with a configuration, no Facebook
  Page is needed for Instagram, and the app receives a Business Integration System User token
  that belongs to the business's portfolio and by default does not expire. Serving businesses that
  have no role on the app needs Advanced Access (App Review) and a verified business. Webhooks are
  signed with `X-Hub-Signature-256`. Replies: within 24 hours of the customer's last message, or
  up to 7 days with the Human Agent tag (which needs its own approval). Message content is
  available only for the 20 most recent messages of a conversation.
- *TikTok.* The Business Messaging API is in open beta for developers who pass TikTok's data
  security and privacy review (US accounts need an extra US review; accounts registered in the
  EEA, Switzerland or the UK cannot be served). Accounts must be Verified Business Accounts (or
  have Advanced Access), owned by someone over 18, and set to accept messages from everyone.
  Access tokens last a day, refresh tokens a year. Replies: up to 10 within 48 hours of the
  customer's message. Only the last 90 days of conversations and 20 most recent messages are
  readable. The webhook documentation names no signature this app can verify.

**Decision.**
1. A feature `social` with `social.view`, `social.reply` and `social.manage`. New businesses'
   Admin gets all three and Manager the first two; existing businesses' Admin gets all three
   (migration `0072`). Pages: `/social` (inbox), `/social/[id]` (thread, reply, link to contact,
   done), `/social/accounts` (connect, disconnect, status).
2. Connecting: a server action sets a ten-minute, http-only state cookie holding a hash of the
   `state` bound to the person and business, then sends the browser to Meta or TikTok. The
   callback `/api/social/oauth/[provider]` runs as the signed-in person, checks the state, swaps
   the code for tokens on the server and saves every account shared: Pages with their Page token,
   Instagram accounts with the system user token, TikTok with its token pair. Each is subscribed
   to our webhook and its recent conversations imported (not counted as unread).
3. Tokens are sealed with `encryptField` and kept in `social_account_credentials`, which sessions
   cannot read at all; `app.social_*` functions check the permission. They move with the payroll
   numbers on a key rotation. They travel to providers only in headers or bodies, never in URLs.
4. One live business per account (a partial unique index), so an incoming message has exactly
   one destination; a business trying to connect an account that is live elsewhere is told only
   that it was skipped.
5. Webhooks: Meta events are stored only after the signature over the raw bytes checks out, and
   idempotently on Meta's message id. A TikTok notification is never stored as it stands: it
   only says which conversation to read again through TikTok's API with the account's own token
   (renewed first if expired), so a forged one costs one read and plants nothing.
6. Replies are checked against each platform's window before sending, stored as `sending`, then
   `sent` or `failed` with the provider's reason. An echo of our own reply that arrives before the
   provider's answer claims the pending row instead of adding a copy. A token the provider rejects
   marks the account `needs_reconnect`.
7. Disconnecting unsubscribes, forgets the tokens and keeps the conversations as the business's
   record; connecting the same account again continues them.

**Consequences.** Nothing works for client businesses until the platform owner has a Meta app
through App Review with a verified business, and a TikTok developer app through TikTok's review
(docs/social-inbox.md). Not built: images and files in replies, conversations on a contact's
timeline, assigning conversations, notifications for new messages, comments and mentions,
WhatsApp, a data deletion callback for Meta (instructions page instead), and reading TikTok
messages from EEA, Swiss or UK users, which TikTok does not allow.

## ADR-065 — Social inbox, part two: real time, saved media, receipts and rate limits

**Context.** The owner asked for a true instant-messaging experience instead of the 20-second
refresh of ADR-064, for customers' photos and files to survive the platforms' expiring links,
and for delivery and read status, rate-limit handling and a two-pane inbox. Facts that shaped it
(Supabase, Meta and TikTok documentation, November 2026): `realtime.send` inserts a broadcast
into `realtime.messages`, catches its own errors, and is executable only by `postgres`; private
channels are authorised by RLS on `realtime.messages`, evaluated when a browser joins and cached
for the connection. Meta's attachment and profile picture links expire ("in a few days" for
Instagram). Meta throttles with codes 4, 17, 32, 613 and 80000–80014 and reports the wait in
`X-Business-Use-Case-Usage`. TikTok's return code 40100 means throttled, 40105 an invalid token
(ADR-064's client wrongly treated 40100–40105 alike, so throttling would have asked businesses
to reconnect: fixed). TikTok's media are fetched by media id through
`/business/message/media/download/` (a 24-hour link).

**Decision.**
1. *Supabase Realtime is added to the stack* (owner's approval, 18 November 2026), for this use:
   database triggers on `social_conversations` and `social_messages` call `realtime.send` on
   the private channel `social:<tenant id>` with **only the conversation id**; the browser then
   reloads through the ordinary RLS-checked server components. The channel never carries what
   anyone wrote, so a mistake in channel authorisation cannot leak a message. The policy
   `social_inbox_receive` lets a browser join only with `social.view` in that business, while the
   feature is on and the business open (`app.social_channel_allowed`). The triggers are `security
   definer`, skip quietly where Realtime is not installed and can never stop a message being
   stored. Without a live channel the page refreshes every 30 seconds. CI now starts Realtime.
2. *Media are copied into the private `social-media` bucket* (25 MB cap, no storage policies)
   at `{tenant}/social/{conversation}/{message}/...` and avatars at `{tenant}/social/avatars/...`,
   after the webhook has been answered (`after()`), or after an import. The download address
   comes from a payload, so it is fetched only over https from the platforms' media hosts, with
   redirects followed by hand and checked at every hop, a size cap, and the leading bytes matched
   to an accepted type (images, mp4/mov, common audio, pdf). A refused file is marked `skipped`, a
   failure `failed` with its link kept. Files are served by `/api/social/media/...` and
   `/api/social/avatar/...`, which check `social.view` under RLS on every request and redirect to
   a one-minute signed link. Viewing a message's media is not audited, as reading its text is not.
3. *Erasure and deletion reach the media:* erasing a person blanks their inbound messages, name,
   handle and picture in linked conversations and removes the files; deleting a business empties
   its folder in both buckets.
4. *Receipts:* Messenger deliveries and reads, Instagram's `messaging_seen` and TikTok's
   `im_mark_read_msg` move replies `sent → delivered → read`, never back. TikTok's read receipt
   cannot be confirmed through the API, so it is applied only from a signed notification.
5. *TikTok signatures:* `TikTok-Signature: t=…,s=…` (HMAC-SHA256 of `t.body` with the app
   secret, five minutes) is checked. The scheme is the one TikTok documents for its webhooks but
   could not be confirmed on the Business Messaging pages, so a notification that fails it is
   only ever treated as unsigned, never rejected: messages are still read through the API, and
   unsigned reads are limited to six per conversation a minute.
6. *Rate limits* become `RATE_LIMITED` with the wait when known; the reply is kept as failed and
   **Retry** sends the same message again after re-running every check. A throttled account is
   not marked for reconnecting.
7. *UI:* two panes from the `lg` breakpoint (list left, thread right), one pane on phones; each
   message line names its platform; replies appear at once (`useOptimistic`) and then show sent,
   delivered, read or failed.

**Consequences.** Hosted Realtime must have "Allow public access" switched off so only private
channels exist (docs/social-inbox.md). Media storage grows with use and is paid by the platform.
Revoking a person's access stops their Realtime signals only when their session token renews
(Supabase caches channel authorisation per connection); the signals carry ids alone.

## ADR-066 — WhatsApp in the social inbox, and a Marketing section

**Context.** The owner asked for a Marketing module whose first part is one place to read and
answer customers on every platform, naming WhatsApp beside Facebook, Instagram and TikTok
(ADR-064). Facts that shaped it (Meta's WhatsApp Business Platform documentation, read 20
November 2026):
- A platform that onboards other businesses is a *Tech Provider*. It needs business
  verification and App Review for `whatsapp_business_messaging` and
  `whatsapp_business_management`; the review asks for a video of a message sent from the app and
  of a template *created in the app*. Until then at most 10 new WhatsApp accounts a week.
- Businesses connect through *Embedded Signup*, which "relies on the JavaScript SDK"; a redirect
  flow is not documented. v2 and v3 were retired on 15 October 2026.
- The code it returns lives five minutes and is exchanged for a Business Integration System User
  token (no expiry by default). A new number is registered with a six-digit two-step PIN.
- *Coexistence* (a number that stays in the WhatsApp Business app) is supported in Australia
  since October 2025. Messages sent from the phone arrive as `smb_message_echoes`, and history
  (180 days, media ids for only 14) and contacts can each be asked for once, the history within
  24 hours. Such a number is fixed at 20 messages a second.
- Free-form messages only within 24 hours of the customer's last message; after that only an
  approved template.
- Since 1 October 2026 Meta again charges for replies inside the window beyond 1,000 a month per
  number. Without a payment method on the business's own WhatsApp account, those beyond the free
  1,000 are not delivered. The business pays Meta directly, not through the platform.
- Media are fetched by id and the download needs the token; webhook media ids last 7 days.
  Webhooks are signed like every Meta webhook and may carry up to 3 MB.

**Decision.**
1. *WhatsApp is a fourth platform of the `social` feature*, on the same Meta app, permissions and
   tables. A business phone number is a `social_accounts` row (`external_id` = phone number id,
   `provider_business_id` = WhatsApp Business Account). Conversations keep the customer's number
   (`participant_phone`); the number is also their id, or their business-scoped user id when
   they hide it.
2. *Meta's SDK is loaded on one page only, on purpose* (owner's approval, 20 November 2026).
   - It loads on Connected accounts, and only after an admin clicks **Connect WhatsApp**. The
     second click opens Meta's window, because a popup must come straight from a click.
   - Embedded Signup hands the page the code plus the account and number ids. A Server Action
     (`social.manage`) exchanges the code on the server.
   - The ids come from the browser, so they are trusted only once the business's own new token
     finds that number in that account. The state cookie of ADR-064 is not needed: no redirect
     carries the code.
3. *Two ways to connect*, chosen by the business:
   - *A new number:* registered for the Cloud API with a random PIN. The PIN is sealed in the
     credentials row's second secret, rotated and cleared like a token, and never shown.
   - *The number on its WhatsApp Business app:* the app stays in use. Contacts and history are
     asked for at once.
     - History is stored without counting as unread or opening the 24 hours, since the window
       belongs to Cloud API messages.
     - A media placeholder is filled when its file arrives.
     - Messages sent from the phone appear in the thread, and so do their edits and deletions.
     - The app's contact names name existing conversations.
4. *Templates* (`social_message_templates`):
   - They belong to the business, behind the feature switch. Anyone with `social.view` can read
     them; only `social.manage` can write them (RLS).
   - They are kept per number, each number of an account holding the account's templates, and
     kept current by **Refresh** and by Meta's `message_template_status_update` webhook.
   - Meroidea creates (text heading, body with numbered placeholders and examples, footer), lists
     and deletes them.
   - It sends a template's *body values only*, so templates with a media header, a button value
     or a code are listed as "send from WhatsApp Manager".
   - After 24 hours the reply box becomes a template picker with a preview. Retry resends the
     same template.
5. *Delivery states:*
   - `sent → delivered → read` from WhatsApp's statuses, never back.
   - A later `failed` explains itself in words: a closed window, billing, the customer's block.
     WhatsApp's 130429 and 131056 are rate limits.
6. *Media* are fetched by id, and the token goes only to Meta's file hosts (`fbsbx.com`,
   `facebook.com`, `whatsapp.net`), checked again at every redirect. A redirect elsewhere gets no
   token. Word, Excel and PowerPoint files are now kept, recognised by declared type and zip
   bytes.
7. *Erasure* also clears the customer's number. On WhatsApp it replaces their id in the
   conversation, so a later message starts a new conversation with no link to the erased one.
8. *Marketing* becomes a section of the menu, holding the Social inbox and WhatsApp templates.
   The `social` permissions are listed under it in the role editor. The sidebar now highlights
   the most specific item.

**Consequences.**
- The platform owner must become a Tech Provider: business verification, then App Review with the
  two videos. That is the long pole, as for ADR-064.
- Each business adds its own payment method in Meta Business Suite; the accounts page says so.
- The 24-hour rule and Meta's charges are visible in the reply box and on the templates page.
- Not yet: images or files in replies, media headers and button values in templates, reactions,
  WhatsApp calls, and marking customers' messages as read in WhatsApp (blue ticks).
- The SMS channel the owner also asked for is a separate decision: provider, who holds the
  account, Australia's sender ID rules.

## ADR-067 — Social inbox, part four: assignment, snooze, search, three panes, files in replies, read receipts

**Context.** The owner reviewed the unified inbox against a full omnichannel spec. Most of it was
already built and live (ADR-064 to ADR-066). The owner chose four gaps to close: assigning,
snoozing and search; a three-pane inbox with a live reply-window countdown and its own error
code; photos and files in replies; and read receipts.

The owner also confirmed what stays as it is:
- the existing tables are extended, not rebuilt under new names;
- no raw webhook payloads are kept (data minimisation, `docs/database.md`);
- webhook secrets stay with the platform owner and are never shown to businesses.

Facts used (developer documentation read 21 November 2026):
- **Messenger** sends attachments by URL (`message.attachment {type, payload.url}`). The same
  24-hour window and HUMAN_AGENT tag apply. `sender_action: mark_seen` tells the customer their
  message was seen.
- **Instagram** sends images (PNG/JPEG, 8 MB), video, audio and PDF files by URL. Its
  documentation shows no mark_seen for businesses.
- **WhatsApp** prefers media uploaded with `POST /{phone-number-id}/media` and sent by id.
  Limits: images 5 MB, video and audio 16 MB, documents 100 MB. Captions are allowed on images,
  video and documents. `status: read` marks the chat read.
- **TikTok's** own pages render only in a browser. Two third-party implementations say an IMAGE
  is uploaded with `/business/message/media/upload/` (multipart `business_id`, `media_type`,
  `file`; JPG/PNG, 3 MB) and then sent with `message_type: IMAGE`. They also say an image cannot
  carry text. No TikTok webhook challenge or business read receipt was found documented.

**Decision.**
1. *Assignment:*
   - `social_conversations.assigned_user_id` references the business's memberships (composite
     foreign key).
   - Anyone who can reply may give a conversation to a colleague who can read the inbox, or back
     to the whole team. The colleague gets an in-app notice that never contains what was said.
   - Assignment changes are audited. There is a **Mine** view.
2. *Snooze:*
   - A snoozed conversation has status `snoozed` with `snoozed_until` (a check keeps the two
     together). It leaves the Open view and is back on its own when the time passes: the query
     treats an expired snooze as open, so no scheduled job is needed.
   - A customer writing again reopens it at once. Marking it done or open clears the snooze.
   - The quick choices are worked out in the business's timezone; a custom time is limited to
     90 days.
3. *Search* covers the customer's name, handle and number, and what was said. It uses
   case-insensitive matching on trigram indexes, and a `%` or `_` typed in is searched for
   literally.
4. *Three panes:*
   - From 1536 px the conversation page shows the list, the thread and a details pane (customer,
     linked contact, assignment, status, snooze). Below that width, the details open as a sheet.
   - The reply window counts down live, including the 7 days for a reply from a person on
     Messenger and Instagram. When it closes, the page reloads and shows the right reply box.
   - A closed window is refused with the new error code `WINDOW_EXPIRED` instead of `CONFLICT`.
5. *Files in replies:*
   - The browser asks for a one-time upload ticket for a path the server chose, under
     `{tenant}/social/{conversation}/outbound/`, and uploads straight to the private
     `social-media` bucket.
   - Before sending, the server checks three things: the path belongs to this conversation, the
     leading bytes match an accepted type, and the platform takes that type and size. A refused
     file is deleted.
   - Per platform:
     - WhatsApp uploads the file to WhatsApp, then sends it by id, with the caption.
     - Messenger and Instagram send a ten-minute signed link to the object.
     - TikTok uploads an image and sends it by media id.
   - Words go with a file only on WhatsApp. Elsewhere the composer sends them as a second reply.
     Retry sends the same file again.
6. *Read receipts:*
   - When someone who can reply opens a conversation with new messages, Meroidea tells WhatsApp
     (read) and Messenger (mark_seen, within its window). This is best effort and runs after the
     page has its answer.
   - Instagram and TikTok document no such call, so nothing is sent there.
7. *Settings → Channels* lists each connected account and its health, and links to Connected
   accounts and WhatsApp templates. It shows no webhook address, verify token or secret.

**Consequences.**
- An upload that is never sent stays in the bucket until the business is deleted. This is small,
  private, and only possible for people who can reply.
- TikTok's image fields come from third-party code. They are to be confirmed with TikTok's
  review, as for ADR-065's signature scheme.
- A colleague's notice of an assignment is in the app only, not by email.


## ADR-068 — Inbox foundations: private notes, saved replies, presence, finding the sender's contact

**Context.** The owner asked for a shared omnichannel inbox across the social channels, WhatsApp,
email and live chat, plus tickets with SLA timers, a public knowledge base and links to projects.
The owner approved a phased plan on 21 November 2026. It holds these decisions:
- the `social_*` tables are kept and extended (ADR-067);
- email comes in through Resend, with no IMAP or SMTP;
- WhatsApp stays on the Cloud API, with no Twilio;
- knowledge-base custom domains wait;
- Realtime Presence is approved for collision detection;
- the live-chat visitor side will poll;
- `react-markdown` is approved for the knowledge base.

This record covers phase 1: what every channel added later builds on.

**Decision.**
1. *Private notes* are `social_messages` rows with `direction = 'note'`, written by
   `src/modules/social/team-service.ts` (`addNote`, `social.reply`).
   - A check keeps a note free of provider fields (no external id, no attachments, status
     `sent`). A restrictive insert policy makes a session write a note only in its own name, and
     the body is not in the update grants, so a note never changes.
   - A note never moves the conversation's last message, preview or reply window, and is allowed
     whatever the platform's window says.
   - The audit log records that a note was made, never its words. Notes are kept when a contact
     is erased, as staff notes on tickets are (0062).
   - Every customer-facing path added later (email, live chat) must leave `note` rows out. Their
     tests must prove it.
2. *Saved replies* (`social_canned_responses`):
   - A person keeps their own with `social.reply`; the team's shared ones need the new
     `social.canned_manage` (Admin, and Managers who can already reply). RLS enforces the same
     split.
   - `/` in the reply box finds a saved reply by shortcut or title.
   - `{{contact.first_name}}`, `{{contact.name}}` and `{{agent.name}}` are filled in on the
     server when the page is built. An unknown placeholder is left as typed so the mistake shows.
3. *Presence:*
   - Realtime Presence runs on its own private channel `social-presence:<tenant>`, joined
     through `app.social_presence_allowed` (`social.view`, business open).
   - A tab announces only `{conversationId, typing}` under its user id. The thread shows
     "Sam is typing…" and "Alex is also looking at this".
   - It is a hint, never a lock. A member could claim a false typing state about themselves;
     nothing more, since the payload carries no content.
4. *Finding the sender's contact* (`src/modules/leads/channel-intake.ts`):
   - It runs from a verified webhook only, when the customer writes. WhatsApp senders are looked
     up by number now, and email senders will be looked up by address.
   - Exactly one match is linked (`contact_match = 'auto'`). Several matches link nobody and are
     offered to staff (`suggested`), so a shared family number never merges two histories.
   - A link a person made or removed is never touched again (`manual`).
   - Each account can opt in to making a new lead for unknown senders (`created`). The lead is
     routed like a website enquiry, in the "new" lead status, with the account's lead source.
   - This is off by default, because social accounts draw spam. The setting is written only by
     `app.social_set_account_settings` (`social.manage`), because the account update policy also
     admits `social.reply`.
   - The new lead's intake event and timeline entry name the conversation, never its words.
   - Imports and WhatsApp history are not matched. Without the `crm` feature nothing is matched
     or created.
5. *Timeline:* a contact's conversations appear on their timeline (channel, account, message
   count, link) for people with `social.view`. They are read where they live, never copied into
   `activities`.

**Consequences.**
- Phase 2 (tickets and SLA) can turn any conversation into a ticket.
- Email and live chat (phases 3 and 5) arrive as two more `platform` values. They reuse matching,
  notes, saved replies and presence as they are.
- Meta and TikTok senders carry no phone or email, so for them only the opt-in lead creation
  applies.
- Saved replies are not soft-deleted: they are tools, not business records.


## ADR-069 — Tickets with response targets: SLA policies, business hours, and links to the CRM and inbox

**Context.** Phase 2 of the plan the owner approved on 21 November 2026 (ADR-068). The owner's
decisions:
- SLA policies are per business and per priority: Low, Medium, High, Urgent. The stored values
  stay `low | normal | high | urgent`, and `normal` is shown as Medium.
- Each policy has a first-response target and a resolution target, counted in business hours.
- The clock pauses while a ticket is pending the customer, **for resolution only** (owner's
  answer).
- A background job warns about tickets at risk and breached, and live badges show On track, At
  risk or Breached.
- Any conversation can become a ticket, linked to its contact, organization and open
  opportunities.

Before this, ADR-037 had first-reply targets in clock hours only, no resolution target, no
escalation, and a `tickets` table whose whole row `authenticated` could update.

**Decision.**
1. *All SLA time lives in the database.*
   - `app.business_add` and `app.business_minutes_between` count minutes inside a business's
     opening hours, in its timezone (daylight saving included). They skip its public holidays when
     asked, reusing the Rosters list (`public_holidays`).
   - The `tickets_sla` trigger sets every SLA column on insert and on each status, priority or
     policy change.
   - So a ticket changed by staff (RLS), by the customer on their ticket page (`public.ts`), or by
     a channel webhook follows exactly the same rules, and the browser never needs to know the
     opening hours.
2. *The clock model.*
   - Due time = `business_add(created_at, target + paused minutes)`. At risk is the same with
     `at_risk_percent` of the target.
   - `pending`, `solved` and `closed` stop the resolution clock. Leaving them adds the counted
     standing time and moves the resolution times on. A ticket solved and reopened therefore
     resumes with the time it had left.
   - The first-response clock never pauses. It is met by the first reply, which the trigger
     records once, at the moment it happens, so it cannot be back-dated.
   - Changing the priority or policy recalculates everything and lifts a breach whose new time is
     still ahead.
3. *Nobody types SLA times.* Sessions lose update on `tickets` and get it back column by column,
   without the SLA columns. This closes the 0040/0054 grant that let anyone with `tickets.work`
   rewrite the whole row through the API.
4. *Policies.*
   - Every business gets "Standard": first replies as ADR-037 had them, and resolutions in 4 h,
     1 day, 3 days and 7 days, around the clock. It is created in migration `0078` and at
     provisioning.
   - Helpdesk → Response targets (`tickets.manage`) edits the targets, the at-risk point
     (default 75%), an escalation person and the business hours (several spans a day allowed).
   - Saving re-applies the policy to the tickets still being worked.
   - The schema allows several policies; one default is used for now.
5. *The sweep* (`app.sla_sweep`, pg_cron every 5 minutes, ADR-011):
   - It marks targets that are past due and sends in-app notices.
   - Recipients: the assignee; on a breach, also the policy's escalation person; when neither
     applies, everyone with `tickets.manage`.
   - A notice names the ticket number and the target only, and lands once per ticket and target
     (dedupe key). Paused targets are skipped.
   - Badges do not depend on the sweep: the server stores the at-risk and due instants, and the
     browser compares them with its clock every 30 seconds.
6. *The CRM and the inbox.*
   - Tickets gain `organization_id`, `conversation_id` and `ticket_opportunities`. These are
     filled from the contact's primary organization and open opportunities, within what the
     creator may see.
   - `contact_id` finally gets its composite foreign key (`0077` clears any orphans first).
   - A conversation becomes a ticket from its details panel (`tickets.work` + `social.view`). One
     ticket follows a conversation at a time: asking again returns the open one.
   - Replies on such a ticket go to the customer on the channel through `replyToConversation`,
     with its permission and reply-window checks, and live in the conversation; no email is sent.
   - A customer writing again reopens a ticket that was pending or solved. Each account can also
     open a ticket for every new conversation (off by default).
   - That follow-up runs in a savepoint after the message is stored, so it can never lose the
     message.
7. The queue gains an **At risk** view and sorts by the soonest running due time.

**Consequences.**
- Hosted Supabase needs `pg_cron` enabled; the migration creates it where available. Without
  it, badges still work but nobody is notified.
- Public holidays are edited in Rosters settings. A business without the Rosters feature has
  none to skip.
- Policy changes apply to open tickets at once, which can turn some At risk or Breached
  immediately.
- Only one policy is chosen automatically (the default). Rules by channel or category are a
  later step.
- Notices are in-app only. Emailing them needs the notification email path, which runs from the
  application rather than the database.


## ADR-070 — Email inbox: Resend inbound and outbound, threads, and its own feature

**Context.** Phase 3 of the plan the owner approved on 21 November 2026 (ADR-068), with the
owner's choices: Resend rather than IMAP/SMTP, and threading that keeps `Message-ID` and
`In-Reply-To`. Resend's documentation, read on 22 November 2026, says:
- the `email.received` webhook carries metadata only;
- the words, headers, `message_id` and an `authentication` result (SPF, DKIM, DMARC as `pass |
  fail | gray | …`) come from `GET /emails/receiving/{id}`, and attachments' short-lived
  `download_url`s from `GET /emails/receiving/{id}/attachments`;
- a receiving domain gets mail for any address at it;
- `POST /emails` takes custom `headers`, `reply_to`, attachments by `path`, and an
  `Idempotency-Key`;
- whether a custom Message-ID is honoured is not documented, but the RFC Message-ID arrives as
  `data.message_id` on `email.sent` and later events;
- webhooks are signed the Svix way.

Two details were not documented: whether `headers` holds `In-Reply-To` and `References`, and
whether plus-addressing works.

**Decision.**
1. *A fifth inbox channel, not a new table set.*
   - `social_accounts.platform = 'email'`; the account is the business's address at the
     platform's `INBOX_EMAIL_DOMAIN`, created from Connected accounts (`social.manage`).
   - Addresses are unique while live, and the platform's own and reply addresses are reserved.
   - Email conversations are threads (`participant_id = email:<uuid>`) with `participant_email`,
     `subject` and a secret `reply_token`.
   - Messages carry `email_message_id` and `email_meta`.
   - Notes, saved replies, presence, assignment, snooze, search, tickets and SLA all apply
     unchanged.
2. *Threading that does not depend on undocumented headers.*
   - Every reply's Reply-To is the thread's own address `r-<24 random characters>@<domain>`. The
     catch-all receiving domain delivers it, and a message sent to it joins its thread.
   - `In-Reply-To` and `References` are used as well when Resend passes them. Our replies' real
     Message-IDs are recorded from `email.sent`, and replies set `In-Reply-To` and `References`
     so they thread in the customer's mail program.
   - A message joins a thread only from that thread's customer address. Anyone else starts their
     own thread.
3. *The sender is trusted only when authenticated.*
   - A From address can be forged. A sender is linked to a contact or made a lead only when
     Resend reports DKIM or DMARC `pass`.
   - Otherwise the match is only offered (`contact_match = 'suggested'`) and the message shows
     "Sender not verified".
   - Machine mail (Auto-Submitted, Precedence, List-Id and similar, mailer-daemon and no-reply
     senders) never makes a lead or opens a ticket.
4. *Words, not HTML.*
   - The text part is kept, or HTML reduced to text, without the quoted history, up to 20,000
     characters, and always shown as text.
   - Replies go as text plus an escaped HTML copy.
   - Attachments are copied through the media pipeline from Resend's attachment host, at most ten
     per email. Replies can attach one image, PDF or Office file up to 10 MB, sent by a ten-minute
     link.
5. *The webhook* `/api/webhooks/resend`:
   - It verifies the Svix signature on the raw body (5-minute tolerance, any `v1` signature in the
     list), checked against Svix's published test vector.
   - It is idempotent on Resend's email id, rate-limits 60 emails an hour per sender per inbox and
     2,000 per inbox, and answers 500 on failure so Resend retries.
   - Delivered, bounced, complained, failed and suppressed events move a reply's status, never
     backwards.
6. *Its own feature, shared permissions.*
   - The new feature is `email_channel`. The `social` permission family now needs the group
     `inbox` (`social` or `email_channel`), in `app.permission_feature`, `app.feature_enabled`,
     `app.my_context` and `src/lib/features.ts` (`FEATURE_GROUPS`).
   - Restrictive `inbox_channel` policies hide each account's rows while its own channel's
     feature is off. A business can have email without social media, or the other way round.
   - The menu says **Inbox**.

**Consequences.**
- The platform owner sets up a Resend receiving and sending subdomain, its MX, SPF and DKIM
  records, and a webhook with the events above (docs/email-inbox.md).
- Replies come from the inbox address, not the business's own domain (later).
- A forwarded email whose DKIM did not survive forwarding stays "not verified" until a person
  links it.
- No new email to someone who has not written first (changed by ADR-089); the received HTML is
  not kept.
- Rate-limited mail is dropped, not queued.


## ADR-071 — Knowledge base: a public help portal, Markdown articles, and reads by known contacts

**Context.** Phase 4 of the plan the owner approved on 21 November 2026 (ADR-068). The owner
approved `react-markdown` for article text. Custom domains wait. As noted in the plan, an
anonymous visitor cannot be tied to a contact without tracking cookies. So a contact's reads
come only from links sent to them.

**Decision.**
1. *Feature and permission.*
   - The new feature `knowledge_base` brings the permission `kb.manage` (Admin and Manager).
   - People who answer customers (`social.reply`, `tickets.work`) can find **published** articles
     and link them from replies. RLS keeps drafts to editors too.
2. *Articles.*
   - Markdown, with a title, summary, category and an address made from the title, unique per
     business. The editor has Write and Preview tabs.
   - Postgres full-text search on a generated `tsvector` (`simple` configuration, so it works in
     any language) plus title matching. No search engine, as the roadmap requires.
   - Read counts and feedback tallies are written by the public module only; editors cannot
     change them (column grants).
3. *Safe rendering.*
   - One `Markdown` component renders articles, with react-markdown's `skipHtml` and its URL
     filter.
   - Links are `rel="noopener noreferrer nofollow ugc"`; pictures load over https only and send no
     referrer.
   - Unit tests render hostile Markdown (script tags, `onerror`, `javascript:` links) and check
     nothing executable survives.
4. *The portal* `/help/<business slug>`:
   - It is closed until the business opens it. It serves only an open business with the feature on.
   - Pages: a home page with search and categories, article pages with title, description,
     canonical and Open Graph metadata, and an XML sitemap at `/help/<slug>/sitemap.xml`.
   - "Was this helpful?" goes to `/api/help/<slug>/feedback`, with a honeypot, size cap, Zod and a
     per-sender limit. A reason is kept only with a "no".
5. *Reads by known contacts.*
   - An agent inserts an article from the reply box (inbox or ticket). When the conversation or
     ticket has a contact, the link carries a random 32-character token; only its sha256 is stored,
     with the contact, the source and a 365-day expiry.
   - The article page reports the read from the browser to `/api/help/<slug>/view`, then removes
     the token from the address bar. The page sends no referrer.
   - A read counts once per link per day, only when the token, the business and the article all
     match.
   - Reads show on the contact's timeline ("Read the help article …") and on their tickets.
   - Erasing the person deletes their links and reads.

**Consequences.**
- Mail security scanners that run scripts can still register a "read". The record means "the
  link was opened", not certainly by the person.
- Anonymous portal reads are counted only in totals, rate-limited per visitor.
- Not built: custom domains, article versions, several languages per article, and pictures
  uploaded to Meroidea (articles link pictures hosted elsewhere, over https).

## ADR-072 — Live chat: a website widget in a frame, polling, and a signed identity

**Context.** Phase 5 of the plan the owner approved on 21 November 2026 (ADR-068). The owner
approved polling for the visitor's side, so no new service is added. Realtime stays on private
channels for signed-in staff only (ADR-065). A visitor cannot be trusted to say who they are, and
a business wants chats from its customers joined to their records.

**Decision.**
1. *A channel like the others.*
   - A widget is a connected account with platform `livechat` under the new feature `live_chat`,
     which joins the `inbox` feature group. Its chats sit in the same inbox, with the same notes,
     saved replies, assignment, presence, tickets and SLA.
   - Live chat has no reply window and takes text only, up to 2,000 characters.
   - An admin (`social.manage`) creates widgets on Connected accounts.
2. *The widget.*
   - The business pastes one script tag (`/widget/v1.js` with `data-key`). It draws a button and
     opens a frame of `/chat/<key>`. The chat itself runs in that frame, on Meroidea's origin.
   - The business lists the sites allowed to show it (up to 10 https origins). `proxy.ts` sends
     `Content-Security-Policy: frame-ancestors <those sites>` for the frame, looked up once a minute
     per widget; a widget with no sites cannot be framed. `next.config.ts` leaves `/chat/` out of
     the `DENY` rule for this.
   - The loader and the frame talk with `postMessage`, each checking the other's window and origin.
3. *The visitor.*
   - Starting a chat gives the visitor a random 32-character token; only its sha256 is stored in
     `livechat_visitors`. The token is kept in the frame's storage (browsers keep it per site) and
     sent in a request body or the `x-chat-token` header, never in an address.
   - Routes: `POST /api/chat/<key>/session`, and `GET` / `POST /api/chat/<key>/messages`. No
     session; every query starts from the key and stays within that widget's business. The routes
     cap body size, validate with Zod, and limit new chats per address and per widget, and messages
     per visitor and per widget.
   - Each message carries a client id, so a retry is stored once. The frame polls every 3 seconds
     while the chat is open and visible, else every 20. Each poll looks 30 seconds behind its
     cursor, because a transaction that began earlier can commit later; the frame drops repeats.
   - A visitor sees what they wrote and the business's replies: never a note, never another chat.
     A name and email can be given until the first message, then are kept, so a chat cannot change
     hands.
4. *Who the visitor is.*
   - Each widget has an identity secret, sealed like an account token and shown once when made or
     replaced. A site whose visitors sign in signs the visitor's email on its own server
     (HMAC-SHA256, hex) and passes `{ email, name, signature }` to the loader.
   - A valid signature (checked in constant time) marks the email verified. Only a verified email
     links the chat to the matching contact. A self-given email that matches is only suggested to
     staff, as with an unverified email (ADR-070). A wrong signature is ignored and the visitor
     carries on unverified.
   - A token whose verified email differs from a new signed identity starts a new chat (someone
     else signed in on that browser).
   - With "new lead for unknown senders" on, a visitor who left an email and matches nobody becomes
     a lead, as a website form would make one. A visitor with no email never does.
5. *Erasure and removal.* Erasing a contact clears the name and email of visitors in their chats or
   who gave their email. Disconnecting a widget forgets its secret, and its routes stop answering.

**Consequences.**
- Polling costs one small indexed query per open chat every 3 seconds. That is fine at the scale
  of the target businesses. Server-sent events or Realtime for visitors would be a later decision.
- In browsers that partition or block storage in frames, a visitor's chat lasts only as long as the
  page, or the site's own partition.
- Not built: attachments from visitors, typing indicators, offline email of replies to visitors,
  per-agent names in the widget (replies show the widget's name), office hours.

## ADR-073 — Marketing in three areas: Social inbox, Email and campaigns; one inbox layout with each channel's own feel

**Context.** The owner asked, on 23 November 2026, for three sub-modules under Marketing: a Social
inbox with every social channel in one sorted list and a filter per channel, styled like each
channel; Email showing only email with customers; and Marketing campaigns. The owner chose these
decisions:
- one inbox layout with a native feel per channel, rather than copying each channel's interface;
- Email split into Customers, To review and Filtered, rather than hiding non-contacts outright;
- email through the Meroidea inbox address only, with no Gmail or Outlook sync;
- campaigns shown in the menu as coming soon, and planned next.

**Decision.**
1. *Menu.*
   - Marketing has exactly **Social inbox** (`/social`), **Email** (`/email`) and **Marketing
     campaigns** (shown disabled until built).
   - A navigation item's `feature` may now list several features, any of which shows it. The Social
     inbox needs `social` or `live_chat`; Email needs `email_channel`. Each area's pages return
     "not found" while its feature is off.
   - WhatsApp templates, Saved replies and Connected accounts leave the menu for a **Settings**
     menu on each area's header. Their addresses are unchanged. Connected accounts shows one area
     at a time (`?area=email` for the inbox address).
2. *Two areas over one set of tables.*
   - Conversations stay in `social_*` (ADR-067). `listConversations` takes the area: the Social inbox
     never lists email, and Email lists only email.
   - `/social/{id}` and `/email/{id}` share one conversation screen. A conversation opened under the
     other area's address is redirected to its own, so old links, tickets and notifications keep
     working.
   - Server actions refresh both areas.
3. *Social inbox filter.* A chip per connected channel, with "All channels" and an unread count
   per channel. The filter is kept in the address.
4. *A native feel, not a copy.*
   - Copying Messenger's, Instagram's or WhatsApp's interfaces would go against Meta's brand terms
     and risk the app review that messaging needs. It would also split the team's tools (notes,
     assignment, presence, SLA) across several layouts.
   - Instead every channel keeps one layout, with:
     - the channel's own mark (paths from Simple Icons 13.21.0, CC0; used only to show the source,
       as the brand terms allow);
     - its colour on the conversation's top edge, and as a light tint behind the business's replies
       (theme tokens `--channel-*`, never text on a brand fill, for contrast);
     - its words and limits: "Seen" on Messenger and Instagram, "Read" with ticks on WhatsApp, a
       "replies left of 10" counter on TikTok, and "Visitor on your website" on live chat.
5. *Instagram stories.*
   - A reply to the business's story (`message.reply_to.story.url`, confirmed against Meta's
     Instagram messaging webhook docs) is kept as a `story_reply` attachment. A mention arrives as a
     `story_mention` attachment.
   - Both are saved through `media.ts` when the message arrives. Meta does not document how long the
     link lasts, so it is never left to fetch later.
   - The thread shows "Replied to your story" or "Mentioned you in their story" with the picture,
     or that the story is no longer available.
6. *Email folders.*
   - **Customers:** threads linked to a contact.
   - **To review:** threads from people who are not contacts yet.
   - **Filtered:** threads where every inbound message is an auto-reply, bounce or list mail
     (`email_meta.automated`, ADR-070), plus unlinked senders marked "Not a customer".
   - Every thread is in exactly one folder, so nothing received is lost from view.
   - "Not a customer" (`social.reply`) stores the address in `email_sender_rules`. It applies to that
     sender's later emails too, which are still received and kept. "Move back" deletes the rule.
     A sender linked to a contact cannot be marked.
   - The audit row names the thread, never the address.

**Consequences.**
- Saved replies stay shared by both areas; one list serves both.
- The email folders are computed per query (an `exists` per thread). This is fine at the target
  scale. A stored folder column would be the next step if lists grow large.
- Not built here: Marketing campaigns (email and WhatsApp, under the Spam Act 2003: consent,
  sender identification, unsubscribe within five working days), and Gmail or Outlook sync.

## ADR-074 — AI assistant: Gemini drafts, people approve

**Context.** The owner asked for an AI assistant that drafts invoices, rosters and messages,
reviews documents and suggests next steps, on Google Gemini's free tier through the official SDK,
with two models: `gemini-3.8-flash` for reasoning and tool calling, and `gemini-3.5-flash-lite` for
fast drafting. AI must never finalise money, send messages or change a live roster by itself.
Every read must stay within the person's business and permissions, and every action audited.

**Decision.**
1. *A feature and a permission.* New feature `ai_assistant` and permission `ai.use` (family `ai`,
   in `app.permission_feature`, migration `0083`). Admins and Managers get it; an admin can give it
   to anyone. The feature is off until the platform owner switches it on per business.
2. *One service.* `src/server/ai.ts` holds the key (`GEMINI_API_KEY`, server only), picks the model
   by tier (`reasoning` / `fast`; names overridable by `GEMINI_MODEL_REASONING` /
   `GEMINI_MODEL_FAST` when Google retires one), and retries 429 and 503 with exponential backoff
   and jitter, at most twice. It waits as long as Google's `retryDelay` asks when that is under 8
   seconds, and gives up at once when it is longer (a daily quota: waiting cannot help). The SDK's
   own retries are off. Failures become plain messages; only the HTTP status is logged.
3. *Tools prepare; people approve.* The reasoning model gets function declarations for only the
   tools the person's permissions allow (invoice `invoices.manage`, roster `rosters.manage`,
   message `contacts.view`, next steps `opportunities.view`/`tasks.view`, document review when a
   file is attached). A tool reads through the owning module's own scoped queries, and returns a
   preview artifact. **No tool writes.** Approving runs the module's ordinary service from the
   person's own click (`approveInvoiceDraft` → `saveInvoice` as a draft; `approveRosterPreview` →
   `createRoster` + `saveShift` as unpublished changes; `approveNote` → `logActivity`). Each service
   checks permission, scope and its rules again and audits itself; an `ai_approve` row records where
   the record began.
   - Invoices: previewed, not saved, because invoice numbers have no gaps and a discarded draft
     would leave a voided number. Totals are worked exactly as the database works them; the
     database recalculates on save. Approval always makes a new draft; sending stays separate.
   - Rosters: the model turns the request into shift requirements; a deterministic solver assigns
     people. It never rosters anyone on pending or approved leave, never double-books (overnight
     shifts included), gives one shift a day each, balances hours including shifts already rostered,
     fills the seat the fewest people can take first, and leaves a seat vacant rather than break a
     rule. Approval only adds shifts, never replaces one; staff see nothing until a manager
     publishes.
   - Messages: email and SMS drafts are sent by the person from their own app (`mailto:` /
     `sms:` links); only an internal note is saved here, on approval.
   - Next steps: deals and tasks go to the model under short refs (D1, T1), and every link in the
     answer is built from the item, never written by the model; a made-up ref is dropped.
4. *An agent loop with limits.* One action per request; at most three model turns. A tool that
   needs input (two contacts with that name, an invalid date) answers the model, which corrects
   itself or asks the person. The last turn is forced to answer in words.
5. *Data minimisation and injection.* Tools send only what the task needs: names, history, deal
   and task facts; never dates of birth, contact emails or phone numbers. Workspace text goes to
   the model inside fenced `<crm_data>` blocks with an instruction to treat it as data. Because no
   tool writes, a prompt hidden in a customer's message can at worst produce a preview a person
   then reads.
6. *A Server Action, not a route.* `askAssistantAction` (rules/architecture.md keeps route handlers
   for webhooks and the like). Same contract as an endpoint: `{ reply, actionTaken, artifact }`.
   Attachments (PDF, PNG, JPEG, WebP, HEIC, text; up to 4 MB, under Vercel's 4.5 MB request cap,
   so `serverActions.bodySizeLimit` is `5mb`) are typed by their leading bytes, sent inline to the
   model, and never stored.
7. *Audit and limits.* One `ai_assist` row per request: model, steps, tools and outcomes, ids and
   counts; never the prompt, the reply or record contents. Per person 30 requests an hour and per
   business 300 a day (`public_rate_limits`), because one key's quota serves every business.

8. *One assistant, separate businesses.* Every business runs the same code, models, tools and
   limits; what differs comes only from its own settings (labels, currency, timezone, features,
   roles). No business's information can reach another's assistant:
   - Every read runs as the person, under their business's row-level security, with an explicit
     `tenant_id` filter; approvals run the same way, so a preview carried into another business
     saves nothing.
   - The model keeps nothing between requests, and the app stores no conversation. The only
     shared object is the stateless SDK client.
   - The drawer is keyed by the business id, so its conversation is dropped whenever the person
     changes business (a platform owner on support).
   - Audit rows and rate-limit counters are kept per business.
   - A DB test suite states each of these.

9. *Speed and resilience (after the first week in production).* Gemini 3 thinks at length by
   default: the first live requests took up to a minute, and one ended in Google's own 504.
   - The routing step runs at `low` thinking, next steps at `low`, document review at `medium`;
     the fast model keeps its default.
   - Every attempt has a deadline (20 s routing, 25 s reasoning, 45 s documents, 15 s fast). A
     timed-out call is never retried on the same model.
   - When the reasoning model is out of quota (429), overloaded (503) or too slow (504 or our
     deadline), the fast model answers instead; free-tier quotas are per model. A conversation
     that already holds function calls stays on the model that started it, because their
     signatures are tied to it. The audit row records the model that answered and `fellBack`.
   - Building a roster without shift times repeats the previous week, day for day; with no week
     before, the assistant asks. A brief "yes" means carry on with the defaults.

**Consequences.**
- **Free tier and personal data.** Google's terms let it use prompts and responses on unpaid
  quota to improve its products, and people may review them. Business records (names, activity
  notes, invoices, documents) are personal data under the Privacy Act. Before the feature is on
  for a real business, the key should come from a Cloud project with billing enabled (paid quota is
  not used that way), and the platform's privacy notice should name Google as a processor. The
  code is the same either way; only the key changes. This is also the one way one business's
  information could ever surface elsewhere: in a model Google trains on unpaid traffic.
- The free tier's limits are small and shared by every business on the key; the per-business
  daily cap keeps one business from using everyone's share.
- Not built: streaming replies, saved conversations, documents over 4 MB (would need upload to
  storage and Gemini's Files API), editing an invoice's lines inside the card (it is edited on the
  invoice after approval), an evaluation suite for the model's answers.

## ADR-075 — Production migrations run in CI, after every check passes

**Context.** `docs/architecture.md` said migrations run "in CI against preview/prod", but the CI
workflow only migrated a throwaway local database: production was migrated by hand, outside any
record. The project rules forbid changing the cloud database by hand or from a laptop.

**Decision.**
1. A `Migrate production database` job in `.github/workflows/ci.yml` runs `npm run db:migrate` on
   a push to `main` (or a manual run on `main`), only after `checks`, `database` and `e2e` pass.
2. Its connection string is the secret `PRODUCTION_DATABASE_URL_DIRECT` in the GitHub environment
   `production`, which can require a person's approval and be limited to `main`. It is the
   Supabase session pooler URL (port 5432): GitHub-hosted runners have no IPv6, and the
   transaction pooler (6543) is for the app, not for migrations. A missing secret fails the job
   with a message, so a skipped migration never looks green.
3. The job never runs twice at once and is never cancelled part-way (`production-migrations`
   concurrency group); CI on `main` queues instead of cancelling. Drizzle applies every pending
   migration in one transaction with its journal row, so a failure changes nothing.

**Consequences.**
- Vercel deploys `main` through its Git integration, independently of CI, so a new build could go
  live minutes before its migration. Since ADR-111 a production build waits for its migration.
  Every migration must still work with the code already live (expand first; contract in a later
  release), as `rules/database.md` already asks for destructive changes.
- The first run applies everything production's `drizzle.__drizzle_migrations` does not list. If
  production was ever migrated another way, compare that table with `drizzle/meta/_journal.json`
  before the first run.
- Preview deployments still have no migrated database of their own.

## ADR-076 — MeroAI in each section, starting with rosters; trading hours

**Context.** The owner wants AI that feels exclusive, premium and efficient: available in each
section, beside the manual way of doing the same job, rather than one generic chat window. For
rosters, MeroAI should offer ways of working (copy last week, lowest wages, most productive) and
never ask when a business's day starts or ends, so trading hours are recorded at onboarding and
kept up to date by the business's admin.

**Decision.**
1. *Trading hours.* New table `trading_hours` (migration `0084`): per weekday, open and close
   times (none = closed; a close before the open runs past midnight) and how many staff should be
   on. The platform owner fills them in the onboarding form, in the same transaction that creates
   the business; the admin edits them in Settings → Workspace (`settings.manage`). Everyone in the
   business can read them. Not tied to a feature. The helpdesk's `business_hours` (ADR-069) stays
   separate: it holds named calendars for response targets and belongs to the helpdesk feature.
2. *Ask MeroAI on the roster page.* Beside "Create a roster" sits "Ask MeroAI", and on an open
   roster a "Fill this roster with MeroAI" panel. Needs `ai.use` and `rosters.manage`. Four ways
   of working, planned in code by `planRoster` (roster-planner.ts):
   - *Copy last week:* last week's shifts, offered first to the people who had them; anyone now
     away or busy is replaced by whoever is free.
   - *Lowest wage cost:* the cheapest person for each shift, priced exactly as the roster page
     prices it (`costOfShift`: hourly rate × the day's loading, award loadings included). Only for
     people who may see pay; people without a rate are rostered last.
   - *Most productive:* people with the best record over the last four weeks first: worked hours
     against rostered hours, and tasks finished on time (`productivityScore`). Newcomers sit in the
     middle. Needs Productivity reports.
   - *Even hours:* the solver's fair spread.
   Shifts come from the trading hours (a day longer than eight hours becomes back-to-back
   shifts, each with the day's staff count), else from last week; with neither, MeroAI says to
   set trading hours. Every strategy keeps the solver's rules and caps each person at 38 ordinary
   hours a week. A strategy that cannot run says why and is not swapped for another.
3. *Efficient by design.* Choosing a strategy calls no model: the roster is instant, free, the
   same every time and unaffected by model outages. Only words the manager adds ("Sam can't work
   Friday") go to the fast model, which lists who cannot work when; names are matched to the team
   in code and anything unmatched is reported. Previews show the estimated wages where the viewer
   may see pay. Approving goes through `approveRosterPreview` as before.
4. *The chat tool uses the same planner* (with an optional strategy), so both ways give the same
   roster. The header chat is now called MeroAI and stays until invoices, documents and replies
   have their own section-level MeroAI, one module at a time.

**Consequences.**
- A business onboarded before this has no trading hours until its admin sets them; until then
  MeroAI repeats last week, or asks for the hours.
- Staff arriving before opening or leaving after closing, split shifts and per-hour staffing
  levels are not modelled yet.
- "Most productive" is only as good as the timesheets and tasks the business records.

## ADR-077 — Ask MeroAI on the invoices page: draft from a sentence, chase what is overdue

**Context.** After rosters (ADR-076), the owner asked for MeroAI on the invoices page, beside the
manual "New invoice". The two jobs worth automating there are writing an invoice and chasing
money that is owed.

**Decision.**
1. *Where.* A collapsible "Ask MeroAI" panel under the invoices page header, open by default
   while anything is overdue. Needs `ai.use` and `invoices.manage`.
2. *Draft an invoice from a sentence.* The fast model only reads the sentence into customer,
   lines, due date and notes (structured output, Zod-checked). Everything after is the chat's
   `create_draft_invoice` tool: the customer matched to one contact through the scoped contacts
   queries (several matches are named back, never guessed between), exact totals and tax, and the
   invoice form's own schema. The preview is approved with `approveInvoiceDraft`, which saves a
   draft; sending stays a separate step. A sentence with nothing to charge is refused rather than
   priced by the model.
3. *Chase overdue.* `listOverdueInvoices` (invoices module; sent, past due, money owed, the list's
   own Overdue rule) feeds `writeReminder` (invoice-reminders.ts), which writes each reminder in
   code from the invoice's figures: friendly under 14 days, firm from 14, a final notice from 45.
   No model is used, so no amount, date or number can be wrong and no customer data leaves the
   system. Each reminder can be edited, copied, opened in the person's email app, or followed by
   "Resend invoice" (`sendInvoice`, on the person's click).
4. *Audit.* `ai_assist` rows with `surface: 'invoices'` and `action: 'draft' | 'chase'`; counts and
   ids only, never names or amounts.

**Consequences.**
- Reminders are sent from the person's own email app; Meroidea itself only re-sends the invoice.
- Chasing covers the 50 most overdue invoices at a time.

## ADR-078 — MeroAI's look: a living orb in the brand palette

**Status.** Accepted (2026-11-24).

**Context.** MeroAI showed up as a generic sparkle icon, the same mark every product uses for
AI. The owner asked for a premium, creative look that is clearly Meroidea's own, with motion that
says MeroAI is working.

**Decision.**
- MeroAI has one mark, the orb (`src/components/motion/mero-orb.tsx`): a sphere of particles
  over a deep indigo core, with three ribbons that flow around it. It is drawn on a plain 2D
  canvas with no library (the stack does not change). The maths is in `mero-orb-math.ts` and is
  unit tested.
- The orb's colours come from the theme tokens at run time: `--primary` (which a business can
  override) for the core and halo, and `--chart-2`…`--chart-5` for the shell and ribbons. So it
  matches each business's brand, and it never hardcodes a hex value in a component.
- It has two states. When idle, it turns slowly and breathes. When thinking (a request is
  running), it eases up to a faster spin and the ribbons surge. The same orb is the drawer's
  trigger, header, empty state and progress indicator, and it heads Ask MeroAI on the Roster
  and Invoices pages.
- There are four supporting classes in `globals.css`:
  - `.meroai-text`: the wordmark gradient.
  - `.meroai-button`: MeroAI's own actions, with a slowly moving gradient.
  - `.meroai-surface`: a faint aurora behind MeroAI's panels.
  - `.meroai-edge`: a gradient border.
  Use them only for MeroAI, so the look keeps meaning "this is MeroAI".
- **Cost and access.**
  - The orb is decorative (`aria-hidden`); the words around it carry the meaning.
  - It stops drawing when it is off screen (IntersectionObserver) or in a background tab.
  - The device pixel ratio is capped at 2, and particle counts are capped by size (70–1,100).
  - With `prefers-reduced-motion`, the orb draws one still frame, and the gradients stop moving.

**Consequences.**
- New MeroAI surfaces use `MeroOrb` and these classes, not a sparkle icon.
- Dark mode is not in the MVP. The orb sits on its own dark core, so it already reads on either
  background.

## ADR-079 — The roster agent: a docked MeroAI panel that builds, applies, checks and takes follow-ups

**Status.** Accepted (2026-11-24).

**Context.** The owner asked for an AI roster agent of the kind workforce products now offer: a
panel beside the roster that asks how to start, drafts a plan, applies it once approved, checks the
result, explains what still needs the manager, and then takes requests in words ("delete all
shifts"), with an Instant build that fills open shifts in one click. ADR-076's strategies and solver already plan a
roster in code; what was missing was the flow, learning from more than last week, contracted hours,
replacing what is there, the check, and a conversation about an existing roster.

**Decision.**
1. *Where.* On an open roster, "Roster agent" in the toolbar opens a docked panel beside the grid
   (over it on a narrow screen). On a week with no roster, the agent sits beside "Create a roster";
   approving creates the week first, so it always starts on the day being looked at. It replaces
   ADR-076's "Fill this roster with MeroAI" card and the empty-week Ask MeroAI card. Needs `ai.use`
   and `rosters.manage`. No new table, permission or migration.
2. *The start form.* "MeroAI figures it out" learns the last four weeks: a shift (weekday, times,
   team) is in the pattern with the median number of people across the weeks that were rostered,
   offered first to whoever most often had it (`requirementsFromRecentWeeks`). "Use something
   saved" copies a roster the manager picks, day for day (`requirementsCopyingPeriod`). Options:
   *Give contracted hours first* (full- and part-time staff are offered shifts before anyone else
   until they reach their contract's weekly hours; needs `employees.manage`, as pay rates do);
   *Use my staff numbers* (shifts cover the trading hours with each day's staff count, instead of
   the pattern); *Delete existing shifts first*; *Who goes on first* (ADR-076's even hours, lowest
   wage cost, most reliable). Notes and an attached file (an availability sheet) go to the fast
   model only, which returns who cannot work when, who alone to roster, and a priority ("minimum
   wages" means lowest cost); names are matched in code and what was understood is listed back.
3. *Plan, approve, apply, check.* The plan card shows shifts and hours by team, cover against the
   staff numbers, estimated wages, gaps, what was taken from the notes and things to check, and
   every shift on request. Approving runs `approveRosterPreview` as before; with *Delete existing
   shifts first* it first removes the replaced shifts through the new `removeShifts` (one roster at
   a time, all or nothing, removals staff were shown kept for publishing). The agent then runs
   `checkRoster`: vacant shifts, stretches short of the staff numbers (quarter hours, vacant shifts
   cover nobody), shifts on leave, anyone over 38 hours a week, anyone short of contracted hours.
   The solver now says why a shift is vacant: nobody in its team, everyone free at the hours cap,
   or nobody free.
4. *Follow-ups in words.* `chatAboutRoster` gives the reasoning model one read tool
   (`roster_overview`) and four proposal tools: remove shifts (all, vacant, a person's, a day's, a
   team's), fill vacant shifts, give one shift to someone else or leave it vacant, and rebuild.
   As in ADR-074, no tool writes: each returns a card, and the change runs from the manager's click
   through the roster service (`removeShifts`, `reassignShift` → `saveShift`, `applyVacantFill`,
   `approveRosterPreview`), which checks every rule again. Thumbs up or down are audited as counts.
5. *Instant build.* In the roster's Actions menu, for anyone with `rosters.manage`, with no model:
   on a roster with vacant shifts it fills them; on an empty roster it builds the usual week (the
   pattern, else the trading hours) with contracted hours first; it applies directly, as unpublished
   changes, because the manager asked for exactly that and staff see nothing until publishing. The
   same menu gains "Remove visible shifts" (the shifts on screen, after the team filter).
6. *Demand on the grid.* With trading hours set, each day header shows rostered hours against the
   hours the staff numbers need ("21h / 17h").
7. *Conversation.* Kept in the browser tab's session storage per business and period, never on the
   server, so it survives a refresh and the roster appearing after approval; the panel opens by
   itself when there is one.
8. *Audit.* `ai_assist` rows with `surface: 'roster_agent'` and `action: 'build' | 'chat' |
   'feedback'`; `ai_approve` for applied fills; `removeShifts` writes one `delete` row listing the
   shift ids and why. Never notes, replies or names.

**Consequences.**
- Staff availability beyond leave, roster templates and per-hour demand forecasts are still not
  modelled: "figures it out" is only as good as the last four weeks, and cover is measured against
  one staff count per day.
- Instant build fills vacant shifts by fair hours with contracted hours first; a cost or
  reliability order needs the agent's plan.
- A conversation lasts for the browser tab's session; a manager on another device starts afresh.

## ADR-080 — MeroAI's orb: a dotted sphere that writes "meroAI"

**Status.** Accepted (2026-11-25). Replaces the orb's look in ADR-078; the rest of ADR-078 stands.

**Context.** The owner asked for MeroAI's mark to be a sphere of dots, black on a transparent
ground so it sits on the page's own background, and for those dots to move and transform into the
word "meroAI", so the mark itself says the name; and for MeroAI's buttons and panels to match.

**Decision.**
- The orb is black dots spread evenly over a sphere (the same Fibonacci lattice) on a transparent
  canvas. Only the near half shows, as on a solid globe, and the dots shrink and fade towards the
  rim. The black is a token, `--meroai-ink` (with `--meroai-paper` for text on it), and is
  monochrome on purpose: it reads the same on every business's brand colour.
- From 64 pixels up, the orb loops: about 3 seconds of turning sphere, then the dots leave the
  sphere and swirl into "meroAI", writing it from left to right; the word holds with a soft
  twinkle, then comes apart into the turning sphere again (about 9 seconds a loop). The letters
  come from the page's own font, drawn on a scratch canvas and sampled (`sampleMask`); each dot
  is matched to a letter by where it sits when the loop starts, so the sphere unspools sideways
  into the word. Smaller orbs (buttons, headers) stay a sphere, where letters would be a smudge.
- While MeroAI works, the sphere spins faster and a band of light sweeps across it, and the word
  waits until the work is done.
- The maths (sampling, timing, stagger, easing) is in `mero-orb-math.ts` and unit tested. Still
  no library; the orb still pauses off screen and in background tabs, and with reduced motion it
  is one still frame of the sphere.

- The `.meroai-*` classes follow the orb: `.meroai-button` is ink with a fine dot grain and a
  passing glint (the ink is an image layer, because the Button's `bg-primary` utility would win
  over a colour); `.meroai-text` is ink with a glint through the letters; `.meroai-surface` is a
  faint field of dots fading down the card; `.meroai-edge` is a line from ink to the border.

**Consequences.**
- MeroAI no longer follows a business's primary colour anywhere: its look is the same everywhere.
- Black dots on a very dark background would not show; dark mode is still out of scope.

## ADR-081 — The MeroAI drawer can remove a roster's shifts or delete the roster

**Status.** Accepted (2026-11-25).

**Context.** In the header's MeroAI drawer, "delete all the shifts on roster" and "delete roster"
were answered with "I cannot": only the roster agent's chat (ADR-079) had those tools.

**Decision.**
- The drawer gets two tools for anyone with `rosters.manage`: `remove_roster_shifts` (all of a
  roster's shifts by default, or the vacant ones, one person's, one day's or one team's) and
  `delete_roster`. On the Roster page the drawer tells MeroAI which week is open (the page's
  `date`, else today), so "the roster" means the one on screen; elsewhere a day can be named.
- As ever (ADR-074), neither tool writes. Each returns a card listing what would go; confirming
  runs `removeShifts` or `deleteRoster` in the roster service, which checks permission, the
  business and the lock again and audits the change.
- The roster agent's chat gains the same `delete_roster` proposal. The selection logic lives in
  one place, `roster-proposals.ts`, for both.

**Consequences.**
- A roster authorised for pay is refused at the proposal and again by the service.

## ADR-082 — Authorise timesheets with MeroAI; break rules apply to shifts longer than their length

**Status.** Accepted (2026-11-25).

**Context.** Once a roster is published, staff work to it and clock in and out, but often forget
to. Before payroll, a manager goes through every shift: the times actually worked, the breaks,
more or less than rostered. The owner asked for MeroAI to do this with one click, by rules: no
break up to 5 hours; more than 5 hours, 30 minutes unpaid and 10 paid; more than 8 hours, an hour
unpaid and 20 minutes paid. It uses the clock-in and clock-out where they exist, else the rostered
times, then asks the manager to review and change anything before the final authorisation, and the
authorised timesheet is exported as Excel in the layout the owner already uses.

**Decision.**
1. *Break rules mean "longer than".* A rule in Pay loadings and breaks now applies to shifts longer
   than its length, not at least that long: "more than 5 hours" is how the awards and the owner
   word it, and a 5-hour shift is common. Rules still add up, so the owner's tiers are four rules:
   longer than 5h, 30 min unpaid and 10 min paid; longer than 8h, another 30 unpaid and 10 paid.
   Rostered shifts and MeroAI use the same rules. Shifts already saved keep their breaks; a shift of
   exactly a rule's length gets that break no more when its breaks are next filled in by the rules.
   (A shift of exactly 8 hours therefore gets the 5-to-8-hour breaks.)
2. *Where.* "Authorise with MeroAI" on the timesheets pay period (`/timesheets?view=period`),
   while the period is not locked. Preparing needs `ai.use` and `timesheets.manage`; it calls no
   model, so it is instant and the same every time (`timesheet-planner.ts`, unit tested).
3. *What MeroAI prepares.* For each published shift that has finished and each stretch of recorded
   time: the person's clock-in and clock-out when both exist (time a manager typed counts as
   recorded); if they clocked in but never out, their start and the rostered finish; with nothing
   recorded, the rostered times. Breaks come from the rules for that length; a different break the
   person recorded is replaced and noted. Each row says where its times came from and what is
   worth a look (late or early by 5 minutes or more, no clock, longer than 12 hours, not rostered).
   Approved time is left as it is; rejected time and a manager's own time are left for a person.
4. *Review, then the final authorisation.* The manager can change any start, finish or unpaid
   break (a changed time recalculates the breaks unless they typed the break), or leave a row out.
   "Authorise" approves each chosen row with `saveDayEntry`, the same path as approving it by hand:
   permission, the pay period lock, overlaps and who may approve whose time are checked again, and
   a refused row is reported with its reason while the rest go through. An `ai_approve` row records
   how many were approved and how many the manager changed.
5. *Export.* The existing workbook (ADR-044 addendum) is offered straight after. Its Details sheet
   now shows the unpaid break as a time of day ("01:00 PM-01:30 PM") like the owner's file, placed
   on the hour before the middle of the shift, which reproduces every break in the owner's sample.

**Consequences.**
- Paid breaks are shown in the review but not stored: a timesheet entry keeps one unpaid break,
  and paid breaks do not change what is paid.
- The export is still `.xlsx` and its pay columns are named after the award's rates (ADR-044).
- A business that wants different tiers changes its break rules; nothing about them is in code.

## ADR-083 — Timesheets show everyone's clock-ins, and the authorised hours once a period is paid

**Status.** Accepted (2026-11-25).

**Context.** After a roster for 9 to 15 November was published and authorised for pay, the pay run
showed everyone's hours but Timesheets showed nothing. Payroll had paid the rostered hours (its
default), and that path wrote no timesheet entries; Timesheets only ever showed clocked or typed
time. The owner described how it should work: People → Timesheets shows staff clock-ins and
clock-outs (managers everyone's, staff their own); before the roster is authorised, a shift shows
its clock times or "No clock-in"; once it is authorised, staff see their authorised hours, and
managers see everyone's complete authorised timesheet and export it from there.

**Decision.**
1. *Paid from the roster means recorded in Timesheets.* When `authoriseRoster` pays rostered hours,
   each paid shift becomes an approved time entry (`source = 'roster'`, linked to its shift, the
   rostered times and break), in the same transaction, through `recordPaidRosterTime`
   (`src/modules/timesheets/hooks.ts`). Time already recorded against or over a shift is left
   alone. Nothing is recorded while Timesheets is switched off for the business, and the step runs
   in a savepoint so it can never stop a pay run. Paying from approved timesheets adds nothing.
2. *Weeks already paid.* Migration `0085` widens `time_entries.source` to allow `roster` and does
   the same for every roster already authorised for pay, except those whose authorisation
   recorded `hoursFrom: 'timesheets'`, approved as by whoever authorised the roster, when they did.
3. *One Timesheet view.* The default Timesheets view is now the pay period's timesheet: the
   roster's period, else the calendar week, with previous and next. Someone with
   `timesheets.manage` sees a section per person for everyone; anyone else sees only their own
   (the database's row rules enforce the same for shifts and time). Each row is a published shift
   or a stretch of recorded time, with its status: waiting, approved, still clocked in, rejected,
   "No clock-in" for a finished shift with nothing recorded, upcoming; once the period is
   authorised, "Authorised" with the authorised times (or "Not paid" where a period paid from
   approved time had nothing for a shift). Managers export the whole period to Excel from there.
   It replaces the "My time" and "Team" lists; approving still happens on the row, on "Approve by
   day" and on "Pay period".

**Consequences.**
- Approving a corrected time replaces the clocked time on the entry, so after approval the view
  shows the approved times; the original clock times are kept only in the audit log.
- Between a deploy and its migration (ADR-075) a roster paid from the roster records no entries
  (the check refuses the new source value, and the savepoint skips it); the migration's backfill
  then records them.

## ADR-084 — MeroAI authorises timesheets from the roster and runs payroll, with the manager in between

**Status.** Accepted (2026-11-25).

**Context.** The owner wants MeroAI to take the work out of pay without taking the manager out of
it: MeroAI authorises the roster's timesheets from clock-ins (or the roster); the manager checks
them in Timesheets, unauthorises and corrects any shift, and authorises it again; then, satisfied,
asks MeroAI to run payroll from the authorised timesheets, which pays, releases the payslips and
emails them to staff for that pay period.

**Decision.**
1. *Step 1, on the roster.* "Authorise timesheets with MeroAI" on a published roster that has
   started and is not paid (`ai.use` and `timesheets.manage`). It runs ADR-082's planner for the
   roster's period and authorises every row that is ready, through `saveDayEntry`, in one click.
   Nothing is locked and no payslip is made; the result links to Timesheets.
2. *The manager's review.* Timesheets now says what the owner says: approving a timesheet is
   **authorising** it, reopening it is **unauthorising** it, and a period payroll has run for is
   **Paid**. Database values do not change (`approved` stays `approved`).
3. *Step 2, on the pay period view.* "Run payroll with MeroAI" (`ai.use`, `payroll.manage`,
   `timesheets.manage`) shows what it will pay (people, authorised hours, estimated wages, shifts
   with no time) and anything in the way (time still waiting, someone clocked in, shifts not worked
   yet, nothing authorised); it cannot run while anything is in the way. On the manager's
   confirmation, with the payment date (period end + 3 days) and super rate (the last pay run's,
   else 12%) they can change: `authoriseRoster` with `hoursFrom: 'timesheets'`, then
   `releasePayslips`, then `emailReleasedPayslips`. Each is the Payroll screen's own service.
4. *A safety stop.* If any payslip's tax could not be worked out (no tax file number
   declaration, or no access to it), MeroAI stops after drafting and before releasing, and sends
   the manager to the Payroll screen to enter it: no one is released a payslip with tax left at $0.
5. *The email.* `payslipEmail` (`src/modules/payroll/notify.ts`) tells each person their payslip
   for the period is ready and links to it in Meroidea; the amounts stay behind the sign-in. It is
   sent after the release is saved, so a mail failure never undoes it; without email set up,
   staff find it under My payslips.

**Consequences.**
- The Payroll screen still works on its own, for paying rostered hours or entering tax by hand.
- Payroll runs per roster: a pay period with no published roster cannot be paid this way.

## ADR-085 — MeroAI's mark is the word "meroAI" in moving dots

**Status.** Accepted (2026-11-25). Replaces the sphere in ADR-080; the `.meroai-*` classes and the
ink token from ADR-080 stand.

**Context.** The owner asked that MeroAI's mark stop being a sphere most of the time. Instead, the
logo should be the word "meroAI", its dots constantly transforming to form it.

**Decision.**
- `MeroOrb` draws the word "meroAI" in black dots on a transparent canvas, at every size. The
  letters still come from the page's own font, drawn on a scratch canvas and sampled
  (`sampleMask`). A small mark is drawn larger on the scratch canvas and in a heavier weight, with
  dots packed tighter (`wordDotCount`), so its thin letters stay whole.
- The word is never still. Each dot fizzes about its place, a glint runs along the letters, and
  each loop (about 5.6 seconds) holds the word, then reworks it in one of four ways, in turn:
  - **scatter:** the dots burst into a cloud and swirl back;
  - **wave:** a swell lifts the letters from left to right;
  - **shuffle:** every dot flies to another dot's place, so the letters dissolve and knit again;
  - **vortex:** the word winds into a spiral at the centre and unwinds.

  Every change runs left to right and ends on the word. On arrival, the word gathers out of a
  cloud.
- While MeroAI works, the dots fizz more, the glint runs faster and the changes come sooner. The
  changes themselves keep their pace, so they still read.
- The `morph` prop is gone: there is no sphere to fall back to. The sphere maths (Fibonacci
  lattice, rotation) is removed. The timing and effect helpers are in `mero-orb-math.ts` and
  unit tested. Still no library. The mark still pauses off screen and in background tabs; with
  reduced motion it is the word, still.

- Below 64 pixels tall the mark is as wide as the word (`markWidth`, 2.6 times its height), so
  the letters get the whole height instead of a sliver of a square. The scatter cloud fills the
  mark's own shape, a wide oval, so no moment looks like the old sphere. The header button holds
  a 32-pixel mark (about 83 wide); the drawer's title is the mark itself, 40 tall, with the name
  for screen readers.

**Consequences.**
- Small marks take more width in their rows; every place they sit is a flex row that allows it.
- From 64 pixels up the mark stays square, with room for the word across it.

## ADR-086 — MeroAI's mark: a sphere of dots that resolves into the typed word

**Status.** Accepted (2026-11-25). Replaces the look in ADR-085. ADR-085's wide small marks
(`markWidth`) and its sizes stand.

**Context.** The owner asked for the mark to be a sphere of dots that transforms creatively into
the word "meroAI". The finished word should be plain typed text, not dots. The transformation
should come round constantly and often. The header mark should look clickable. And the whole thing
should feel minimal and deliberate, not like generated filler.

**Decision.**
- One loop of about seven seconds (`LOGO_TIMELINE`, `logoPhase`):
  1. a turning sphere of black dots (the Fibonacci lattice, near half shown);
  2. the dots swirl out into the letters, landing from left to right (each dot matched to a
     letter by where it sits as the loop starts);
  3. a thin scan line passes over the dotted letters and leaves the word typed, solid and crisp;
  4. the typed word holds for about two seconds;
  5. the scan line breaks it back into dots;
  6. the dots return to the sphere.
- The dots are sampled from the same word drawn in the page's font, and the typed word is drawn
  in that font at the mark's scale. The dots therefore sit exactly inside the letters they
  resolve into.
- Monochrome ink, one thin line, cubic easing, no colour or glow beyond the existing thinking
  band: minimal on purpose.
- While MeroAI works, the mark rests as the sphere, spinning faster with a band of light; a word
  already out finishes its loop first. With reduced motion it is the typed word, still.
- The header trigger is a `.meroai-chip`, a quiet raised pill in the ink tokens: a fine border, a
  soft top highlight and a small shadow. It lifts a pixel on hover and settles when pressed, so
  the mark reads as a button. Other marks sit in cards and stay plain. (Superseded by ADR-107:
  the trigger is now a floating launcher at the bottom right.)

**Consequences.**
- The word is readable for most of each loop, and the dots come round every seven seconds.
- The scan, shuffle and vortex effects of ADR-085 are removed; the sphere maths is back.

## ADR-087 — Email looks like a desktop mail client: folders, a dated list and a reading pane

**Status.** Accepted (2026-11-27). Changes the Email area's layout from ADR-073; the Social inbox
is unchanged.

**Context.** The owner asked, on 27 November 2026, for the Email area to look like a desktop mail
client (a screenshot of Outlook on the web): folders on the left, a list grouped by day, and the
open email with its sender, recipient and date. Customers' emails read better as letters than as
chat bubbles.

**Decision.**
1. *Three panes* on a wide screen (`EmailWorkspace`):
   - folders: the inbox address, Customers, To review and Filtered with unread counts, then the
     views (Open, Assigned to me, Unread, Snoozed, Done, All), then the area's settings;
   - the list: search, then threads grouped Today, Yesterday, Last 7 days, Last 30 days and
     Older, by the business's calendar day (`email-layout.ts`). Each row shows sender, subject,
     first line and time; unread rows are bold with a bar on the left;
   - the reading pane: the subject as its title, then each email as a card with sender and
     address, "To", date and Reply. The three latest are open and older ones are folded to their
     first line. The reply box stays in view while the messages scroll.
   On a phone the folders are a row of chips above the list, and an open email takes the screen.
2. *Details* (customer, assignment, status, ticket) open from a Details button on every screen
   size, giving the reading pane the width a details column would take.
3. *What is not copied.*
   - Received HTML is still never rendered (ADR-070). The body is the email's text, so a sender's
     own layout, colours and buttons are not shown.
   - The red "outside the organisation" banner is not copied: every customer email comes from
     outside, so it would be on every message. The caution banner shows only when the sender
     failed DKIM and DMARC, where it means something.
   - No Reply all, Forward, Move, Junk or Archive: the inbox answers one customer per thread
     (ADR-070), and Done, Snooze and "Not a customer" already do the sorting.
   - No Microsoft names, marks or colours: the layout follows the convention, in Meroidea's
     tokens.

**Consequences.**
- Email and the Social inbox share the queries, actions and reply box (`ThreadView`, now with an
  `email` variant), so notes, saved replies, presence and Retry work the same in both.
- Showing a sender's formatted email would need the HTML stored and shown in a sandboxed frame
  with its own security review. That is a separate decision, not part of this change.

## ADR-088 — The Marketing section is renamed Communication

**Status.** Accepted (2026-11-27). Renames the menu section from ADR-073; its areas, addresses and
permissions are unchanged.

**Context.** The owner asked, on 27 November 2026, for the section to be called Communication:
it holds the business's conversations with customers (the Social inbox, Email and website chat),
which are service and sales as much as marketing.

**Decision.**
- The sidebar section and its group on the Roles page are titled **Communication**, with a
  message icon instead of the megaphone.
- The areas keep their names and addresses: Social inbox (`/social`), Email (`/email`) and
  Marketing campaigns (still coming soon). Campaigns keep "Marketing" in their name because they
  are marketing, and that is what Australian law regulates (Spam Act 2003).
- Code names (`social` permissions, `social_*` tables, the `marketing-areas` tests) are not
  renamed: they are not shown to anyone, and renaming them would only churn migrations and tests.
- Lead sources named "Marketing", "Marketing consent" and WhatsApp's "Marketing" template category
  are different things and keep their names.

## ADR-089 — Email: write a new email to anyone from an inbox address

**Status.** Accepted (2026-11-28). Changes ADR-070's "no new email to someone who has not written
first" and adds a folder to ADR-073's and ADR-087's Email area.

**Context.** The owner asked, on 28 November 2026, that an admin or user be able to send an email
to any address from the Email area, not only answer emails that came in. Every business sends from
the same platform inbox domain, so one business's misuse would hurt how every business's email is
delivered.

**Decision.**
1. *Who and from where.* **New email** on the Email area (`social.reply`, the same people who can
   reply) sends from one of the business's live inbox addresses to one recipient, with a subject
   and a text body (up to 20,000 characters). Each new email opens its own thread, assigned to the
   writer, so the person's reply comes back to it exactly as a customer's would (ADR-070: the
   thread's own reply address, then In-Reply-To and References).
2. *Sent like a reply.* `startEmailConversation` stores the thread and the message as "sending" in
   one transaction under RLS, runs the same checks as a reply, and goes through the same delivery,
   failure and Retry path. The first email keeps its subject as written; anything after a message
   in the thread is "Re: …". Email has no reply window, so a follow-up can go before any answer.
3. *Limits.* A person can start at most 100 new emails a day, and an inbox 300. Replies are not
   limited. The counters store only a keyed hash (`enforceRateLimit`). An address at the inbox
   domain is refused, since it would only loop back into Meroidea.
4. *Contacts.* The thread is not linked to a contact when sent: under RLS the writer may see only
   some of the contacts with that address, so "exactly one match" (ADR-068) cannot be told. The
   person's answer links it from the webhook, verified, as for any received email.
5. *A Sent folder.* A thread with nothing received sits in **Sent**. Without it, ADR-073's rule
   ("no customer-written message" means machine mail) would have put every email the business
   started in Filtered. The first answer moves the thread to Customers, To review or Filtered by
   the usual rules, so every thread is still in exactly one folder.
6. *The audit row* names the thread, never the address or the words.

**Consequences.**
- This is for one-to-one business email. The compose sheet says that marketing to many people
  belongs in campaigns, with consent (Spam Act 2003), which are still to be built.
- Not built: several recipients, Cc or Bcc, attachments on a new email (replies can attach one
  file), drafts, and sending from a business's own domain.

## ADR-090 — Compose: a mail client's new email in the Email area, with formatting, Cc, Bcc and files

**Status.** Accepted (2026-11-28). Changes ADR-089's side panel to a Compose page and widens what
a new email can carry.

**Context.** The owner asked, on 28 November 2026, for a **Compose** button in the Email area that
opens the new email inside it, like the compose screen of a desktop mail client (they named
Outlook), with To, Cc and Bcc, a subject, text formatting, links and files, instead of a side
panel.

**Decision.**
1. *Where.* **Compose** heads the folder pane (and the header on a phone) for people with
   `social.reply`. It opens `/email/compose` in the reading pane, with the folders and list beside
   it, as ADR-087 laid out. The page has Send, Attach and Discard at the top, then From (a choice
   when the business has several inbox addresses), To with Cc and Bcc switches, the subject, a
   formatting toolbar and the text, with attached files below. Leaving with an unsent email asks
   first.
2. *Formatting without trusting HTML.* The editor is the browser's own editing surface with a
   toolbar: undo and redo, style (normal, three headings, quote), size (four), bold, italic,
   underline, strikethrough, text colour and highlight (fixed palettes), bulleted and numbered
   lists, alignment, links, a horizontal line and clear formatting. What is typed is read back
   into an **email document** (`email-doc.ts`, `email-editor-dom.ts`): paragraphs, headings,
   quotes, one-level lists and lines, with only those formats. The server checks the document with
   Zod and builds the HTML and the text part itself, escaping everything, so no markup, script,
   picture or form typed or pasted can reach an email. Pasting keeps the words only. Links must be
   `https://`, `http://` or `mailto:`. Sent emails show in the thread as React elements from the
   same document, never as HTML.
3. *Recipients.* Up to 50 people across To, Cc and Bcc, each address once. The first To address
   is the thread's person: their answer joins the thread. Anyone else who answers starts a thread
   of their own, because a message joins a thread only from that thread's person (ADR-070). Bcc is
   shown to colleagues in the thread, as a sender's mail program shows it.
4. *Files.* Up to 10 images, PDFs or Office files, 10 MB each and 25 MB together, the types email
   replies take. Each uploads as soon as it is chosen, by a ticket for a path the server picks
   under the writer's own `{tenant}/social/compose/{user}/` folder, and is checked and scanned
   as soon as it arrives (ADR-109). On Send every file is read back, its leading bytes matched to
   its type, and its size checked again; a file from anyone else's folder is refused. Resend fetches each by a ten-minute link.
5. *Limits.* The daily limits now count recipients: 200 a day per person and 500 per inbox,
   so Bcc cannot get round them (`consumeRateLimit` gained a weight). Replies are not limited.
6. *A refused send* is returned with its thread rather than thrown, so Compose opens the thread,
   where Retry sends the same email (recipients, formatting and files), instead of leaving the
   writer to send a second copy.
7. *Security fix found on the way.* The table-wide insert grant on `social_messages` let a
   signed-in person set `email_meta` (with `verified`) and `email_message_id` through the REST
   API, so someone in a business could plant a "verified" customer email in its own inbox. A
   restrictive policy now refuses both from sessions; only the verified webhook writes them.

**Consequences.**
- No new dependency: the editor uses the browser's editing commands, which are old but supported
  everywhere. A richer editor library would be a separate decision with the owner's approval.
- Erasing a person removes the addresses from the composed emails in their threads; the business's
  own words stay, as for replies.
- Files attached and then abandoned (a closed tab) stay in the Compose folder until a sweep is
  added.
- Not built: drafts, signatures, pictures inside the text, tables, fonts, nested lists, address
  suggestions from contacts, scheduled sending, Reply all and Forward, and formatting in the reply
  box (replies stay plain text).

## ADR-091 — Email like a mail client: drafts, signatures, fonts, tables, pictures, suggestions, Reply all, Forward and formatted replies

**Status.** Accepted (2026-11-28). Completes ADR-090's "not built" list.

**Context.** The owner asked, on 28 November 2026, for the rest of a desktop mail client's
writing tools: drafts, signatures, pictures inside the text, tables, fonts, address suggestions
from contacts, Reply all and Forward, and formatting in the reply box.

**Decision.**
1. *Fonts, tables and pictures* join the email document (ADR-090), which stays the only thing
   the HTML is built from.
   - Fonts are the email-safe families (Arial, Verdana, Tahoma, Trebuchet MS, Georgia, Times New
     Roman, Courier New), with fallbacks, since mail programs drop web fonts.
   - Tables: up to 50 rows of 10 cells, an optional header row, rows and columns added or deleted
     from the caret's cell.
   - A picture block holds only a path in the writer's own Compose folder (`COMPOSE_PATH`). The
     editor shows it through `/api/social/compose-file/<file>`: only the name comes from the
     address, and the folder is always the signed-in person's.
   - On send each picture is read back, must be an image of the sender's own, and goes as an
     embedded attachment with a Content-ID (`cid:`). Nothing loads from the web, so pictures show
     without prompts and cannot track opens. At most 20 pictures; files and pictures together at
     most 25 MB.
2. *Drafts* (`email_drafts`): Compose saves a moment after each change.
   - Private to the writer, by RLS (`email_drafts_own`) and in every query.
   - A Drafts folder lists them; one reopens in Compose.
   - Sending deletes the draft in the same transaction; its files become the email's.
   - Discarding deletes it with its files, except a picture the signature still uses.
   - Autosaves are not audited: a draft is the writer's working copy, not a business record.
3. *Signatures* (`email_signatures`): one per person per business, private like a draft, written
   with the same editor (pictures included, such as a logo).
   - Added below two empty lines to new emails and, as chosen, to replies and forwards.
   - Saving is audited without the words.
4. *Address suggestions*: contacts whose name or email starts with what is typed in To, Cc or
   Bcc. Only within `contacts.view` and its record scope (`scopeFilter`), at most eight.
5. *Formatted replies*: the email thread's Reply tab is the same editor (`EmailReplyBox`), with
   Cc, Bcc, files, pictures, the signature, saved replies and help article links.
   `replyWithEmail` checks files and pictures as Compose does. Cc and Bcc count against the daily
   recipient limits, so replies cannot get round them; the thread's person does not count.
6. *Reply all* copies in everyone an email went to, less the thread's person and the business's
   own inbox addresses. Their answers start their own threads (ADR-070).
7. *Forward* opens Compose with "Fwd:", who the email was from and to, and its text and
   formatting.
   - Only a message the person may read, never a private note.
   - Its files and pictures are copied into the forwarder's own Compose folder, so the forward
     passes the same ownership checks and the original never changes.
   - Files Compose cannot send are named in a notice.

**Consequences.**
- Migration `0088` creates both tables with RLS, grants, the `email_channel` feature switch and
  the `inbox_channel` rule. `deleteBusiness` finds them through their foreign keys.
- Abandoned uploads (a closed tab before a draft saved) still wait for a sweep.
- Not built: several signatures, draft sharing, scheduled sending, read receipts, nested lists,
  and pasting formatted text (pasting keeps the words only, by design).

## ADR-092 — MeroAI in Email: write, reply, rewrite, summarise and answer questions

**Status.** Accepted (2026-11-28).

**Context.** The owner asked, on 28 November 2026, for MeroAI to help in the Email area: write
new emails, reply, summarise, and answer questions about any email, and whatever else is useful
there. Email is written by outsiders, so anything it says may try to steer a model (a prompt
injection), and threads carry personal details.

**Decision.**
1. *Where.* Only with `ai.use` and `social.view` (and `social.reply` to write), the
   `ai_assistant` feature and a Gemini key (`meroAIEmailAvailable`, `loadInboxArea().meroAI`).
   - Compose: "Write with MeroAI" (what to say and a tone gives a subject and a body) and
     "Rewrite…" (improve, shorter, friendlier, more formal, fix spelling and grammar, translate).
   - The reply box: "Reply with MeroAI" (answer, say yes, decline politely, ask for details, thank
     them, plus optional instructions) and the same rewrites.
   - An email thread: "Ask MeroAI about this email", with a summary (what it is about, what the
     customer asks, key points, dates, a sentiment, the next step, follow-ups) and questions
     answered only from the thread, with up to four earlier questions for follow-ups.
   - The folders: "Ask MeroAI" (`/email/meroai`), questions about the 40 most recent threads the
     person can see ("which emails need a reply?"), with links to the threads it names.
2. *MeroAI writes, people act.* Writing goes into the editor with Undo, never out. The model
   answers with paragraphs and lists of plain text only; `blocksToEmailDoc` builds the email
   document and checks it with `emailDocDraftSchema`, so a model answer cannot carry a link, a
   picture, a style or markup. A summary becomes a private note (`noteAction`), a follow-up a
   task (`createTaskAction`), and a next step a drafted reply, each only on the person's click and
   with those actions' own permissions.
3. *What the model sees.*
   - Email text goes only inside `dataBlock` fences with `DATA_RULE`: at worst an injected email
     produces a draft or summary the person reads.
   - Private notes are never sent. Email addresses are blanked (`withoutAddresses`) in names,
     subjects and text; inbox and contact addresses are never sent at all.
   - A thread sends at most its last 20 emails (12 for a reply), each up to 4,000 characters,
     dropping the oldest until it fits 14,000; the inbox sends each thread's last customer words
     up to 400 characters.
   - Threads reach the model as T1..Tn. Links are built in code from those refs; a ref the model
     invents is dropped, never linked.
   - The thread and the inbox are read through `getConversation` and `listEmailThreadsForAssistant`
     under RLS, so MeroAI sees only what the person can.
4. *Models.* The fast model writes, replies and rewrites; the reasoning model (low thinking)
   summarises and answers.
5. *Signature.* The editor's words are split at the person's signature (`splitAtSignature`):
   MeroAI writes above it and keeps it, and anything after it (a forwarded email), unchanged. When
   a signature follows, the model writes a closing line without a name.
6. *Limits and audit.* Every request counts against MeroAI's limits (`enforceLimits`) and writes
   an `ai_assist` row with `surface: 'email'`, the action and counts or ids only.

**Consequences.**
- On Google's unpaid Gemini tier, Google may use prompts to improve its products (ADR-074). Email
  text is sent to Google when someone uses these tools; a business that cannot accept that should
  use a paid key or leave `ai_assistant` off.
- Rewriting keeps words only: pictures and tables in the rewritten part are not kept (Undo brings
  them back), and formatting becomes plain paragraphs and lists.
- The inbox answers cover the 40 most recent threads, not a search of everything; older questions
  need the email list's search.
- Not built: answers grounded in the business's own knowledge base or price list, scheduled
  digests, and automatic triage or replies without a person.

## ADR-093 — Email Bin and Important

**Status.** Accepted (2026-11-28).

**Context.** The owner asked, on 28 November 2026, to delete any email from the list into a Bin
that empties itself after 30 days, and to mark any email important.

**Decision.**
1. *What is deleted.* The email thread, the list's unit, for the whole team (the inbox is
   shared). `social_conversations.deleted_at` marks it; Social media and live chat are not
   affected.
2. *The Bin.* A folder of its own; every other folder, the unread counts and MeroAI leave binned
   threads out.
   - Deleting from a row or the open thread needs `social.reply`; so does Restore. A thread in the
     Bin opens read-only with the date it will be deleted forever.
   - A new email from the customer takes the thread out of the Bin, so nothing they send is hidden.
   - The database sets the Bin time (`social_conversations_bin_guard`): a session cannot backdate
     it, or bin anything but an email thread.
3. *Deleting forever.*
   - "Delete forever" and "Empty Bin" need `social.manage` and ask first; they work only on
     threads already in the Bin.
   - A daily sweep (`/api/cron/email-bin`, 17:10 UTC, Vercel cron with `CRON_SECRET`) deletes
     threads binned more than 30 days ago.
   - Both use `app.email_delete_thread_rows`: messages and the thread go, tickets and tracked help
     links made from it stay unlinked, and its files are removed from storage after the commit,
     except a picture a signature or draft still uses.
   - Every step writes an audit row (`delete` with `bin` or `permanent`, `restore`; the sweep as
     `system`), with ids only.
4. *Important.* `social_conversations.important`, a star on each row and in the thread header,
   for the whole team. An Important folder lists them; they stay in their own folder too.

**Consequences.**
- The Bin works on whole threads; a single message inside a thread cannot be deleted on its own.
- The sweep handles 500 threads a run; a larger backlog clears over the following days.
- Importance is shared by the team, not personal; a personal flag would need its own table.

## ADR-094 — Electronic signatures for library PDFs, modelled on OpenSign and stamped on the server

**Status.** Accepted (2026-11-27). Part of the Documents feature (ADR-030); adds two runtime
dependencies the owner approved on 27 November 2026: `pdf-lib` (MIT) and `pdfjs-dist`
(Apache-2.0).

**Context.** The owner asked for a free e-signature feature like OpenSign (AGPL, Parse/MongoDB)
inside Meroidea. Its model is sound and is what we follow: place fields on a PDF for each signer,
invite them by email, optionally check them with an emailed code, sign in parallel or in order,
let them decline with a reason, expire the request, and finish with a certificate page and a
fingerprint anyone can check. Reading its source showed three things we must not copy:

1. The browser draws the signatures into the PDF and uploads the whole file; the server then
   seals whatever bytes arrive (`signPdf` takes `pdfFile` as base64). A signer, or anyone holding
   the link, can change the document's words before it is sealed.
2. The guest code is 4 digits from `Math.random`, stored in plain text, with no expiry and no
   limit on tries: about 9,000 guesses open any guest's document.
3. Declining without a code trusts a `userId` sent by the browser, so anyone with the document's
   id can decline for any signer.

**Decision.**
1. *Server-side stamping.* The browser sends only what the signer typed and two PNG images
   (signature, initials). The server reads the pinned original from storage, refuses it unless
   its SHA-256 equals the one recorded when the request was sent, draws every value with
   `pdf-lib`, flattens form fields, appends a completion certificate (who, how they were
   checked, when, IP address, device, consent, their signature, and the full history) and stores
   the result with its SHA-256. The date field always comes from the server's clock.
2. *Last signature and finishing are one transaction.* If building the signed file fails, the
   signature is not recorded and the signer simply tries again; uploaded images are removed. A
   request is never left signed by everyone but unfinished, so no retry job is needed.
3. *Signers have no login* (as ADR-026): the link's 256-bit secret is the credential, stored only
   as a hash, in `src/modules/esign/public.ts`, the only esign code allowed `adminDb`. With "check
   signers with an emailed code" on (the default), they also enter a 6-digit code from
   `crypto.randomInt`, stored as an HMAC keyed from the server secret and bound to the signer,
   valid 10 minutes, spent after 5 wrong tries, sent at most 5 times an hour per signer and 30
   per connection. A right code sets an HttpOnly cookie for that signer whose hash must match,
   for 12 hours; a forwarded link alone opens nothing. Declining needs the same.
4. *Staff cannot forge outcomes.* Sessions never read link, code or session hashes, and never
   write completion, signed values, signers' events or the signed fingerprint (column grants,
   insert policies and the `sign_requests_guard` trigger). A link is shown to the sender only when
   it could not be emailed (as ADR-031). `/verify` is therefore trustworthy: it only ever finds
   files the server itself made.
5. *Positions are fractions of the page as displayed* (rotation applied, top-left origin), so
   fields hold at any zoom; `geometry.ts` maps them to PDF space for each rotation, tested against
   pdf.js's own viewport maths.
6. *pdf.js runs in a worker* started from our own origin (`pdf.worker.ts`), with `eval` and XFA
   off. No script loads from anywhere else.
7. *Verification sends no file.* `/verify` hashes the PDF in the browser and sends only the
   fingerprint, rate-limited per connection.
8. *Permission and feature.* `files.request_signatures` (Admin and Manager by default) inside the
   `files` family, so the Documents feature switch covers it with no new `app.permission_feature`
   entry; all four tables carry the `feature_switch` policy.

**Legal basis.** Under the Electronic Transactions Act 1999 (Cth) s 10, an electronic signature
satisfies a signature requirement when the method identifies the person and shows their intention,
is as reliable as appropriate, and the other party consents. The identity check, the explicit
consent box, and the certificate with history and fingerprint are what support that. Some
documents still need wet ink or witnessing under state law (for example some deeds, wills and
statutory declarations); the business remains responsible for choosing a suitable document.

**Not done (deliberately, for now).**
- A PKCS#7 (PAdES) signature inside the PDF, as OpenSign adds. It shows as trusted in Acrobat only
  with a certificate from an Adobe-approved issuer; a self-signed one shows "validity unknown"
  and adds no legal weight over the recorded fingerprint. It would need `@signpdf/*` and
  `node-forge` and a certificate the owner buys.
- Templates, bulk send, automatic reminders (only one daily cron is available), SMS codes,
  attaching the signed file to emails (links only), and fonts beyond Western European for typed
  text values (drawn and typed signatures are images and keep any script).
- Linking a request to a contact or opportunity.

**Consequences.**
- The signed copy's fingerprint changes if anyone re-saves the PDF, so `/verify` explains that
  only the copy downloaded from the email or the app will match.
- Every invited, verified, viewed, signed, declined and voided step is in `sign_request_events`
  and printed on the certificate; staff actions are also in `audit_logs`, and signers' sign and
  decline are there with `actor_type = 'signer_link'`.

## ADR-095 — GST and the Business Activity Statement, worked out from the ledger; MeroAI in the books

**Context.** The owner asked that Meroidea give a correct BAS. ADR-060 listed the GST/BAS report as
the next bookkeeping step after bills and payments. The ledger already stores, on every taxed
line, its tax code (kind: taxable, GST-free, input taxed, export, capital, BAS excluded; applies to
sales, purchases or both) and the GST on it, so every label can be derived rather than typed.

**Decision.**
1. *Every label is computed by one pure module* (`src/modules/books/bas.ts`, unit-tested), from
   the ATO's instructions: G1 is total sales including GST with G2 (exports), G3 (other GST-free)
   and G4 (input taxed) inside it; G10/G11 are capital and other purchases including GST; G14 is
   purchases without GST in the price; anything coded BAS excluded, and journals without tax codes,
   are not on the statement. The worksheet (G5–G9, G12–G20) is shown in full.
2. *1A and 1B use the GST recorded on each line* (the ATO's "accounts method"), plus typed
   adjustments (G7, G18 including GST; G15 private use takes its GST off 1B); G9 and G20 are shown
   beside them. Every label is reported in whole dollars with the cents left off, never rounded
   up, and never negative: GST owed back on sales is reported at 1B, and the reverse.
3. *Classification follows the tax code*, not the account: a sales code is a sale, a purchases code
   a purchase; a code for both (input taxed, BAS excluded) follows the account (income is a sale).
   Signs follow the line's side, so credit notes, supplier credits, refunds and reversals net
   against what they undo.
4. *Cash basis*: money in and out count on their date; invoices and bills count as they are paid,
   in proportion to the part paid (`app.bas_cash_settlements` returns each payment with its
   document's lines less live credit notes; shares are split by largest remainder so they add up to
   the payment exactly). A voided payment's reversal takes its share back off. Bills from before
   the books' start date count when paid, as cash accounting requires.
5. *PAYG withholding*: W1 and W2 are gross wages and tax withheld from payslips paid in the period
   (the payroll entries' payment date), plus wages paid outside Meroidea payroll if typed; W3 and
   W4 are typed. Someone who may not see pay cannot prepare a statement with PAYG withholding (the
   check is an error) and sees W1/W2 as hidden. W3/W4 withheld must also be recorded in the books
   as PAYG withholding payable when withheld; otherwise the settlement leaves that account below
   zero, which shows the gap.
6. *Summary*, checked against BAS form A (NAT 4189-09.2025): 8A = 1A + 1C + 1E + 4 + 5A + 6A + 7 +
   7C; 8B = 1B + 1D + 1F + 5B + 6B + 7D; 9 = 8A − 8B (7 is a deferred company/fund instalment, 7D
   the fuel tax credit, 7C an over claim; form A prints the 1A + 4 + 5A + 7 and 1B + 5B part).
   PAYG instalments by option 1 (T7; varying it needs T8, the estimated tax for the year, T9, the
   varied amount for the quarter, which goes to 5A, and reason code T4) or option 2 (T1 × T2, or a
   varied rate T3 with T4, = T11). Reason codes 21–27 as printed on the form. The withholding
   labels show in the form's order (W1, W2, W4, W3, W5), G1 is always reported including GST, and
   recording a lodgement repeats the form's declaration that the tax invoice requirements were met. WET, LCT, FBT instalments and fuel tax
   credits appear only for businesses registered for them.
7. *Periods and due dates*: quarters are the ATO's calendar quarters; a year is the financial year.
   Self-lodged: monthly the 21st of the next month; quarterly 28 October, 28 February, 28 April, 28
   July; annual GST return 31 October. Through a registered agent: 25 November, 28 February (no
   extension), 26 May, 25 August; December monthly 21 February. A weekend moves to Monday. Public
   holidays are not modelled; the ATO's own notice is the last word and the screen says so.
8. *Recording a lodgement* (`app.bas_lodge`, permission `books.tax`) works the statement out again
   in the same transaction and refuses if label 9 moved since the person looked; keeps every label;
   moves the lock date to the period's end; and, if asked, posts the settlement: GST net and other
   amounts to an "ATO integrated client account", PAYG withheld in a separate entry hidden like
   pay, and the cents dropped from the labels to "BAS rounding" (accounts added on first use for
   businesses set up before this). Statements are lodged in order. A lodged record changes only by
   being voided, which reverses the settlement on the first open day and keeps the lock.
9. *Late entries*: something entered into an already-lodged period (only `books.manage` can post
   inside the lock) is carried to the statement straight after it, which is how the ATO lets small
   errors be corrected. A lodged statement is reproducible: it is worked out from entries made up to
   `lodged_at`, and the page says if that ever differs from the stored labels.
10. *Checks before lodging*: lines with no tax code (left off), codes on the wrong side, GST under a
    tax-free code, GST not matching the code's rate, GST on an account that usually carries none
    (warning) or none where it usually has some (information: often right for GST-free food), the
    GST account moving by more than the taxed lines, negative labels, hidden payroll (blocks), late
    entries, and the $82.50 tax-invoice threshold.
11. *A new permission, `books.tax`*, for the accountant or tax agent, who lacked `books.manage`:
    added to the Accountant template, to Admin, and by migration to any role holding both
    `books.journal` and `books.view_payroll`.
12. *MeroAI* (ADR-074 rules): "Review with MeroAI" sends the computed labels, checks, up to 150
    lines and earlier lodged statements, and returns findings that cite entries by reference,
    mapped back in code; it never recalculates or changes anything. "Read the bill" reads pasted
    text, a photo or a PDF of a supplier's bill into the bill form, choosing accounts and purchase
    tax codes from the business's chart only; code works out the GST and warns when it differs
    from the bill's printed totals. Saving is the person's click through the bill form's own checks.

13. *A printed statement is a record, not a lodgement.* It shows what the ATO's own printouts
    show and what lenders and grant bodies ask for as evidence: legal and trading name, ABN,
    period, GST accounting method ("Cash" or "Non-cash (accruals)"), due date, and once recorded
    the date lodged, receipt ID and Document ID (`ato_document_id`). It says it is not the ATO's
    form and cannot be lodged on paper, warns when no ABN is recorded, and prints the worksheet
    with its notes (accounts method; G labels GST inclusive). Businesses registered for wine or
    luxury car tax see the full forms' 2A (1A + 1C + 1E), 2B (1B + 1D + 1F) and 3 (the GST net
    amount, unsigned); 8A and 8B are the same totals either way.

**Not done.**
- *Electronic lodgement.* Lodging a BAS with the ATO from software needs Standard Business
  Reporting through an ATO-registered digital service provider (machine credentials, the ATO's
  security framework, conformance testing). Until the owner decides on that, the business lodges
  in Online services for business or through its agent and records the lodgement here.
- Separate monthly IAS for PAYG withholding while GST is quarterly; GST instalments (option 3,
  G21–G24); the deferred GST scheme (7A, deferred imports);
  public holidays in due dates; apportionment for G13; GST on imports deferred (7 A/B on the
  annual return); the annual GST return's own layout beyond the BAS labels.

**Consequences.** Correct statements depend on correct tax codes; the checks and MeroAI point at
the likely mistakes but do not replace the business's own judgment or its accountant's review,
which ADR-060 already asks for before businesses rely on the books.

## ADR-096 — Financial and operational reports: cash flows, ageing, general ledger, GST detail, payroll and stock

**Context.** The owner asked for the core financial statements accountants use for year-end tax
returns and the operational reports owners run the business on, all "correct in layout, data and
calculation". The Profit and Loss, Balance Sheet and Trial Balance existed (ADR-060). Statutory
payroll reports (STP Phase 2, Payday Super, payroll tax, workers' compensation, TPAR, FBT, IAS)
need payroll and supplier data Meroidea does not yet hold, and STP and SuperStream need an
ATO-registered sending service; the owner chose to partner with a registered gateway and to
upgrade payroll first. Those follow in their own decisions.

**Decision.**
1. *Statement of Cash Flows* (`statements.ts`, pure), direct method as AASB 107 sets out, with the
   reconciliation to profit. In an entry that touches cash, each non-cash line's (credit − debit)
   is exactly the cash it accounts for and together they equal the cash movement, so every dollar
   is classified without apportioning. Lines: receipts from customers and payments to suppliers
   and employees including GST; GST on assets bought or sold, and GST, PAYG and income tax paid
   to the ATO, in operating activities (AASB Interpretation 1031); property, plant and equipment
   in investing; borrowings and owner money in financing. Cash is every bank, cash and credit card
   account (a card owed is negative cash). Opening balance entries set the opening cash and are
   not movements. The reconciliation is the identity operating cash flow = profit + the change in
   every operating balance + the non-cash part of investing and financing accounts (depreciation,
   assets bought on credit); it and opening + change = closing are tested over randomly generated
   ledgers. Limitation stated on the report: an asset bought on a bill shows when the bill is
   paid, under payments to suppliers.
2. *Aged receivables and payables* as at any day, by due date (default: current is not yet due)
   or by document date (current is up to 30 days old), buckets current, 1–30, 31–60, 61–90 and
   over 90 days; each customer or supplier with its documents, and the total compared with the
   receivables or payables account, with the difference explained. Payments and credits count
   only when dated by the day and still live. Invoices are readable only with `invoices.manage`, so
   `app.books_aged_receivables(as_at)` (`security definer`, `books.view`) returns only what ageing
   needs; bills are the books' own.
3. *General Ledger* for a period: every account with movements or a balance, opening balance,
   every line with its running balance on the account's natural side, closing balance, total
   debits equal to total credits; income and expenses start each financial year at nothing.
   Audited CSV export.
4. *GST detail*: every taxed line by tax code, on either basis, worked out by the same functions
   as the BAS (`taxItemsBetween`), so the two can never disagree; compared with the GST account's
   movement on the accrual basis.
5. *Cash basis precision*: a payment's share of an invoice or bill is worked out once on lines
   merged by account and tax code, so a credit note on the same code no longer rounds separately
   (500 of 990 owed carries 45.45 GST, not 45.46).
6. *Payroll summary* by employee from released payslips in the books (gross, PAYG withheld,
   super, net), for `books.view_payroll` only.
7. *Stock valuation and movement* (inventory, `inventory.view`): per item opening, received,
   used, wasted, corrections and stocktakes, closing, shrinkage, and values at the item's
   recorded unit cost, worked out in exact numeric arithmetic. Stock is not posted to the books,
   so the report says the Profit and Loss's cost of goods sold remains the accounting figure, and
   that year-end trading stock may be valued at cost, market selling value or replacement value.
8. Every report names the business (legal name when recorded) and the period, prints, exports to
   CSV through the audited export, says how it was worked out, and leaves out pay for anyone who
   may not see it.

**Consequences.** These reports are as correct as the books under them; classification choices
(cash flow lines, what counts as an asset) are stated on each report for the accountant's review.
Statutory payroll reports wait for the payroll upgrade.

## ADR-097 — Payroll for Single Touch Payroll Phase 2: pay items, STP categories and payee details

**Context.** The owner asked for STP Phase 2, leave liability, payroll tax and workers'
compensation reports, and chose to upgrade payroll first and to lodge STP through an
ATO-registered gateway later (not chosen yet; nothing is transmitted). Payslips held only hours,
award lines (ordinary, penalty, overtime, allowance, minimum), gross, PAYG, net and super. STP
Phase 2 reports gross broken down by payment type, with leave, allowances, salary sacrifice and
deductions each under an ATO code, and payee details Meroidea did not keep.

**Decision.**
1. *STP codes in one sourced module* (`src/modules/payroll/stp.ts`): income types, employment
   basis, cessation types, paid leave types (O, P, W, A, C, U), allowance types (CD, AD, LD, MD,
   RD, TD, KN, QN, OD), salary sacrifice (S, O), deductions (F, W, G, D) and super liability (L,
   R), from the ATO's STP Phase 2 employer reporting guidelines and checked against registered
   payroll products. An ordinary time earnings code is not used until confirmed from the ATO's
   specification. (Corrected by ADR-099: the super entitlement types are Q qualifying earnings,
   L Super Guarantee liability and R reportable employer super contributions.)
2. *Pay items on a draft payslip* extend its lines (one source of truth for the payslip, its year
   to date and the books): leave (hours × rate, the leave balance it comes out of, its STP type),
   bonuses and commissions, directors' fees, other pay, allowances, salary sacrifice and
   deductions. Award allowances get the category their name suggests, which the person confirms.
   Whether an item is ordinary time earnings has a default per category (leave taken yes; cash
   outs, termination leave, parental leave, workers' compensation and most expense allowances
   no; task and qualification allowances yes; bonuses yes) that the person can change.
3. *Totals are worked out again on every change*: gross is every earning; salary sacrifice comes
   off before tax; tax is the regular schedule on the pay after salary sacrifice unless it was
   typed by hand (`tax_manual`, which then stays); deductions come off after tax; super is the
   Super Guarantee rate on superable earnings, which include the sacrificed amount (the law since
   2020 for OTE, and since 1 July 2026 qualifying earnings under Payday Super). The database keeps
   net = gross − salary sacrifice − tax − deductions, net never below zero.
4. *Books posting*: wages expense is gross; super expense the Super Guarantee; super payable the
   Super Guarantee plus salary sacrificed to super; PAYG withheld; "Payroll deductions payable"
   (827, added on first use) for other salary sacrifice and deductions; wages payable the net.
5. *W1 and W2 come from released payslips* (`app.bas_payroll_totals`, `books.view_payroll`): W1 is
   gross less salary sacrifice, as the ATO's instructions require, which the wages account alone
   cannot show.
6. *Payee details for STP* on the employee: address in parts, employment basis (following the
   contract unless chosen), income type (SAW unless otherwise), its country where needed, a tax
   treatment code (built from the TFN declaration for a regular resident, RTXXXX and the like,
   otherwise chosen by someone who may see tax details) and the cessation reason, which ending
   employment now requires. Each profile says what STP still needs. TFN and ABN check digit
   tests are in the module for the validations that follow.

**Not done here.** Tax methods for bonuses, back pay and termination payments (ATO Schedules 5
and 7) are typed by hand; lump sums and employment termination payments, reportable fringe
benefits and RESC as pay items; salaried staff (payroll still pays hours from rosters); leave
balances, which come next (ADR-098).

## ADR-098 — Leave accruals and the leave liability

**Context.** Leave balances are a real liability on the Balance Sheet and the owner asked for a
leave liability report. Meroidea kept leave requests but no balances.

**Decision.**
1. *An append-only leave ledger* (`leave_transactions`, hours in ten-thousandths so balances add up
   exactly): accrued, taken and paid out come from released payslips, in the release's own
   transaction and never twice (unique per payslip, kind and reason); opening balances and
   corrections are typed with a reason. Nothing is edited.
2. *Accrual rules* (`src/modules/payroll/leave.ts`, pure and tested): annual leave 4 weeks a year
   of ordinary hours (1/13 of each ordinary hour; 5 or 6 weeks where an award gives shift workers
   more, per business or per person) and personal/carer's leave 10 days a year (1/26), for full-
   and part-time employees under the National Employment Standards; casuals accrue neither. Long
   service leave accrues for everyone, casuals included, at each state's rate held exactly: 8⅔
   weeks in 10 years (NSW, Qld, WA, Tas), 1/60 of service (Vic) and 6.0667 weeks in 7 years (ACT)
   are all 1/60 per ordinary hour; 13 weeks in 10 years (SA, NT) is 1/40. Ordinary hours are
   ordinary and penalty-rate hours and paid leave taken; overtime, minimum-engagement top-ups and
   leave paid out are not. Each payslip's accrual is rounded to the ten-thousandth of an hour.
3. *Leave taken* comes from a payslip's leave lines (ADR-097): leave taken under STP type O from
   the balance chosen, cash outs and termination payments as paid out.
4. *The liability*: balances on any day valued at the person's current ordinary rate (a salary
   over 52 weeks of its contract hours), annual leave with the business's leave loading (17.5%
   under most awards; 0 where none applies), long service leave with years of service and whether
   it is due under the state's Act. Personal leave is shown but not valued (it is not paid out).
   The report says it is before super and payroll tax, and that long service leave may be
   discounted and probability-weighted by the accountant (AASB 119).
5. *Who sees it*: payroll managers see everyone's; each person sees their own balances on My
   payslips, through `app.my_employee_ids()` (staff cannot read the employees table). The tables
   sit under the `payroll` feature switch.

**Not done.** Leave requests do not yet create the leave line on a payslip; pro-rata long service
payments on termination are typed as pay items; leave balances are not yet printed on payslips.

## ADR-099 — Single Touch Payroll Phase 2 reporting, before a gateway

**Context.** Every pay event must be reported through STP Phase 2, and each financial year
finalised by 14 July (30 September for closely held payees). Sending reports needs ATO digital
service provider registration and a sending service, and the owner has not chosen a gateway yet.
From 1 July 2026 (Payday Super), STP also carries year-to-date qualifying earnings and the Super
Guarantee liability for every payee; from 1 July 2027 reports without both are refused.

**Decision.**
1. *Compute, never send.* `src/modules/payroll/stp-report.ts` (pure, tested) turns released
   payslips into each payee's year-to-date STP Phase 2 amounts: gross before salary sacrifice and
   without the amounts reported on their own lines; overtime; bonuses and commissions; directors'
   fees; paid leave by type (O, P, W, A, C, U); allowances by type (an uncoded allowance takes the
   type its name suggests); salary sacrifice S and O; deductions F, W, G and D (other deductions
   are not STP amounts); PAYG withheld; qualifying earnings (Q); Super Guarantee liability (L);
   and RESC (salary sacrificed to super). Penalty rates and award loadings are part of gross, not
   allowances, so the award "loading" line maps to the penalty kind.
2. *Qualifying earnings* are the earnings lines marked superable, counted before salary
   sacrifice, so amounts sacrificed to super stay in. Salary sacrificed for other benefits does not
   change them. Super Guarantee was already worked out on the same base (ADR-097).
3. *Checks before reporting*: payer ABN (check digits), each payee's details through
   `stpPayeeStatus` (employment basis, date of birth, address, start date, cessation reason, TFN
   declaration and tax treatment code), payslips dated in the year but not released, and that
   every payee's categories add back to their payslips' gross to the cent. A payslip with no pay
   lines (made before payslips were itemised) counts wholly as salary and wages, is left out of
   qualifying earnings, and is flagged for a person to check. Payee details are read
   with `listEmployeeStpStatus`, which needs `employees.manage` (as the employees table's RLS
   does); without it the report says the details were not checked.
4. *No "finalised" or "lodged" state is stored.* There is nothing to record until a report is
   actually sent and acknowledged. The page says plainly that Meroidea does not send STP reports
   and that the business lodges through STP-enabled software or its registered agent using these
   figures. Exports (payees, pay events) are audited before the file is made.
5. BAS W1 is shown beside STP gross: total paid less salary sacrifice (ADR-095), so the two
   reports reconcile.

**Not done (waiting for the gateway decision).** Building and sending pay event, update event and
finalisation messages; storing the ATO's receipts; full file replacement. Employment termination
payments, lump sums A–E and W, and reportable fringe benefits are not produced by Meroidea payroll;
the page says they must be reported separately if paid. When salary sacrificed to super came from
earnings that are not qualifying earnings (rare), qualifying earnings need a manual correction.

## ADR-100 — Payday Super: when super is due, and super paid to funds

**Context.** From 1 July 2026 the Super Guarantee is paid with wages: each contribution must be
received by the employee's fund within 7 business days of payday (payday is day 0), or 20 business
days for a new employee's first contribution (the Payday Super legislation received Royal Assent
on 6 November 2025). Late or short contributions attract the Super Guarantee charge.
Releasing a payslip already owes its super in the books (super payable: Super Guarantee plus salary
sacrificed to super, ADR-097), but nothing recorded when it was paid or whether it was on time.

**Decision.**
1. *Due dates* (`src/modules/payroll/payday-super.ts`, pure and tested). Business days skip
   weekends and the seven public holidays every state and territory keeps on the day (New Year's
   Day, Australia Day, Good Friday, Easter Monday, Anzac Day, Christmas Day, Boxing Day). Sources
   differ on whether other state holidays count; leaving them out can only make the date shown
   earlier than the law's, never later. Paydays before 1 July 2026 keep the quarterly due dates
   (28 days after the quarter, moved to the next business day).
2. *A new employee's first contribution* gets 20 business days only when it is their first
   released payslip and their start date (earliest accepted contract) falls inside its pay period.
   Someone brought over from another payroll system started earlier, so their first payslip here
   keeps 7 days. Where contracts cannot be read (RLS), 7 days applies. Both err towards the
   earlier date.
3. *Payments* are recorded against released payslips (`super_payments`, `super_payment_items`):
   the day sent, the day the fund received it (the date that decides on time or late, confirmed
   when known and set once), how and the reference. A payslip is never covered for more than it
   owes; part payments are allowed. Each payday shows Due, Overdue, Part paid, Sent awaiting the
   fund, Received on time or Received late (with business days late). Corrections void the payment
   (with a reason) and record it again; nothing is edited.
4. *The books.* With `books.record` and `books.view_payroll`, a payment can be recorded in the
   books at once or later (Dr super payable, Cr bank, dated the day sent, payroll); voiding reverses
   it in the same transaction. Only the `app.super_*` and `app.ledger_pay_super` functions write.

**Not done.** Sending super or SuperStream contribution data (waits for the gateway decision);
the SuperStream Alternative File Format (SAFF) file, held until it is built from the ATO's own
specification rather than a vendor's description; out-of-cycle payments (due with the next regular
payday) and changes of fund (20 days for the first contribution to a new fund) are not detected
and need a person's judgement; working out the Super Guarantee charge on late contributions.

## ADR-101 — Instalment activity statements and PAYG withholding on its own cycle

**Context.** A business's obligations do not all run on its GST cycle. A medium withholder
($25,001 to $1 million a year) reports and pays PAYG withholding monthly even when GST is
quarterly; a business not registered for GST, or reporting GST annually, still reports
withholding and PAYG instalments during the year. The ATO then issues an instalment activity
statement (IAS) for the months without a BAS: with no monthly GST but monthly withholding or
instalments, a monthly statement for the first two months of each quarter and a quarterly one for
the third. Meroidea had one statement per GST period, so a quarterly BAS took three months of
withholding, an annual GST return took a year of it, and a monthly BAS took the quarterly
instalment every month.

**Decision.**
1. *A schedule, worked out per month* (`statementsEndingIn` in `bas.ts`, pure and tested). Each
   obligation (GST, withholding, PAYG instalments, FBT instalments) is due in the month its own
   period ends: monthly ones every month, quarterly ones at the quarter's end. With GST due, the
   statement is a BAS for the GST period; otherwise an IAS for the longest period due. The annual
   GST return stands alone; withholding and instalments go on IASs beside it. Monthly GST always
   takes withholding monthly. Quarterly instalments sit on the quarter's last statement; monthly
   instalments (a setting) on every one.
2. *Settings*: `payg_withholding_frequency` (null keeps the usual: monthly with monthly GST,
   otherwise quarterly) and `payg_instalment_frequency`.
3. *Each statement keeps what it carried* (`form`, `withholding_from`, `includes_instalments`,
   `includes_fbt`), set on its draft from the schedule and frozen at lodging, so a later change of
   settings never rewrites a lodged statement. Withholding is worked out over its own window, with
   late payslips (released after the previous withholding statement was lodged) carried to the next
   statement that has withholding; GST late entries still go to the next BAS.
4. *The database keeps each obligation reported once*: GST periods of lodged BASs never overlap,
   withholding windows of any two lodged statements never overlap, BASs are lodged in order, and
   only a BAS moves the lock date (an IAS reports no GST, so the books stay open for the BAS).
5. Due dates follow the statement's own length (21st of the next month, or the quarterly dates),
   agent dates as before. The ATO's own form for each period remains the last word on which labels
   it carries.

**Also fixed.** The GST and BAS settings form sent its parsed values to the action, which parsed
them again and rejected the blank instalment amount and rate (already turned into null); those
fields now parse either way.

**Not done.** Large withholders (over $1 million) pay within days of each pay day by electronic
funds transfer and report on their activity statement; Meroidea shows the monthly figures but not
the payment cycle. Annual PAYG instalments and the GST instalment method are not modelled.

## ADR-102 — State and territory payroll tax

**Context.** Every state and territory taxes wages above a threshold, with its own rate, taper,
monthly method and levies, and they change yearly. A business with staff in several states claims
in each only that state's share of the threshold. The owner asked for payroll tax in every state.

**Decision.**
1. *Rules as dated data with sources* (`src/modules/payroll/payroll-tax.ts`, pure and tested), one
   entry per state per financial year. Confirmed for 2025–26 and 2026–27: NSW (5.45%, $1.2 million,
   monthly threshold by days) and South Australia (nil to $1.5 million, 4.95% above $1.7 million
   after a deduction of up to $600,000, $50,000 a month) from their offices' pages; Victoria (4.85%,
   1.2125% regional; $1 million deduction halving above $3 million, nil at $5 million) and
   Queensland (4.75% to $6.5 million, 4.95% above; $1.3 million reduced by $1 for every $7, nil at
   $10.4 million) from their offices' pages with the tapers confirmed by several payroll
   publishers; Western Australia (5.5%; $1 million reduced by $2 for every $13, nil at $7.5
   million) from several payroll publishers. Tasmania, the ACT and the NT could not be confirmed
   (their sites refused automated reading): the business enters the threshold and rate from its
   notice, and nothing is guessed.
2. *Not worked out, and said so*: South Australia's variable band ($1.5–1.7 million, RevenueSA's
   calculator), Victoria's surcharges and Queensland's mental health levy above $10 million
   (flagged), grouping (a member enters its nominated share of the deduction) and the employment
   agent and contractor provisions (added as other wages on the return).
3. *Taxable wages* from released payslips by payment date: gross before salary sacrifice plus the
   employer's super, less paid parental leave (exempt everywhere, to caps the person checks);
   workers' compensation paid through payroll stays in and is flagged, because states differ.
   Each person counts in the state they work in (`payroll_tax_people`), else the business default;
   nobody is counted in a state by guesswork.
4. *Returns*: each state's threshold share is threshold × state wages ÷ Australian wages, then the
   month's part (days, or a twelfth where the office uses a flat monthly figure). Monthly returns
   judge the taper and rate on the year's Australian wages estimated from the months so far; the
   annual reconciliation uses the year's actual wages and takes off the tax on the monthly returns
   recorded. Recording a return works the figures out again on the server with the other wages
   added, and refuses if the tax differs from what the person saw. Returns are voided, never
   edited.

**Not done.** Lodging with revenue offices; nexus rules for someone working in several states in
one month (choose the state their wages are taxed in); confirmed figures for Tasmania, the ACT and
the NT, to be added as data once read from their offices.

## ADR-103 — Taxable payments annual report

**Context.** Businesses providing building and construction, cleaning, courier and road freight,
information technology, or security, investigation and surveillance services report the
contractors they paid for those services each year, due 28 August.

**Decision.**
1. *The rules shown, not guessed*: building and construction when 50% or more of business income is
   from those services (this year or last; the 10% test does not apply to it); the other industries
   when those services are 10% or more of GST turnover. The page explains the tests; the business
   decides.
2. *Payments, not bills*: bill payments by payment date (the paid part of each bill, with the same
   share of the bill's GST) and money out to a named payee, in the financial year; voided payments
   and reversed entries are left out.
3. *Payees* (`tpar_payees`) hold the ABN (checked with the ABR's algorithm) and address the report
   needs, and whether they are paid for reportable services; names paid in the year that are not
   yet sorted are listed to sort in one click. Matching is by name with spaces collapsed and case
   ignored.
4. *Exclusions* (`tpar_exclusions`): a payment for materials only, or labour incidental to
   materials, is left off with a reason and can be brought back. Invoices for labour and materials
   stay in full.
5. The report lists what each payee is missing (ABN, address) and exports, audited, the fields
   lodged: ABN, name, address, phone, gross paid including GST, GST, and tax withheld.

**Not done.** Lodging electronically; withholding from contractors who quote no ABN (Meroidea does
not withhold, so the report shows none); government entities' grants reporting.

## ADR-104 — The fringe benefits tax return worksheet

**Context.** Employers providing fringe benefits lodge an FBT return for each FBT year (1 April to
31 March), due 21 May (25 June when a tax agent lodges electronically), and report each employee's
reportable fringe benefits amount through Single Touch Payroll.

**Decision.**
1. *Rates per FBT year, with sources* (`src/modules/books/fbt.ts`, pure and tested): FBT 47%, gross-up
   2.0802 (type 1) and 1.8868 (type 2); benchmark interest rate 8.27% for 2026–27 and 8.62% for
   2025–26; car parking threshold $11.48 and $11.03. Confirmed from several tax publishers quoting the
   ATO's page (the ATO's site refused automated reading). Years without rates are refused.
2. *Taxable values worked out by Meroidea*: cars on the statutory formula (20% of the base value for
   the days available, a third off the base value once held four full FBT years at 1 April), cars on
   the operating cost method (the private share of the year's costs), and loans (the benchmark rate
   less the rate charged, on the balance, for the days it ran). Other benefits are entered at their
   taxable value. Employee contributions come off, never below nothing. The server works every value
   out from the inputs, which are kept with the benefit.
3. *The return*: type 1 (the employer could claim GST credits) and type 2 totals, grossed up, FBT at
   47%, less FBT instalments (6A less 6B) on activity statements lodged for periods inside the FBT
   year. Reportable fringe benefits amounts: each person's reportable taxable value grossed up at the
   type 2 rate when more than $2,000; meal entertainment and car parking are excluded benefits.
4. Benefits need `books.tax`; the worksheet exports, audited.

**Not done.** Car parking, housing, living-away-from-home, meal entertainment (50/50 or 12-week
register) and exempt-benefit valuations are entered, not worked out; electronic lodgement; feeding
the reportable amounts into the STP report automatically.

## ADR-105 — Workers' compensation wage declarations

**Context.** Each state's workers' compensation scheme sets premiums on the wages declared for a
policy year, by its own definition of wages, and asks for actual wages after the year and an estimate
for the next. The definitions differ on super, directors' fees, leave, parental leave and
compensation payments.

**Decision.**
1. *Pay split into the parts definitions differ on* (`src/modules/payroll/workers-comp.ts`, pure and
   tested): ordinary pay with penalty rates and loadings, overtime, allowances, bonuses and
   commissions, directors' fees, paid leave taken, leave cashed or paid out, employer-paid parental
   leave, workers' compensation paid through payroll, and employer super. Salary sacrifice is inside
   the earnings it came from, so it counts once.
2. *Each policy counts what its insurer's definition includes* (`included_parts`). NSW starts from
   icare's published definition (wages, overtime, allowances, bonuses and commissions, leave
   including termination lump sums, employer super, working directors' fees; not compensation
   payments), with parental leave flagged because the definition is silent on it. The other schemes'
   sites refused automated reading, so their starting point is every part except workers'
   compensation and parental leave, marked as not confirmed, for the business to check against its
   insurer's definition. Recording a declaration requires confirming that check.
3. *People count in the state they work in*, set once under Payroll tax (ADR-102).
4. *Declarations*: for an ended policy year, the wages are worked out again on the server, other
   wages added (grossed-up fringe benefits, contractors deemed workers, pay outside Meroidea), with
   the estimate for the next year; the breakdown and the parts counted are kept. Declarations are
   voided, never edited. A premium estimate uses the rate from the insurer's notice.

**Not done.** Industry classifications and multiple rates within one state; lodging with insurers;
confirmed definitions for Victoria, Queensland, Western Australia, South Australia, Tasmania, the ACT
and the NT, to be added as data once read from the schemes.

## ADR-106 — Record documents: checklists on contacts, opportunities and items

**Context.** Milestone 10. A business collects documents from the people it serves: some once per
person (an identity document), some once per opportunity (a signed agreement), some once per item
(an order confirmation). Staff need to see what is missing, decide whether what arrived is
acceptable, and know when something expires, without asking the same person twice for the same
document. These are personal files, so who may see, download and judge them matters. The shared
document library (ADR-030) is a different thing: company files, not a person's records.

**Decision.**
1. *Three tables* (`document_types`, `document_requirements`, `documents`, migration `0103`). A type
   has a level (contact, opportunity, item), an optional pipeline, and flags for required and
   sensitive. A requirement is one line of a checklist, unique per type and record (`nulls not
   distinct`). A file belongs to a contact always, and to a requirement when it was uploaded for one.
2. *Verified once, counted everywhere.* Contact-level requirements hang off the contact, so every
   opportunity of that contact shows the same row with the same decision. An opportunity's
   checklist is the union of its contact's rows, its own, and its live items'.
3. *Checklists fill themselves.* `app.ensure_document_checklist` (security definer) runs when an
   opportunity or item is created and adds the required, active types that match the pipeline,
   never duplicating. A type made required later is offered on each checklist ("Add them") rather
   than written into every record at once.
4. *Who sees what.* Row access needs `documents.view`, uploads `documents.upload`, decisions
   `documents.verify`, removing `documents.delete`, all also behind the `crm` feature switch.
   Record scope follows the record the person reached the checklist through: a contact-level
   document is reachable through any opportunity of that contact the person can see
   (`viaOpportunityId`, checked to belong to the same contact), or through the contact itself.
   Outside scope the answer is `NOT_FOUND`. As elsewhere, RLS enforces the permission and the
   service enforces own/team scope.
5. *Decisions are guarded in the database too.* A trigger refuses a signed-in person a change to
   or from verified, rejected or waived without `documents.verify`, refuses verifying a requirement
   without a live file, requires a reason exactly when rejected, and stamps who decided and when.
   Column grants keep sessions to the status, dates, notes and reason.
6. *Uploads* follow the library's pattern: a one-time ticket for a server-chosen path under the
   contact's folder, the browser sends the file to storage, and the finish step checks the path, the
   size (≤ 15 MB) and the leading bytes for pdf, jpeg, png, webp, heic or docx, records a SHA-256,
   and deletes anything refused or any object whose database write failed. An upload moves its
   requirement to received.
7. *Downloads* are 60-second signed links, each one audited. Types are sensitive by default;
   downloading a sensitive type's file, or a file with no type, needs `documents.download`.
8. *Expiry* is a date on the requirement, not the file, because that is what a person checks
   against; the checklist warns 60 days ahead and marks expired rows.
9. *Merging and erasing a contact* carry documents through definer functions: on merge the better
   decision of two duplicate contact-level rows survives and its files are kept; on erasure the
   rows go and the stored files are removed after the transaction commits.
10. *Timeline.* Uploads and decisions are `document` activities naming the type, never the file.
11. *Reminders* (migration `0105`). `app.sweep_document_alerts` runs beside the lead alerts, from the
    daily scheduled job and while people use the app. A document received or verified is flagged once
    60 days before it expires and once when it expires; a pending or rejected one once when its due
    date passes. Only recent dates count (30 days after expiry, 7 after the due date), so switching
    it on never floods anyone with old dates. The notice goes to the record's owner when they may
    see documents; with nobody to tell, to everyone who verifies documents across the business. A
    new date is a new dedupe key, so the next document is reminded about in its turn. Emails say
    only that a document needs attention.
12. *Documents as a stage gate* (migration `0106`). A stage can name document types to verify or
    waive before an opportunity enters it, in a link table with composite keys rather than an array
    on the stage, so a gate can only point at this business's stages and types. The check sits with
    the stage's required fields: on every forward move, and when an opportunity is opened in a
    later stage, where a person's documents verified on another opportunity already count. Moving
    back is never gated. Not on a pipeline's first stage (records start there before anything is
    collected), a lost stage (losing needs only a reason) or item stages (items carry no gates of
    their own, ADR-058); an item-level type on an opportunity stage is checked on each live item
    that is not lost. A gated type is needed on that pipeline's checklists, so it is there from the
    start, and each one says which stage needs it. The check is a definer function, so a person who
    may move the opportunity but not see documents still learns what blocks it, by name and status
    only. Saving stage rules without the gate field leaves the gate as it was.
13. *Uploads never finished.* A browser can send a file with its ticket and never call the finish
    step, or the finish step can fail to delete a refused file. Such an object is unreachable but
    still personal data, so a daily scheduled job removes objects shaped like checklist uploads
    that are a day old and named by no document row (rows of removed files keep their objects). It
    reads storage's own table through the privileged connection, as deleting a business does, and
    is the only documents code that uses it.
14. *Checklists across records* (`/checklists`, `documents/worklist-queries.ts`). A worklist, not a
    chart, so it lives beside the records and needs `documents.view`, not `reports.view`. Five lists:
    overdue, to collect (pending or rejected), to verify (received), expiring within 60 days and
    expired, with counts and a document type filter, 50 a page by keyset. A person's own documents
    show when the person is in the viewer's contact scope or has an opportunity in their
    opportunity scope, the same rule as the checklist; the others follow their opportunity. Closed
    opportunities, lost items and removed or erased people are left out, as in the reminders. No
    export yet: a list of people's documents leaving the system would need its own permission and
    audit.
15. *Several files at once* (`documents/bulk-match.ts`, `components/bulk-upload.tsx`). Up to 20
    files are chosen together and each is matched to a checklist item from its file name: most of
    the document type's words must appear in the name, with filler such as "scan" or "copy"
    ignored, and the item's title, then an item still waiting for its file, breaking a tie. Two
    equal fits, or none, leave the file under other files. The match is only a suggestion the
    person checks and can change before anything is sent; nothing new on the server, as every
    file goes through the one-file ticket, content check and audit, three at a time. A file that
    fails stays listed with the reason.

16. *Asking the customer* (`documents/request-service.ts`, `documents/public.ts`, `/upload/<link>`).
    Staff with `documents.upload` choose open checklist items (pending or rejected) on a record
    they can see and send a link, by email when the person has an address and email is set up,
    otherwise shown once to copy. The link's secret is 32 random bytes; only its sha256 is stored,
    never granted to sessions. The link only takes files: its page lists the items asked for with
    a plain state (needed, send again, received, accepted) and never shows a file, file name,
    note, rejection reason or the person's name. So, unlike a signing link, it has no emailed code:
    a leaked link can at worst add files that staff still verify, and staff, who can already
    upload, gain nothing by seeing it, which is why it may be shown to them to pass on by message.
    Customer files go through the same path shape, size and content checks, guards and abandoned
    upload sweep as staff ones; they are written by `documents/public.ts` through the privileged
    connection (the link is the credential), with `uploaded_by` null, the request's id, a
    `customer_link` audit row and an activity. The sender is notified, by email for the first file
    only. Limits: 60 files per link and 60 per sender address an hour; a honeypot field. A link
    closes when withdrawn, after 7, 14 or 30 days, when its opportunity closes, when the CRM is
    switched off or the business closes, and when the person is erased. Merging people keeps it
    working. The request is committed before its email is sent, never inside the transaction:
    sending can take seconds, and a timeout after delivery would roll the request back and leave
    the customer a dead link. If sending fails the link is shown to the sender with that reason,
    and the row is marked emailed only after a send succeeds (`0109`).
17. *Review fixes* (migration `0109`). The reminders now skip lost items only, not won ones, as the
    Checklists page and the stage gates do (closed opportunities are still skipped). A request's
    progress counts only received and verified documents and leaves out waived ones. A session
    may add items only to its own unrevoked request, for that request's person. Uploads that lose
    their connection end with a reason instead of staying "Uploading…", and the customer is told
    when more than 10 files were chosen at once.

**Not done.** Reminding the customer automatically when a link is about to expire; a customer
portal that shows their documents back to them (it would need its own sign-in).

## ADR-107 — MeroAI opens from a character launcher at the bottom right

**Status.** Accepted (2026-12-13). Moves the trigger of ADR-074's assistant out of the header and
replaces ADR-086's `.meroai-chip`. The mark itself (ADR-086), with its dots that turn into the
word, is unchanged and still monochrome. On the launcher it is drawn in white ink (`--meroai-ink`
set to white) so it reads on the brand's indigo. The character and the glass around it use the
brand's colours, an exception to ADR-086's monochrome rule that the owner asked for. Everything
else MeroAI shows stays monochrome.

**Context.** In the header, MeroAI was one control among the bell, the privacy toggle and the
user menu, and easy to miss. The owner asked for a launcher in a corner of every page. They first
asked for the bottom right, then, from a sketch, chose the bottom left: a little character resting
its arms on a ledge, with the word MeroAI under it, on a borderless glass circle, and a small
pointer that taps it so people know it can be pressed. They then asked for the character to be a
human cartoon rather than a robot, with lively movements, in the brand's colours. Finally they
pointed to a soft 3D cartoon boy in a light-blue polo as the look to follow. That picture is a
watermarked stock image, so it is not used. The character is an original drawing in the same
style. Last, they asked for a smaller circle in the brand's colours, a thinner ledge, no loose
strand of hair, a character that interacts with people, and the launcher on the right, beside the
scroll bar. When the circle still read as too big and the launcher as not inventive enough, the
character moved out of the circle: the circle became a small "portal" that holds only the word,
and the character climbs out of it.

**Decision.**
1. *Where.* `MeroAiLauncher` (`src/modules/ai/components/meroai-launcher.tsx`) is the drawer's
   `SheetTrigger`. It is fixed at the bottom right, beside the scroll bar, above the iPhone home
   bar, on every page of the app for people with `ai.use` when AI is set up. It steps aside while
   the panel is open, and focus returns to it when the panel closes. The panel is the same
   slide-over from the right, with the same conversation rules.
2. *Look.* A glass circle (3.5rem, 3.75rem from 640px) in the brand's colours: periwinkle to
   indigo, frosted with a backdrop blur, a specular shine and a sky glow at the bottom, with **no
   border**. Inside it is only the MeroAI mark in white. The character climbs out of the circle:
   their head and shoulders stand above it and their hands grip its rim. A CSS mask the size of
   the circle hides whatever of them is inside it, so they can sink into it and pop back out
   (the "portal"). The character is an
   original cartoon person in shaded SVG, drawn in a soft 3D style. They have swept brown hair,
   thick brows, big eyes with whites and hazel irises, a button nose, coral cheeks and an open,
   toothy smile. They wear a sky-blue polo with a collar. The shirt, cheeks and thought dots are CSS variables (`--mc-*`) set from the theme's brand
   colours (`--primary`, `--chart-2`…`5`). Skin, hair and eyes are the character's own. Keyboard
   focus draws an outline outside the glass in `--ring`, never a border on it.
3. *Motion*, all stopped under `prefers-reduced-motion`:
   - it arrives with a spring;
   - the character breathes, sways their head and blinks;
   - a 16-second routine runs on one clock: they raise an arm beside their head and wave with a
     grin (the resting hand hides meanwhile), duck down into the circle and pop back out with wide
     eyes (peekaboo), look left and right with raised brows, wink and blush, then open both arms
     wide, palms up, in welcome;
   - on hover they climb further out, raise their brows, grin, blush and wave, the launcher grows,
     and a small bubble beside their face says something: a greeting for the time of day, then
     lines such as "Need a hand?" in turn;
   - when the panel opens they dive into the circle, and come back out when it closes;
   - a press sends a ripple from where it was pressed;
   - while MeroAI works they tilt their head, look up with one brow raised and lips pursed, drum
     their fingers, and dots rise in the brand's colours while the mark spins;
   - when an answer arrives with the panel closed they hop, grin and wave, and a coral dot waits
     until it is opened.
4. *Interaction.* The character responds to the person at the screen (mouse only; skipped under
   reduced motion except dozing, which then shows without moving):
   - their head turns (up to 7°) and their irises move towards the mouse anywhere on the page;
   - within 170px of the launcher they rise a little and brighten up: brows raised, a grin,
     blushing cheeks;
   - they glance up or down the way the page scrolls, then look back at the mouse;
   - after 30 seconds without a mouse move, key, touch, wheel or scroll they doze off, slumping
     onto the rim (eyes shut, head nodding, z's drifting up), and the next sign of life wakes them
     with a jump and wide eyes. They never doze while MeroAI is working, an answer waits or the panel is open.
5. *Tapping hint.* Every eight seconds a small pointer comes in, presses the glass beside the
   character and leaves. The glass dips, and the character rises with wide eyes at the same moment. The hint
   stops for good once the person has opened MeroAI on that browser (`localStorage`, no personal
   data), and hides while the pointer is over the launcher.
6. *Hello.* The first time on a browser, a small bubble shows typing dots, then "Hi, I'm MeroAI.
   Ask me anything about your work." with the shortcut. It goes after nine seconds or when
   dismissed. It is counted as seen only once it has appeared.
7. *Shortcut.* Ctrl+. (⌘. on a Mac) opens and closes MeroAI from anywhere. The launcher's title
   and `aria-keyshortcuts` say so.
8. *Room.* Pages get extra space at the bottom so the launcher never covers their last row. The
   full-screen document editor (`data-full-screen`) hides the launcher and gets no extra space.
   Next.js's development badge stays bottom left, clear of the launcher. Moved to the bottom
   right, it covered dialog buttons in the browser tests.

**Consequences.**
- No new dependency. The character is SVG moved by CSS, rather than a 3D library, which would
  be a new runtime dependency and far more weight for a button. Its depth comes from gradients,
  highlights and shadows.
- The peekaboo pauses while the character is hovered, near the mouse, thinking, asleep or
  showing an answer, so it never interrupts those reactions.
- The mask sits on the character, never on the glass or the button. Nothing above the glass may
  set `opacity`, `filter`, `mask` or `will-change` on it. Any of these
  makes a backdrop root, and the glass stops blurring the page. That is why the entrance animation
  fills backwards only.
- A page with its own control in the bottom-right corner must leave room for the launcher, or
  hide it as the document editor does.

## ADR-108 — Documents are edited in the browser, with no editing server

**Status.** Accepted (2026-12-14). Supersedes ADR-030's editing approach (the OnlyOffice Document
Server, its file feed and its save-back callback). The library, versions and audited downloads
stay as ADR-030 set them. Approved by the owner, who does not want to host a server.

**Decision.**
1. *The editor.* Word, Excel, PowerPoint and PDF files are edited by an unmodified build of
   `ranuts/document` (AGPL-3.0), a version of the ONLYOFFICE editors that runs entirely in the
   browser. It converts files with WebAssembly and needs no server of its own. The build is pinned to
   one upstream revision. `editor-host/build.mjs` downloads one layer of the upstream image and
   refuses it unless its SHA-256 and size match. It then keeps only what editing needs.
2. *Its own site.* The editor is a static site on its own origin, a separate Vercel project with
   Root Directory `editor-host/`. It has to be: it uses root paths (`/sdkjs`, `/web-apps`) and
   registers a service worker for its whole origin, so it must never share the CRM's origin.
   The CRM learns its address from `DOCUMENT_EDITOR_URL`, a server setting passed to the page.
   Without it, documents can be stored and downloaded but not edited or created.
3. *Locked down.* The site sends a strict security policy:
   - `connect-src 'self'`, so the editor cannot send a document or anything else to another
     service, which also switches off its optional AI;
   - `frame-ancestors` limited to the CRM, from `EDITOR_ALLOWED_PARENTS`;
   - `form-action 'none'`, `object-src 'none'`, no referrer, `noindex`.

   The editors need `'unsafe-eval'` and `'wasm-unsafe-eval'`; that is confined to the editor's
   origin, which holds no session and no data of its own.
4. *How a document travels.* The page gets a one-minute signed link (`openForEditing`, audited as
   a download of that version) and fetches the file. It then hands the bytes to the frame by
   `postMessage`, addressed to the editor's origin only. Messages are accepted only from that
   origin and that frame. A save comes back the same way, as bytes, and goes through the same
   path as an upload:
   - a ticket for a server-chosen path (`startSave`);
   - the browser's upload;
   - `finishSave`, which re-checks the path prefix, the size and the leading bytes, and deletes
     what it refuses.
5. *The frame cannot save on its own.* It is sandboxed without `allow-downloads`, so the editor's
   own Save and Ctrl+S cannot drop copies on the computer. The page saves instead: about 30
   seconds after changes start and while they continue, on the Save button, and with a warning
   before leaving with unsaved changes.
6. *Versions.* Each editing session (a random id made when the page opens the document) keeps
   one version. Its first save adds a version; later saves by the same person in the same session
   replace that version's file, within 12 hours. The superseded file is removed after the commit.
   A version an e-signature request pinned (ADR-094) is never replaced: the database refuses with
   SQLSTATE 55006 and the save becomes a new version.
7. *Two people at once.* There is no live co-editing. Every save names the version it started
   from. If someone saved after it, the save is refused (`CONFLICT`) and the person chooses:
   - save theirs as the newest version, keeping the other person's in the history;
   - or open the newer version and leave their changes.

   While the document is open, each editor renews a two-minute notice every minute
   (`library_document_editors`), and the page shows who else has it open.
8. *Rights.* `files.view` opens read-only; `files.edit` saves; `files.manage` also creates blank
   Word, Excel and PowerPoint files (`createBlankDocument`, from templates in `blank-files.ts`).
   The database holds `files.edit` to saving versions (`app.library_documents_guard`):
   - it cannot rename, move or delete, or touch a deleted document;
   - the version only goes up by one;
   - a new path must be in the business's own library folder;
   - `updated_by` must be the person saving.

   A deferred constraint trigger checks at commit that the document points at a version row
   with the same number and file.
9. *Phones.* The editor needs a tablet or computer. On a narrow screen the page offers the
   download instead of loading the editor.

**Why.** The OnlyOffice Document Server needs a server running all the time, which the owner
does not want. Other options were rejected:
- the hosted OnlyOffice cloud is a paid service after its trial;
- Univer's Office import and export are paid features;
- converting to simpler formats loses formatting, which ADR-030 already ruled out.

The browser build keeps faithful Office editing at no running cost. The file never leaves the
person's browser and our own storage.

**Consequences.**
- *Cost and load.* Hosting is a static site. The first open downloads about 15–25 MB, compressed,
  and the editor's service worker caches it. Later documents open in about one to two seconds.
- *Service worker.* It caches `/`, `/index.html` and what that page links to when it installs.
  The build therefore writes its own plain `index.html`. It checks that every file the worker and
  `editor.html` name is present, because a worker that fails to install makes every document wait
  out a 15-second font timeout.
- *Nothing left behind.* Embedded, the editor keeps no document in the browser. Checked after an
  open, edit and save: its history and recovery stores (IndexedDB) stayed empty, its caches held only
  its own files, and local storage held only interface preferences such as zoom and theme. Recheck
  this when upgrading.
- *Licence.* The editor is AGPL-3.0, and we serve it unmodified. The site publishes `/LICENSE`,
  `/NOTICE`, `/source.txt` (naming the upstream revision) and `/build.mjs.txt` (the script that
  trims it). Changing the editor's own code would oblige us to publish that changed source.
- *Upgrades.* Upgrading means changing the four pinned values in `build.mjs` and re-running the
  browser checks. The project depends on one community maintainer; the pin means nothing changes
  under us.
- *Removed.* The old routes `/api/documents/[id]/content` and `/api/documents/callback`, the
  signing helper `src/server/jwt.ts`, the `ONLYOFFICE_*` and `APP_INTERNAL_URL` settings, and
  `docker-compose.onlyoffice.yml`.

**Amendment (2026-12-16) — Meroidea's look, and a PDF copy.**
- *Light theme in Meroidea's colours.* Upstream picks its theme from the computer's dark-mode
  setting, so on a dark-mode computer the editor opened dark. The build now adds three files of its
  own and links them; it changes no upstream file:
  - `meroidea-theme.js`, loaded before the editor's theme code, chooses the light theme;
  - `meroidea-theme.css` sets the editor shell's `--ran-color-*` variables;
  - `meroidea-office.css`, linked after `app.css` in each `web-apps/apps/*/main/index*.html`,
    sets the toolbar, tab, button and border variables of the light themes to our palette.

  The values come from `BRAND` in `build.mjs`, which mirrors `src/app/globals.css`. The build
  fails if any anchor it links after is missing, so an upgrade cannot silently drop the theme.
  `/source.txt` names these files. Because they are our own files beside the unmodified editor,
  the AGPL notice is unchanged.
- *Save as PDF.* The editor page offers "Save as PDF" to people with `files.manage`, for Word, Excel
  and PowerPoint documents. The editor converts the open document in the browser
  (`document:save` with `targetExt: 'PDF'`). The PDF becomes a **new** library document in the same
  folder, through the normal `startUpload` / `finishUpload` path, so it is size- and content-checked
  and scanned (ADR-109). The original keeps its format and its versions.
- *New document.* "New document" opens as a centred dialog, not a side sheet. It offers Word,
  Excel and PowerPoint, which are the formats the editor writes; a PDF is made from one of them.

**Amendment (2026-12-18) — MeroAI's bridge.** The build adds one more file of our own,
`meroidea-bridge.js`, so MeroAI can read and write the open document (ADR-112). It answers only
the embedding page, from an origin in `EDITOR_ALLOWED_PARENTS`, and changes no upstream file. The
editor still has `connect-src 'self'`: MeroAI's requests go from the CRM's server, never from the
editor.

**Amendment (2026-12-18) — the editor picks up new releases by itself.** The editor's service
worker is upstream's, so it is the same file in every build of ours and never reinstalls. Our own
files were therefore one open behind after a release (the worker serves them
stale-while-revalidate). The office pages that link `meroidea-office.css` were worse: the worker
keeps everything under `web-apps/` cache-first, in a cache named after the upstream files, so a
copy cached before a change to those pages was never replaced. Measured on a warm browser before
this change: a new colour showed only on the second open.

Without editing upstream files, `build.mjs` now:
- names every file of ours by its content (`?v=<hash>`) wherever it links it. `editor.html` is
  always fetched from the network first, so it names the current files, and a new name is fetched
  fresh;
- gives each release an id inside `meroidea-theme.js`, which runs first on the editor page. When a
  browser has not seen that id, the script deletes from the editor's caches the office pages we
  changed and any other version of our files, then stores the id in the editor origin's
  `localStorage`. The editor loads the office pages only once a document has been opened, by which
  time this has finished.

Checked in a browser with one profile across three releases: a release made the old way showed
its change one open late; with this change, a new colour and new links showed on the first open
after each release, and unchanged files stayed cached. No new header, permission or network
access: the script uses only the page's own caches, and `connect-src 'self'` is unchanged.

## ADR-109 — Every uploaded file is scanned for hidden threats

**Status.** Accepted (2026-12-16). Owner's request: "when a user uploads any file into the
system, the system must automatically always scan it for any kind of threat or hidden attack."

**Context.** Files reach the CRM from staff (document library, record documents, expense
receipts, the editor's saves), from the public (customer upload links, job applications) and from
channels (WhatsApp, Facebook, Instagram and email attachments). The existing checks confirm the
type, size and leading bytes, which stop a renamed program but not a real Word file with a macro or
a real PDF with a launch action. Those are the usual ways an office document attacks the person
who opens it.

**Decision.**
1. *One scanner, no service.* `src/lib/file-scan.ts` (`scanFile(bytes, type)`) is pure TypeScript
   with no dependency. It runs on the server after the file is in storage (or, where nothing is
   stored yet, before it is), within the request. It returns `{ safe: true }` or a threat code and
   a plain message; it never echoes the file name or content.
2. *Where it runs.* `refuseUnsafeUpload` (`src/server/upload-scan.ts`) wraps it for every staff
   and public upload: `finishUpload` and `finishSave` (library and editor), `finishDocumentUpload`,
   `finishCustomerUpload`, expense receipts, and job applications. Channel media are checked in
   `downloadMedia` and on every outgoing file (`unsafeMediaMessage`), and MeroAI attachments in
   `readAttachment`. Not scanned: e-signature PNGs (already decoded and size-checked) and signing
   drafts, which come from the already-scanned library.
3. *What happens to a blocked file.* The object is deleted, unless a saved record already names
   that path (a replayed finish step must never destroy a saved file). An audit row
   `block_upload` records the area and the threat code only, never the file name or content. Public
   uploads with no signed-in person log the area and code to the server log instead. The person sees
   "This file was blocked for your safety: {reason}…".
4. *What it checks.*
   - *Every file:* a Windows program, whether the file is one or carries one (its DOS stub text).
   - *Office (docx, xlsx, pptx):* the ZIP must be well formed with its directory at the very end
     (no appended data) and no ZIP64, encryption or path tricks; limits on entry count, total and
     per-part size, and compression ratio (ZIP bombs); the content type must match the extension.
     Blocked: macro projects and macro sheets, ActiveX, embedded programs and OLE objects, links
     that pull content from outside (anything but an http(s) or mailto hyperlink), DDE links and
     DDE fields. Embedded Office files are scanned the same way, two levels deep.
   - *PDF:* launch, import-data, embedded-go-to and rich-media actions are blocked. Compressed
     streams are inflated (with limits) and object streams read, so hiding a name in a stream or
     with `#xx` escapes does not help. Script is allowed unless it uses known exploit techniques
     (heap-spray `unescape`/`%u` shellcode, the vulnerable Acrobat APIs, `app.openDoc`, network
     and SOAP calls, `eval` with obfuscation), checked after decoding hex and octal strings.
     Attachments are judged by content: programs, other PDFs and Office files are scanned, and
     anything binary or HTML is blocked. Data after the last `%%EOF` is checked.
   - *Images (jpg, png, webp, heic):* no server or browser markup (`<?php`, `<script`, …)
     anywhere, and no ZIP, PDF, archive, program or web page hidden after the image's own end.
5. *What people see.* `uploadScan` (`src/components/upload/upload-scan.tsx`), drawn once by
   `UploadScanHost` in the root layout, shows a small card at the bottom of the screen: the
   page's lines fill while the file uploads, a beam sweeps it while the server checks and scans
   it, and a shield marks it "Scanned: no threats found". The scan itself takes milliseconds, so
   the scanning step stays on screen for at least 1.1 seconds; it is shown only while the finish
   step (which runs the scan) is actually in progress or has just returned. A refused file, for
   any reason (a threat, the wrong type, too large, a dropped connection), opens a centred dialog
   naming the file and the reason, and for a threat what to do about it. A batch lists every
   refused file in one dialog. Used by the library upload, "Save as PDF", record documents and
   bulk upload, the customer upload link, expense receipts, job applications (which report the
   moment the résumé has been sent, so scanning is shown only while the server checks it), files
   sent in a conversation, and files and pictures attached to an email (new email, reply,
   signature). An email attachment is checked and scanned as soon as it is attached
   (`checkComposeUpload`), not only on Send, so the writer learns at once; Send checks it again. The words come from the scanner through
   `src/lib/upload-problem.ts`, so the dialog and the server never disagree.
6. *Calibration.* Real government forms carry form script and XFA attachments, and a first
   version that blocked all script blocked three of four (an Australian immigration form and two
   US tax forms). The rule above passes all four, and 1,407 real files (PDFs, Word, Excel,
   PowerPoint, photos and screenshots, plus files exported by our editor) scanned as safe, none
   slower than 300 ms.

**Why not an antivirus service.** Signature antivirus needs either a running server (ClamAV,
which the owner does not want to host) or sending every customer file to a third party, which
would disclose passports and transcripts to another company and needs the owner's approval and a
privacy review. Office and PDF attacks against the person opening the file are almost all
structural (macros, embedded objects, external links, PDF actions and exploit script), which a
structural check can find without seeing the file elsewhere.

**Limits (say these plainly).**
- It is not signature antivirus. It does not recognise a known virus by its fingerprint, and a new
  exploit in a parser (an image or font decoder bug) may not be caught.
- An encrypted PDF's streams cannot be read without its password, so only its dictionaries are
  checked. Password-protected Office files are refused outright (they are not ordinary ZIP
  files, and nothing inside them can be checked).
- PDF form script is allowed unless it matches the attack patterns, because ordinary forms need it.
- Images are not re-encoded.

**Consequences.** A file that was accepted before may now be refused; the message says what to
remove. Adding a new upload path means calling `refuseUnsafeUpload` (or `scanFile`) before the
file is recorded, and tests cover each area. An external antivirus can be added later behind
`refuseUnsafeUpload` once the owner approves it.

## ADR-110 — Deleted documents go to a Bin for 30 days, with a record of who deleted what

**Status.** Accepted (2026-12-16). Owner's request: a log of who deleted which document and when,
nobody able to open a deleted document, and a Bin with a way back for 30 days, after which
documents are removed for good automatically.

**Context.** Deleting a library document only hid it (`deleted_at`). The audit row named the
person and the time but not the file, its files stayed in storage indefinitely, and there was no
way back.

**Decision.**
1. *Into the Bin.* "Delete" (`files.manage`, after a confirmation that explains the Bin) moves a
   document to the Bin. The guard trigger stamps `deleted_at = now()` and `deleted_by =
   auth.uid()` itself, so neither the 30 days nor the record of who did it can be set from a
   request. An audit row `delete` (`bin: 'moved'`) is written in the same transaction.
2. *Nobody opens it.* Every read, download, editor and version path already requires a live
   document, so a document in the Bin cannot be opened, downloaded, edited or renamed, and the
   database refuses any change to it but a restore. Its name and who deleted it are readable only
   with `files.manage`, in RLS as well as in the queries.
3. *The Bin page* (`/documents/bin`, `files.manage`) lists, newest first, each document's name,
   type, size, folder, who deleted it, when (in the business's time zone), and how many days are
   left. "Restore" brings it back as it was (`restore` audit row), while the 30 days last; the
   database checks the window too. A second view, "Removed for good", keeps the record of
   documents whose files are gone: name, who deleted it, when, and when it was removed.
4. *Removed for good.* A daily sweep (`/api/cron/document-bin`, 15:40 UTC, `CRON_SECRET`) takes
   documents binned 30 days or more ago by the database's clock. `app.library_bin_purge` marks each
   `purged_at` and returns its files; a system audit row is written in the same transaction; the
   files are removed from storage after the commit, so a failed step never leaves a live record
   without its files. The row stays, without files, as the deletion record. Nothing can bring it
   back.
5. *Signed documents.* A signature request pins the original it sent (ADR-094: "whatever happens
   to the library document afterwards"). The sweep keeps a file any signature request names, so a
   signed record and its certificate never lose their basis. That file is not reachable from the
   library or the Bin.
6. *Documents deleted before this change* enter the Bin with their real deletion time and no
   recorded person (shown as "someone (before the Bin kept names)"). At release, production had
   one such document, deleted within the last 30 days.

**Why the row is kept.** The owner asked for a lasting record of what was deleted. Keeping the
row (name and metadata only, no content) inside the business's own data, under RLS, gives that
record without keeping the file. Putting file names into `audit_logs` instead would spread
possibly personal names into a log read with a different permission.

**Consequences.** One more daily cron. Deleting is no longer the end of a file: storage holds it
for up to 30 days more. A "Delete forever now" and "Empty Bin" were not requested and are not
offered, so every deletion can be undone for 30 days. Record documents (contacts' checklists,
ADR-106) keep their own rules and are not part of this Bin.

## ADR-111 — A production build waits for its migration before it goes live

**Context.** ADR-075 migrates production from CI after every check passes, while Vercel builds
`main` from its Git integration on its own clock. On 16 December 2026 the release of migration
`0110` went live about five minutes before CI applied it, and requests failed in between. Every
release with a migration had the same race; ADR-075 only asked migrations to tolerate it.

**Decision.** The production build command (`vercel.json`) first runs
`scripts/await-migrations.mjs`. On a build with `VERCEL_ENV=production` it reads the newest entry
of `drizzle/meta/_journal.json` and checks, read-only and every 20 seconds, whether
`drizzle.__drizzle_migrations` already holds it (the same test Drizzle uses). It builds once the
migration is there. After 35 minutes (`MIGRATION_WAIT_MINUTES`) without it, because CI failed or
is held for approval, the build fails and the version already live keeps serving; a redeploy
after the migration ships it. Preview and local builds do not wait.

**Why this way.** It needs no new secret, token or service and no change in either dashboard.
Vercel's Deployment Checks could hold the promotion instead, but they are set up in the dashboard,
outside the repository's history. Deploying from CI with the Vercel CLI would need a Vercel token
in GitHub.

**Consequences.**
- New code no longer meets an older database. Code already live still meets the newer database
  for the minutes of the build, so migrations keep to expand-then-contract (ADR-075,
  `rules/database.md`).
- A release with a migration takes about as long as CI (10–15 minutes) to go live. While a build
  waits it holds a build slot, so another project's build in the same Vercel team can queue
  behind it.
- The build reads `DATABASE_URL` once every 20 seconds while it waits. It prints no connection
  details.

## ADR-112 — MeroAI in Documents: ask about a document, and write into it

**Status.** Accepted (2026-12-18). Builds on ADR-074 (Gemini only), ADR-092 (MeroAI in Email) and
ADR-108 (the browser editor).

**Context.** The owner asked, on 17 December 2026, for MeroAI in the Documents area, in two ways:
- for an uploaded document, an "Ask MeroAI" button that reads, understands and analyses it, and
  summarises it or answers questions about it;
- for a new, blank Word, Excel or PowerPoint document, a side window to chat in. Asked, for
  example, to "write a letter to all staff thanking them for their hard work", MeroAI writes it
  with the business's details, and the words go straight onto the page.

**Decision.**
1. *Where.* The editor page (`/documents/[id]/edit`) has an "Ask MeroAI" button. It opens a panel
   beside the document (`MeroAIDocumentPanel`). The button shows on a tablet or computer when the
   person has `ai.use` and a Gemini key is set. Each message goes to
   `askDocumentWithMeroAIAction` → `askDocumentWithMeroAI` (`src/modules/ai/meroai-documents.ts`).
   That needs `ai.use` and `files.view`, applies the usual MeroAI limits (`enforceLimits`), and
   looks the document up as the person under RLS. A document of another business, or one in the
   Bin, is not found.
2. *Reading.*
   - Word, Excel and PowerPoint are read in the editor, as they are on screen, unsaved changes
     included: Word's full text with its tables, each slide's text, and each sheet's filled
     cells. The page sends that text, capped at 400,000 characters and marked when cut, with the
     message. The server never trusts it as more than words about a document the person can open.
   - A PDF is read on the server: its stored bytes (at most 12 MB) go to Gemini inline.
     `readDocumentForMeroAI` audits that read as a download (`via: 'meroai'`).
   - The document reaches the model only inside a `dataBlock` fence, with `DATA_RULE`. Words in a
     document never become instructions.
3. *Business details.* The model gets the business's name, legal name, ABN (or business number),
   and the address, phone, email and website from Settings, leaving out what is empty. It also
   gets the writer's name and role and today's date in the business's timezone. Missing details
   become placeholders such as `[date]`; the model is told never to invent them.
4. *Writing.* The model answers `{ reply, write }`. `write` is kept only when:
   - the document is not a PDF;
   - the person has `files.edit`;
   - it is for the open document's own kind (`checkedWrite`).

   It is then cut down to plain content:
   - Word: headings, paragraphs (left, centre or right), bullet and numbered lists, and tables.
     The only inline markup is `**bold**`.
   - Excel: rows of plain values, at most 720 cells, starting at the next free row of the open
     sheet (`nextCell`, two rows below the last filled one).
   - PowerPoint: slides of a title and up to 12 lines.

   Control characters are removed. The panel then writes the result into the open document at
   once, with no extra approval step: the person asked for it, sees it on the page, and can take
   it out with one Undo (Ctrl+Z). Nothing is saved until the editor's usual autosave or Save,
   which makes a version as any edit does (ADR-108).
5. *The bridge.* The page talks to the editor's frame only by `postMessage`, as ADR-108 set out.
   `editor-host/build.mjs` adds a fourth file of our own, `meroidea-bridge.js`, beside the
   unmodified editor. It answers three messages: `meroidea:read`, `meroidea:insert` and
   `meroidea:fit-width`.
   - It accepts them only from the embedding page's window and origin, and only if that origin
     is in `EDITOR_ALLOWED_PARENTS`. It replies only to that origin.
   - It refuses a document opened to view only.
   - It waits for the open document to be ready (up to 20 seconds) before reading or writing.
   - Word: it builds the HTML itself from the blocks, escaping every character, so a write can
     never carry a link, picture, style or script. It pastes as one Undo step, refuses to replace
     selected text unless the model asked to (`replaceSelection`), and checks the text arrived.
   - Excel: cells are written one by one. A value becomes a formula only if it is a number or on
     an allow-list (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT` of a range, and arithmetic between
     cells and numbers). Any other value starting with `=` is written as text with a leading
     space, so `=WEBSERVICE(…)` or `=HYPERLINK(…)` never runs. Dates stay text.
   - PowerPoint: slides are appended. A blank deck's empty first slide is removed once the new
     slides are in.
   - It uses the upstream editor's own tool registry, found by its exported tool names. The build
     fails if exactly one such module is not found, so an upgrade cannot silently break the bridge.
6. *Zoom.* While the panel is open, a Word page at 100% is wider than the space left, so it is
   fitted to the width (never made larger) and put back when the panel closes.
7. *Audit.* Each answer writes an `ai_assist` row on the document with
   `surface: 'documents'`, `ask` or `write`, the format, the model, the length read, whether it
   was cut, and how many blocks, rows or slides were written. It never holds the document, the
   message or the answer.

**Why this way.**
- *Reading in the editor.* It is the only way to read what is on screen, including unsaved
  changes. A server-side reader for Office files would need a new dependency and would see only
  the last saved version.
- *Gemini stays on our server.* The editor keeps `connect-src 'self'`; its own AI stays off. The
  editor never talks to Gemini.
- *Writing at once, with Undo.* ADR-092 shows a draft for approval because an email leaves the
  business. Here the writing stays in a document only the business sees, and the editor's Undo
  and version history already protect it. A second approval step would be slower than reading
  the page.
- *No HTML from the model.* Escaping in the bridge, and Zod before that, keep the model's words
  as words, as `emailDocSchema` does in Email.

**Consequences.**
- `editor.meroidea.com` must be redeployed with the bridge before the button works for Word, Excel
  and PowerPoint. Until then a question about one waits 30 seconds and the panel says "The editor
  did not answer."; PDFs, read on the server, work regardless.
- Reading a Word document sees text and tables, not pictures, charts or comments. A PDF is read
  by Gemini whole, pictures included, within its 12 MB cap. For a very long Office document only
  its beginning is sent, and the model is told so.
- A spreadsheet formula outside the allow-list is written as text. A person can still type any
  formula themselves.
- Upgrading the editor means re-running the bridge's browser checks (Word, Excel and PowerPoint
  read and write, the formula rules, the view-only refusal and Undo), as ADR-108 asks for its
  other checks.

**Amendment (2026-12-18) — answers worth reading, and writing that does what was asked.** The
owner tested it and found the answers generic and short, the summaries thin, and one false claim:
asked to make an essay "at least 2000 words", MeroAI said it had expanded it while nothing changed.
The production audit rows confirmed it: the request was recorded as an `ask` that wrote 0 blocks,
and the essay before it was 4 blocks (about 230 words). The causes:
- there was no way to replace the whole document, only to insert at the cursor or over a
  selection, so a request to lengthen or rewrite had nowhere to go;
- the reply was the model's own words, so it could describe a change that never happened;
- long writing was squeezed into JSON fields (an array of blocks), where models write short;
  nothing checked a requested length;
- the instructions asked for "plain sentences" and one short sentence about writing, with light
  thinking, and the panel showed only paragraphs and bullets.

What changed:
1. *Two steps.* A short structured call decides what is wanted: `answer` or `write`; for Word, the
   `placement` (`cursor`, `selection`, `document` to replace everything, or `end` to add after the
   existing text); the length asked for (`minWords`); and a self-contained restatement of the task.
   A PDF, or a person who may only view, skips it and only gets answers. Then the answer, or the
   Word writing, is written as plain Markdown text, thinking at `medium`; spreadsheet rows and
   slides stay structured.
2. *Length is checked.* Word writing shorter than `minWords` is sent back with its own draft and
   its word count to be developed, at most twice, within the time left. A pass that fails keeps
   the draft. If it is still short, the person is told by how much.
3. *What was written is counted, not claimed.* The panel's line ("replaces the whole document ·
   2,140 words") and the reply for writing are built from the checked blocks. If no usable writing
   came back, the person is told nothing changed (audited as `write_failed`). An answer that says
   it changed the document gets a note that it did not.
4. *Markdown to blocks.* `src/modules/ai/markdown-blocks.ts` turns Markdown into the same plain
   blocks as before (headings, paragraphs with line breaks, lists, tables, `**bold**` only); links
   become their words, and pictures and HTML disappear. The panel shows answers through it as
   React elements, never as HTML.
5. *The bridge.* `meroidea-bridge.js` takes `placement`: `document` selects everything first, so
   the paste replaces it as one Undo step; `end` moves to the end on a new line. A document read
   only in part is never rewritten whole.
6. *Time.* The edit page allows its server action 300 seconds (`maxDuration`); each model call is
   given only what is left of 270, and the fast model standing in gets the same, not 15 seconds.
   The audit row names the model that actually answered, the placement, the words, `minWords` and
   the passes.

Checked in the real editor with a stand-in model: an essay asked for at 800 words came back short
on the first draft and was lengthened to 895; "make it at least 1500 words" replaced the essay
without a second copy; a conclusion went after the text; a selected title was replaced alone; a
summary showed headings, a list and a table in the panel; and one Ctrl+Z undid a whole rewrite.
The quality of a real model's writing can only be judged with the real model, in production.

## ADR-113 — Each business's own sign-in page, its branding, seat limits and a setup checklist

**Status.** Accepted (2026-12-18). Delivers milestones 4 and 5 (roadmap), building on ADR-029
(platform owner onboarding), ADR-031 (staff logins) and ADR-047 (business identity).

**Context.** Staff of every business signed in on Meroidea's own `/login` and saw Meroidea's
colours. A business had no logo, no colour and no address of its own; the platform owner had no
way to cap how many logins a business has. The owner chose, on 18 December 2026:
- the address: a path now (`crm.meroidea.com/w/{slug}`, no DNS change), a subdomain later.
  `meroidea.com` DNS is at GoDaddy and `meroidea.app` is not registered;
- seats: an optional limit the platform owner sets per business; blank is unlimited.

**Decision.**
1. *The front door.* `/w/{slug}` shows the business's logo, name and colour, a sign-in form and
   "Forgot password" (`/w/{slug}/forgot-password`), with "Powered by Meroidea" and `noindex`.
   `src/modules/settings/public.ts` (allowed `adminDb`) resolves the slug: shape checked, only an
   open business (`isTenantOpen`). An unknown, suspended or not-yet-accepted business gets the same
   plain "Sign in" page, and its logo the same 404, so the page reveals nothing.
2. *Which business opens.* Signing in from a door sets the active-business cookie to that
   business. `getTenantContext` already honours it only for a member, so the door cannot open a
   business the person does not belong to. A signed-in member of that business is sent to the
   dashboard. Signing out returns to the business's door (a support seat returns to `/login`).
   The reset email from a door is branded only when the address is an active, non-support member
   of that business (`frontDoorBrandFor`); the reply on screen is the same either way.
3. *Logo.* Uploaded in Settings → Workspace → "Branding and sign-in page" (`settings.manage`):
   PNG, JPEG or WebP, detected from the leading bytes, at most 1 MB and 4096 px a side, then the
   threat scan (ADR-109). SVG is never accepted: it can carry script. It is stored in the private
   `branding` bucket at a server-chosen `{tenant}/logo-{32 random hex}.{ext}`; a database check
   (`tenants_logo_path_own`) refuses any other path. The old file is removed after the new one is
   saved, the new one if saving fails. `/api/brand/{slug}/logo` serves it for an open business
   only, re-detecting the type, with `nosniff`; a link carrying the current version (`?v=`, from
   the random name) is cached for a day, anything else for five minutes.
4. *Colour.* A six-digit hex, checked in Zod and in the database. It becomes the workspace's
   `--primary`, `--ring` and sidebar accent only when it reaches 4.5:1 against white (WCAG AA for
   text); a lighter colour still marks the logo initial and emails, and Settings says why it is
   not used for buttons. Text on the colour is whichever of white and near-black contrasts more.
5. *Emails.* Staff emails (adding a person, password links, forgot password from a door, the
   login made at hire) carry the business's colour, its logo when there is one and its sign-in
   address. The logo URL in an email must be https on the app's own host under
   `/api/brand/<slug>/logo` (`safeLogoUrl`). Other business emails keep the colour only, for now.
6. *Seats.* `tenants.seat_limit` (null or 1–10000) is set only in the platform console, audited
   with before and after. Active and invited memberships count; support seats never do. The
   service checks before creating a login, reactivating, or making the login chosen at hire
   (recorded as `no_seats`); the `tenant_memberships_seats` trigger checks again under an advisory
   lock per business, so two admins adding the last seat at once cannot both succeed. Team shows
   "X of Y seats used".
7. *Setup checklist.* The admin (`settings.manage`, not a support seat) sees "Set up {business}"
   on the dashboard: logo or colour, contact details, trading hours (with the roster feature
   only) and adding a second person, each linking to its place in Settings. It hides itself when
   all are done, or when the admin hides it (`onboarding.checklistHiddenAt`). A "your team has
   signed in" step was left out: nothing records when a member last signed in.
8. *Database.* Migration 0113 adds `seat_limit`; 0114 adds the checks, grants sessions update
   on `logo_path`, `primary_color` and `onboarding` only (still under `settings.manage`), creates
   the bucket and the trigger.

**Not done.** `{slug}.meroidea.com` subdomains (wildcard DNS and certificate, `proxy.ts`
resolving the host, `/w/{slug}` kept as an alias) and custom domains; the logo on payslips,
invoices and other business emails; removing "Powered by Meroidea"; a list of pending logins
with resend and revoke.

**Consequences.** A business looks like itself from the sign-in page onwards, and the platform
owner can sell a number of seats. The door is public but says nothing about a business that is
not open. The site-wide security headers in `next.config.ts` also apply to the logo route.

## ADR-114 — Automations: when something happens, do the follow-up

**Status.** Accepted (2026-12-18). Phase 1 of the owner's four-phase expansion (workflow
automation). Builds on ADR-038 (feature switches), ADR-058 (stale opportunity notices) and the
purchasing module.

**Context.** The owner asked for cross-module rules: when an opportunity is won, start a project
with its tasks and tell people; when stock runs low, draft a purchase order for its supplier; when
an opportunity goes quiet, give its owner a follow-up task. The rules had to be free to run (no
Zapier, no paid scheduler), keep businesses apart, respect roles and be audited. The stack forbids
queues and Redis (CLAUDE.md), and Vercel Hobby runs crons at most once a day.

**Decision.**
1. *Tables.* `automations` (one rule: its trigger, its conditions as JSON checked by Zod, on/off,
   `run_as_user_id`), `automation_actions` (its ordered steps), `automation_events` (what happened,
   an outbox) and `automation_runs` (the log: one row per rule per event, each step's result in our
   own words). A rule has exactly one trigger, so there is no separate triggers table. All four have
   RLS that needs `automations.manage`; sessions can read events and runs, never write them.
2. *Triggers.* `opportunity.stage_changed` (pipeline, the stage entered, or any open/won/lost stage),
   `opportunity.stale` (pipeline and stage; "quiet" is the stage's own `stale_after_days`, as the
   ADR-058 notice) and `inventory.low_stock` (category). A rule is offered only while its feature
   (`crm`, `inventory`) is on.
3. *Events cannot be forged.* They are written only by `security definer` database triggers
   (`opportunities_automation_stage`, `inventory_items_automation_low`) and by
   `app.automation_emit_stale`, ungranted and called only by the runner. Every path that changes a
   stage or stock (a move, an approval, an item, a movement) is caught, whoever made it. An event is
   recorded only when the business has a live rule for that trigger, carries ids only, and has a
   dedupe key: stage moves by stage and entry time, low stock once per crossing of the reorder level
   (not on every movement while it stays low), quiet opportunities once per quiet spell.
4. *Steps.* `create_task` (to the record's owner, the run-as person or someone chosen),
   `create_project` (one live project per opportunity, linked by the new `projects.opportunity_id`;
   its tasks are the entered stage's checklist when asked, then the rule's own list, at most 30),
   `notify` (the owner, chosen people or everyone in a role; optional email that only says
   something is waiting) and `draft_purchase_order`. `{name}` and `{stage}` are filled from the
   record. People who get a task or notice see the record's name, and the editor says so.
5. *Run as a person, through the services.* Saving or switching on a rule makes the person doing it
   `run_as_user_id`; RLS's `with check` requires it to be `auth.uid()`, so nobody can make a rule
   act as someone else. At run time the runner builds that person's context with
   `loadTenantContext` and calls the module services (`createTask`, `startProjectForOpportunity`,
   `sendNotices`, `draftReorder`), which check permissions, scope, RLS and write the audit rows as
   usual. A step the person may not do (or a feature that is off, or a deactivated person) fails
   or is skipped and is logged, and nothing is written for it.
6. *No queue.* Events are processed (a) right after any Server Action that succeeded, with
   `after()` from `next/server`, when that business has something waiting; (b) at most every 15
   minutes per business while it is in use (`sweepIfDue`, which also emits quiet events); and (c)
   by the daily cron `/api/cron/lead-alerts`, which emits quiet events for every business with such
   a rule. Events are claimed with `for update skip locked` and a 10-minute claim, tried at most 5
   times; the unique `(automation_id, event_id)` run row is the claim for each rule, so a rule runs
   once per event however many runners overlap, and notices carry dedupe keys. Phase-1 steps never
   change a stage or stock, so a rule cannot set off itself. Runs and events are kept 90 days.
7. *Low stock and draft orders.* Stock items gain `reorder_quantity` and `supplier_item_id` (a
   composite foreign key to a price-list line; only someone with `purchasing.manage` can set it).
   `draft_purchase_order` adds the item at its reorder quantity to the supplier's one open draft
   (the new `draft` status), skipping a line already on it; nothing is sent. A person sends a draft
   from its order page with a delivery date the supplier's schedule allows (`sendDraftOrder`), or
   discards it. Resending refuses drafts.
8. *Permission.* New `automations.manage` (not scoped, family `automations` mapped to no feature),
   granted to Admin and Manager. Managers lack `settings.manage`, so the editor is its own page,
   `/settings/automations`, linked from Settings and the Admin menu.
9. *Database.* Migration 0115 (generated) adds the tables, columns and the `draft` enum value; 0116
   adds RLS, grants, triggers, functions and the grants to existing Admin and Manager roles. It
   never uses the `'draft'` literal, because a new enum value cannot be used in the transaction
   that adds it.

**Not done.** Steps that change records (stage moves, field updates), delays ("three days after"),
webhooks out, more triggers (new lead, invoice overdue, ticket SLA), and a test run on a chosen
record. More triggers and steps fit the same tables.

**Consequences.** Businesses get follow-up done for them at no running cost. Work still happens
under a real person's permissions and in the audit log; a rule only ever acts on what really
happened. Processing can lag by up to 15 minutes when nobody is using the app, and by up to a day
for quiet opportunities when nobody signs in.

## ADR-115 — The command bar (⌘K), MeroAI tasks and stage moves, and task extraction in every inbox

**Status.** Accepted (2026-12-18). Phase 2 of the owner's four-phase expansion. Builds on ADR-074
(MeroAI: tools prepare, people approve), ADR-092 (MeroAI in Email) and ADR-107 (the launcher).

**Context.** The owner asked for a fast keyboard command bar that searches contacts, organisations,
opportunities, projects, tasks and staff with the database itself (no paid search engine), with
quick actions; for MeroAI to carry out CRM changes from plain words ("create a task to call John
tomorrow", "move the deal to Proposal", "summarise overdue tasks") behind a confirmation card; and
for a "Summarise & extract tasks" button on Email and Social inbox threads that pre-fills tasks.
Everything had to stay free, keep businesses apart and respect roles.

**Decision.**
1. *Search runs through each module's own queries.* `searchEverything` (`src/modules/search`) calls
   `searchContactOptions`, `searchOrganizationOptions`, `searchOpportunityOptions`,
   `searchProjectOptions`, `searchTaskOptions` and `searchStaffOptions` in parallel, at most five
   hits each. Each keeps its permission, record scope (`scopeFilter`), soft-delete filter and RLS,
   so a person finds exactly what the matching list would show them. A kind whose permission is
   missing (or whose feature is off) is not searched. Staff need `employees.manage`. Matching is
   `ILIKE` with `likePattern`; migration 0117 adds trigram GIN indexes on opportunity names, task
   titles, project names and project task titles (contacts and organisations already had them).
2. *What the bar shows.* Names only: never a contact's email or phone, since the bar may be open on
   a shared screen. Links carry record ids only; a task without a record links to `/tasks`, never
   its title in the address. The search action is `authedAction` with `readOnly: true`, a new
   option that skips the automations after-step (ADR-114) for reads.
3. *The bar itself.* A client dialog in the header (`CommandBar`), opened by its button or
   Ctrl+K / ⌘K, with combobox/listbox roles and arrow keys. No `cmdk` dependency. Quick actions
   are filtered by permission: New task (opens `TaskDraftForm` in the bar, or "New task: “…”" with
   the typed words as its title), new contact, opportunity, organisation, invoice and purchase
   order. "Go to" lists the sidebar's pages, filtered as the sidebar is. "Ask MeroAI" hands the
   words to the MeroAI panel (a window event), where they run as if typed there.
4. *Three new MeroAI tools.* `create_task` (`tasks.manage`): finds the opportunity, contact and
   assignee by name through the scoped queries; a colleague only if the person may assign others
   (`listTaskAssignees`). `move_opportunity_stage` (`opportunities.edit`): finds the opportunity and
   the stage (exact, prefix, part, or the won/lost category; several matches are asked about, never
   guessed), refuses one outside the person's edit scope with the same answer as "not found", and
   offers the lost reasons for a lost stage. `review_tasks` (`tasks.view`): lists overdue, today's,
   this week's or all open tasks, the person's own or (scope allowing) everyone's, with a summary
   counted in code (counts, high priority, the oldest, undated, who holds most); no model call
   writes the numbers.
5. *Confirmation cards.* The first two return previews only. The card's button runs
   `approveTaskDraftAction` / `approveStageMoveAction` (needing `tasks.manage` /
   `opportunities.edit`), which call `createTask` / `moveStage`, so assignment rules, required
   fields, document gates, stage approvals and the lost reason apply exactly as on the board, and
   write an `ai_approve` audit row. The task card is an editable form; the stage card asks for the
   lost reason and says when a manager's approval will be requested. Marking a reviewed task done is
   each row's own click through `completeTaskAction`.
6. *Summaries in every inbox.* `summariseThreadWithMeroAI` and `askThreadWithMeroAI` now read chat
   and social conversations too (`threadForModel` with `anyChannel`), with the same rules: messages
   inside `dataBlock` fences, no private notes, no email addresses, `ai_assist` audit rows with ids
   and counts (`surface: 'inbox'` for chats). Drafting replies with MeroAI stays email-only. The
   Social inbox's conversation page gains the MeroAI panel with "Summarise & extract tasks".
   Follow-ups now carry a type and priority (a made-up value falls back to the default), and each
   opens a pre-filled `TaskDraftForm` (title, due date, type, priority, assignee) instead of being
   created in one click.

**Not done.** Deleting through MeroAI (the spec's "write/delete" is covered by confirmation for
every write; no delete tool was added), searching inside notes, emails or documents, and
Postgres full-text ranking (`tsvector`) across kinds; trigram `ILIKE` is enough at this size.

**Consequences.** Search costs nothing beyond the database and cannot reach past a person's scope.
MeroAI can now change tasks and stages, but only by the person's own click on a card, through the
same services as the screens. Chat threads get the same summaries as email.

## ADR-116 — Quotes, the client portal and the staff kiosk

**Status.** Accepted (2026-12-19). Phase 3 of the owner's four-phase expansion. Builds on ADR-061
(invoices), ADR-106 §16 (customer upload links), ADR-033 (clock-in location) and ADR-038 (feature
switches).

**Context.** The owner asked for a private link that lets a customer follow their opportunity or
project, review and approve quotes and upload requested documents without an account, at no cost;
and for a mobile view where frontline staff clock in and out, see their next shifts, ask for time
off and find their training. Meroidea had no quotes, so the owner chose to build them now: in the
invoices area, linked to a contact and an opportunity, accepted or declined by the customer in the
portal, and turned into an invoice by staff in one click. The staff view is each person's own
phone, signed in as themselves (not a shared tablet).

**Decision.**
1. *Quotes* (`src/modules/quotes`, tables `quotes` and `quote_lines`, migrations 0118–0120).
   Numbered Q-0001 per business under an advisory lock, lines and totals computed in SQL exactly as
   invoices are (`line-preview.ts` is shared by both editors). A quote belongs to a contact and
   optionally one of that contact's opportunities (another person's opportunity is refused). It is
   `draft → sent → accepted | declined`, or `sent → withdrawn`; only a draft can be edited or have
   lines; only a draft, declined or withdrawn quote can be removed. `quotes.view` and
   `quotes.manage` are scoped (own, team, all) through the owner and `scopeFilter`; a quote
   outside the person's scope is "not found". Quotes belong to the `invoices` feature.
2. *Only the customer decides.* No signed-in person can mark a quote accepted or declined: the
   decision columns are not granted to sessions, and `app.quotes_guard` refuses any status change
   other than draft→sent and sent→withdrawn, any edit of a sent quote, an invoice link on anything
   but an accepted quote, and removing a sent or accepted quote. A business without the client
   portal can still email a quote or mark it sent, but has to record the customer's answer outside
   Meroidea (for example as a note) and cannot turn it into an invoice. This is deliberate: an
   "accepted" in the database always means the customer clicked it.
3. *Turning a quote into an invoice* needs `quotes.manage` and `invoices.manage`. It calls the
   invoices service's `writeInvoice` in the same transaction (so the invoice is numbered,
   totalled, posted and audited as any other), copies the lines, sets a due date from the
   default payment days, and links the quote to it once.
4. *Portal links are random tokens, not signed JWTs.* `createLinkToken` makes 256 random bits; only
   their SHA-256 is stored (`portal_links.token_hash`, never granted to sessions). Reasons: a link
   can be closed at once (`revoked_at`), there is no signing key to leak or rotate, and the same
   pattern already protects upload, signing, review and agreement links. A link names a contact
   and optionally one opportunity, lasts 1–90 days (the policy allows at most 91), and is created
   with `portal.share`, in the sender's own name, emailed (saved and committed first, then
   `app.mark_portal_link_emailed`) or shown once to copy. Sending a quote by email with
   `portal.share` makes a link that lasts until seven days after the quote's valid-until date, and
   closes it again if the email fails.
5. *The portal page* (`/portal/[token]`, `src/modules/portal/public.ts`, the only portal code that
   may use `adminDb`) starts from the token's hash and never takes a business, contact, quote or
   request id from the visitor without checking it against that link. It serves a link only while
   it is not revoked or expired, the business is open with `crm` and `client_portal` on, the person
   is not removed or erased, and the opportunity it names is not removed. It shows the business's
   name and branding, the customer's first name, their open or won opportunities as "step n of m"
   among active open stages (never amounts, notes, owners or lost ones), projects (when the feature
   is on) as tasks done of total (never task titles), quotes that were sent, accepted or declined,
   with their lines (when `invoices` is on), and live document requests. A link for one
   opportunity shows only that opportunity, its projects, and quotes for it or for no opportunity. The page sends no referrer,
   is `noindex`, and `/portal/*` stays out of the request log.
6. *Answering a quote* (`decideQuote`): honeypot, at most 20 answers a link and 30 a sender an hour
   (`enforceRateLimit`), the link re-checked and the quote locked in one transaction; a draft or
   withdrawn quote is "not found", an answered or expired one a conflict. It records the typed
   name, the time and an optional reason for declining, writes an activity, an audit row with
   `actor_type = 'customer_portal'` (the link and contact ids, never the name or reason), and a
   `quote_decided` notice to the quote's owner (email says only that a customer answered).
7. *Uploads in the portal* reuse the upload link's checks (ADR-106 §16): only into a live document
   request of that same person, the item checked against the request's own items, path, size,
   leading bytes and threat scan, audited as `customer_portal`.
8. *Merging and erasure.* `app.merge_contact_portal` moves quotes and links to the kept person;
   `app.erase_contact_portal` closes their links, replaces their name with "Erased", clears the
   address, decision name and reason, and withdraws an open quote. Amounts stay: they are the
   business's own record of what it offered.
9. *The staff kiosk* (`/kiosk`, "My shift"): one mobile-first page for the signed-in person, with
   clock in and out (the existing timesheets service and its location rule, ADR-033), the next
   published shifts (`listMyUpcomingShifts`), leave balances and requests, and assigned training
   still to finish. Each section needs its own permission (`timesheets.clock`, `rosters.view`,
   `timeoff.request`, `training.learn`) and feature; with none of them the page is "not found".
   It adds no table and no new permission: it only gathers existing self-service screens.
10. *Frontline staff land on it.* `isFrontlineOnly` is true when every permission a person holds
   (after feature filtering) is self-service (the four above plus `expenses.submit`,
   `concerns.raise`, `ai.use`, `portal.share`) and at least one kiosk permission is among them;
   such a person is sent from `/dashboard` to `/kiosk`. The default Admin, Manager and Staff roles
   are never redirected; a business that wants it gives frontline people a narrower role.
11. *Feature and permissions.* New feature `client_portal` (off by default; the platform owner
   switches it on). `quotes.*` map to `invoices`, `portal.*` to `client_portal`, in
   `src/lib/features.ts` and `app.permission_feature`; each table has its restrictive
   `feature_switch` policy. Existing businesses get Admin all, Manager team and Staff own on
   quotes, and `portal.share` for all three.

**Not done.** Customers signing a quote with the e-signature flow (ADR-094), deposits or payment
from the portal, comments or messages in the portal, a customer choosing optional lines, quote
templates and PDF downloads, a shared kiosk tablet with PINs, and swapping shifts from the kiosk.

**Consequences.** Customers see progress, answer quotes and send documents with no account and no
paid service, and every link can be closed at once. A quote marked accepted is always the
customer's own click. Frontline staff open one page on their phone for their day.

## ADR-117 — Mail sync, calendar feeds, webhooks, daily sales and duplicates

**Status.** Accepted (2026-12-20). Phase 4, the last of the owner's four-phase expansion. Builds on
ADR-064 and ADR-070 (the inbox and email), ADR-060 (bookkeeping), ADR-061 (invoices), ADR-114
(automations) and ADR-038 (feature switches).

**Context.** The owner asked for native integrations at no cost: a business's own mailbox in
Email, with replies threading on contact timelines; a calendar feed of My Day's tasks and shifts;
inbound webhooks for point-of-sale totals and accounting invoice status, and outbound JSON on CRM
events; and a "Find & merge duplicates" tool for people and organisations. No paid services
(no Zapier, no queue or cron service, no search engine). The owner approved three mail libraries
(`imapflow`, `mailparser`, `nodemailer`), mailbox checks "while in use + daily", and point-of-sale
days kept as a sales record and posted to the books when Bookkeeping is on.

**Decision.**
1. *Mailboxes* (`email_mailboxes`, `src/modules/social/mailbox-*.ts`). A business connects the
   address it already uses with its IMAP and SMTP servers and an app password. Only encrypted
   ports (IMAP 993 or 143 with STARTTLS, SMTP 465 or 587 with STARTTLS), TLS 1.2+, certificates
   checked. Both servers are signed in to before anything is saved; the password is sealed like any
   account token (`app.social_store_credentials`) and never shown again. Microsoft 365 OAuth is
   left for later; app passwords work with Google Workspace, Microsoft 365 (where allowed) and
   ordinary hosts. Checks are limited to ten an hour per person.
2. *Reading mail.* `syncMailbox` claims a mailbox (five-minute lease, at most every two minutes),
   reads INBOX by UID: on first connection or a UIDVALIDITY change, the last three days (at most
   50), then only newer UIDs, 50 per run. Each message is parsed with `mailparser` (25 MB cap),
   mail from the mailbox's own address is skipped, and it is stored through the same
   `storeReceivedEmail` as Resend's webhook, with the same per-sender limits, threading (Message-ID
   **and** the thread's customer) and attachment checks (type, leading bytes, threat scan).
   Mailbox threads are never reachable through Resend's inbound path, and the reverse.
3. *Trusting the sender.* A mailbox has no Resend verdict, so `senderVerified` reads only the
   topmost `Authentication-Results` header (the one the receiving server added) and trusts DMARC
   pass for the From domain, or DKIM pass with an aligned signing domain. Otherwise the sender is
   only offered as a match, never linked, as for Resend (ADR-070).
4. *When mail is read.* After any page in the app (`after()`, the business's own mailboxes due a
   check, 20 seconds at most), from "Check now" on the mailbox (`social.view`, 30 an hour per
   mailbox), and by the daily `/api/cron/integrations` run for businesses nobody opened. Only open
   businesses with the email channel on are read. The sync and the cron run may use `adminDb`
   (`mailbox-sync.ts`); a request first finds the mailbox as the person under RLS.
5. *Replying through the mailbox.* `checkReply` loads the mailbox and its password for a mailbox
   thread; `sendEmailReply` sends through its SMTP server with In-Reply-To and References, files
   read from our private bucket (paths checked when the email was prepared) and pictures as `cid:`
   parts. Compose, reply and Reply all work for a mailbox even when the platform's Resend email is
   not set up. The sent Message-ID is recorded only through
   `app.social_record_mailbox_message_id` (security definer, `social.reply`, the active business's
   own outbound message in a mailbox account, once, in the Message-ID shape), so sessions still
   never write `email_message_id`.
6. *Calendar feeds* (`calendar_feeds`, `/api/calendar/<token>.ics`). A person makes a private
   link (only its SHA-256 stored; a new one replaces the old) to their own dated tasks and
   published shifts, read as them through the ordinary queries. An unknown, revoked or replaced
   link, a person who left, or a closed business all get "not found"; 60 fetches an hour per link.
   The `.ics` is written by hand (`ical.ts`, RFC 5545 escaping and folding): no dependency.
   A support visit can neither make a link nor read one, and the button is not shown to it:
   a client's dates must not stay on our own phones after the visit.
   `robots.txt` must allow `/api/calendar/`: Google Calendar obeys it and otherwise refuses the
   address (fixed 2026-12-27).
7. *Inbound webhooks* (`webhook_keys`, `webhook_receipts`, `/api/webhooks/in/pos-sales` and
   `/invoice-status`). A key (`mwk_` and 256 random bits, only its hash stored, shown once) has a
   kind and acts as the person who last saved it (RLS keeps `created_by` the saver). A call is
   refused unless the key matches, is not revoked and is of that kind; 600 calls an hour per key,
   16 KB bodies, Zod-validated. It then runs as that person through the module services
   (`recordSaleFromSystem`, `applyInvoiceStatusFromSystem`), so permissions, RLS, features and the
   audit log apply. Each call is stored once per key and event id; a resend is "unchanged".
8. *Daily sales* (`daily_sales`, `/sales`, feature `daily_sales`). A day's takings (gross, tax,
   cash, card, other, transactions) typed in or sent by a point of sale. With Bookkeeping on and
   `books.record`, a day is posted as money in: the taxed part is worked back from the reported tax
   at the code's rate and the rest posted tax-free (`takings.ts`), so the books' tax matches the
   till. Correcting a posted day reverses its entry; `app.daily_sales_guard` refuses changing a
   posted day's amounts without that, and linking an entry without `books.record`.
9. *Outbound webhooks* (`webhook_endpoints`, `webhook_deliveries`). Security-definer triggers
   write events through `app.webhook_emit` for each active endpoint that wants them: contact
   created; opportunity created, moved, won or lost; task completed; quote accepted or declined;
   invoice sent, paid or void. Events carry ids only; the payload is read when it is sent, as the
   endpoint's saver, through the module queries (an opportunity's amount only with
   `opportunities.view_revenue`; a record they cannot see is sent as ids only). Bodies are signed
   `Meroidea-Signature: t=<seconds>,v1=<HMAC-SHA256 of "t.body">` with a per-endpoint secret
   (sealed, shown once). Deliveries are claimed `for update skip locked` with a two-minute lease and
   retried after 1, 5, 30, 120, 360 and 720 minutes; five abandoned in a row pause the endpoint.
   They are sent after each Server Action, after page loads and by the daily run: no queue.
10. *Only the public internet.* Endpoints and mail servers are host names only (never an address
   or a local name), https on port 443 for webhooks, and every connection resolves through
   `publicOnlyLookup` (`src/server/public-net.ts`), which refuses private, loopback, link-local,
   carrier-grade NAT, multicast and reserved ranges on the address actually used, so a name that
   turns private later (DNS rebinding) is still refused. Mail connections pin the checked address.
   Redirects are not followed; replies are read up to 4 KB and never stored.
11. *Find & merge duplicates* (`/contacts/duplicates`, `/organizations/duplicates`). Pairs
   matched by normalised email, phone (E.164), trigram name similarity above 0.6 and, for
   organisations, the website's domain, ranked by how they matched, among records the person may
   edit (scope on both sides). A pair can be marked "not the same" (`duplicate_dismissals`).
   Merging people uses the existing merge (ADR-051), now also moving inbox conversations and
   knowledge base reads; merging organisations (`organizations.merge`, new) moves people links,
   partners, opportunities, items, tickets and activities, then removes the duplicate, audited.
12. *Features and permissions.* New features `daily_sales` and `webhooks`; new permissions
   `sales.view`, `sales.record`, `webhooks.manage`, `organizations.merge`, mapped in
   `src/lib/features.ts` and `app.permission_feature`, each new table with its `feature_switch`
   policy. Admin gets all four; Managers get the sales permissions and `organizations.merge`.

**Not done.** Microsoft 365 or Google OAuth for mailboxes, IMAP IDLE (push), reading folders other
than INBOX, a two-way calendar, a public REST API (`/api/v1`), per-endpoint payload templates,
retries beyond 12 hours, and merging more than two records at once.

**Consequences.** A business answers customers from its own address inside Meroidea, staff see
their day in any calendar app, a till or accounting system can report in without a paid bridge,
and duplicate records can be cleaned up safely. Mail arrives within minutes while the app is in
use, and at least daily otherwise; that is the cost of having no paid scheduler. Every outside
address is held to the public internet.

## ADR-118 — Features as nine modules and their sub-modules

**Status:** Accepted (owner's request, 2026-12-20). Refines ADR-029 and ADR-038.

**Context.** The platform owner switched features per business, but some switches were too broad:
`crm` turned on contacts, leads, organisations, opportunities, the pipeline, checklists,
partners, reports and imports together; `purchasing` brought suppliers and orders; `staff` brought
hiring. The owner wants to choose, while onboarding or later, any sub-module of the nine modules
in the sidebar, e.g. only Documents under Work, without Projects or Tasks.

**Decision.**
1. *The catalogue is a tree* (`MODULES` in `src/lib/features.ts`): Sales, Communication, Work,
   Customer care, People, Stock, Finance, Insight and Admin tools, each with its sub-modules. The
   feature keys are the sub-modules (40). Dashboard, My Day, Settings and the Audit log are in
   every business and have no switch. My Day no longer needs `tasks.view`: without Tasks it shows
   the person's shifts and quiet deals, or a short note.
2. *Prerequisites.* A sub-module may need others (`requires`): Leads, Organisations,
   Opportunities, Checklists, Partners, Client portal, Quotes, Reports and Imports need Contacts;
   Pipeline needs Opportunities; Orders need Suppliers; Hiring needs Staff. Switching one on
   switches on what it needs (`withPrerequisites`, applied again by `setFeaturesSchema` on the
   server); switching one off switches off what needs it (`withoutDependents`). The console
   says which it added or removed.
3. *Old keys split.* `crm`, `purchasing` and `staff` became their sub-modules; permission families
   moved with them: contacts and activities → `contacts`; opportunities, revenue and products →
   `opportunities`; documents (checklists) → `checklists`; purchasing → `suppliers`; automations
   → `automations` (it rode on `crm` before). `contacts.import` alone maps to `imports`
   (`PERMISSION_FEATURE`, checked before the family map, and the same in `app.permission_feature`).
   Pipeline and Leads have no permission family of their own: the pages, settings tabs, web forms
   and public intake check the feature.
4. *Shared permissions.* Orders share `purchasing.manage` with Suppliers, and Hiring shares
   `employees.manage` with Staff, so the services also call `requireFeature(ctx, …)`
   (`src/server/context.ts`), the pages answer "not found", and the order tables carry their own
   `feature_switch` policy.
5. *Database* (migration 0124). Every business keeps its old keys and gains the sub-modules they
   covered, plus Quotes where it had Invoices and the CRM, and Automations; `app.permission_feature`
   matches the new map; the `feature_switch` policies were rebuilt per sub-module (contacts 11
   tables, leads 3, imports 1, organisations 2, opportunities 8, checklists 6, partners 1, quotes 2,
   suppliers 2, orders 2, automations 3), and the lead and document reminder sweeps check `leads`
   and `checklists`. The migration refuses to finish if any policy still names `crm` or
   `purchasing`.
6. *Code that skips RLS* (public pages, intake and sweeps) checks the sub-module itself: the
   client portal needs Contacts and shows deals only with Opportunities, quotes only with Quotes
   and uploads only with Checklists; customer upload links need Checklists; web forms and channel
   leads need Leads or Contacts; new-hire links need Hiring; automations run only with
   Automations on.
7. *The console* picks features with a tree (`FeatureTree`): each module's card has a checkbox
   for all its sub-modules (mixed when some are on), and each sub-module its own checkbox, its
   description and what it needs. Business types still preselect a sensible set.

**Release.** The migration runs before the new build (ADR-075), so the old keys stay on each
business for one release and the old build keeps working. The new code ignores keys it does not
know; saving a business's features drops them. A later migration removes what is left.

**Consequences.** A business can have, say, only Documents under Work, or Suppliers without
Orders, and switch the rest on later without anything else changing. A sub-module that needs
another can never be on alone. Roles a business made itself still need the new permissions given
in Settings → Roles when a sub-module is switched on (ADR-029).

## ADR-119 — Settings by role, the audit log for the Admin only, Automations as a module

**Status:** Accepted (owner's request, 2026-12-20). Refines ADR-063, ADR-114, ADR-117 and ADR-118.

**Context.** Settings had grown into one page of fifteen tabs for admins only, while other setup
lived elsewhere: My details, the email signature, connected accounts, WhatsApp templates, helpdesk
response targets, books settings, the audit log, automations and webhooks. Several tabs repeated
each other (Leads, Lead sources and Routing; Pipelines and Lost reasons; a Channels summary of the
accounts page). The owner asked for Settings a non-technical admin finds simple and complete,
different by role, with the audit log inside it for the Admin only, Automations outside it as a
main module, and Webhooks inside it.

**Decision.**
1. *One catalogue* (`SETTINGS_SECTIONS` in `src/modules/settings/sections.ts`) lists every
   settings page with its group, address, plain title and one-sentence description, and who may
   open it: a permission, a feature (or any of several) and, for the audit log, the Admin only.
   The overview, the side menu, the command bar and each page's guard
   (`requireSettingsSection`, "not found" when not allowed) all read it, so they cannot disagree.
2. *Settings is open to everyone.* It moved from the sidebar's Admin group to the sidebar's foot.
   Each person sees only the pages their role and their business's features allow: Staff see
   Profile and password (and Email signature with email replies); Managers add Helpdesk response
   times; the Admin sees everything. Groups with nothing in them are left out.
3. *Eight plain groups and nineteen pages*, each its own page at `/settings/<page>`:
   Your account (Profile and password, Email signature); Your business (Business details, Logo
   and colour, Opening hours); People and access (Team members, Roles and permissions); Sales and
   customers (Leads and sources, Pipelines and stages, Document checklists, Fields and names,
   Email templates and sequences, Website forms); Messaging (Connected accounts, WhatsApp
   templates, Helpdesk response times); Money (Bookkeeping); Connections (Webhooks); Security
   (Audit log). The overview has a "Find a setting" box that also matches other words for each
   page (e.g. "password", "logo", "SLA").
4. *Duplicates merged.* Leads, Lead sources and Routing are one page with three views; Lost
   reasons is a view of Pipelines and stages; the Channels summary is gone, as Connected accounts
   itself now lives in Settings, with a tab per channel area. Books lost its own Settings tab.
5. *The audit log is for the Admin only.* `audit.view` stays the permission behind the log's
   policy (`audit_read`, ADR-063), but only the Admin role (`owner`) may hold it
   (`ADMIN_ONLY_PERMISSIONS`): the roles editor never offers it, `saveRole` refuses it, the
   context drops it from any other role, and migration 0125 removes it from other roles and adds
   `role_permissions_admin_only` (the grant is refused for any role but `owner`) and
   `roles_owner_key_fixed` (a role's key never changes to or from `owner`). Production was
   checked first: only Admin roles held it.
6. *Automations is a main module* at `/automations`, a single sidebar entry, still behind
   `automations.manage` and the Automations feature. Webhooks stays at `/settings/webhooks`.
7. *Old addresses keep working.* `/settings?tab=…` redirects to the new page (keeping a checked
   pipeline id or record type), and `next.config.ts` redirects `/profile`, `/email/signature`,
   `/social/accounts`, `/social/templates`, `/helpdesk/settings`, `/books/settings`, `/audit` and
   `/settings/automations`, query strings included. The social login callback returns to
   `/settings/channels`. The inbox's own Settings menu still links to its channel pages.

**Consequences.** One place for every setting, and nobody is shown a page they cannot use. A
business that wants an auditor role cannot have one: reading the log is the Admin's. A new
settings page is one entry in the catalogue plus its page; a page outside the catalogue under
`/settings` would miss the menu and the guard.

## ADR-120 — One report library in Insight, with downloads, MeroAI and a permanent access log

**Status:** Accepted (owner's request, 2026-12-21). Refines ADR-060, ADR-096 and ADR-118.

**Context.** Financial reports lived under Finance → Books → Reports, the stock valuation under
Inventory, and sales and lead reports under Insight → Reports, each with its own period picker and
its own export. The owner asked for every report in one place, Insight → Reports, grouped by
category (Financial, Human resources, Inventory, Compliance and Maintenance), open to the Admin and
Managers only, where a person picks a report, chooses its period, generates it, reads it in the
portal or downloads it as PDF or CSV, asks MeroAI to summarise it, compare it with the previous
cycle or analyse it, and where every access is kept in a permanent log with the time, the person and
the report.

**Decision.**
1. *One catalogue* (`src/modules/reports/catalog.ts`) lists every report with its category, the kind
   of period it takes (a range, a day, a tax or FBT year, or as things stand), its options, and the
   sub-modules and permissions of the data it reads. The library page, each report's page, the
   downloads and MeroAI read it. Categories: **Financial** (Profit and Loss, Balance Sheet,
   Statement of Cash Flows, Trial Balance, General Ledger, Aged Receivables, Aged Payables),
   **Human resources** (Payroll Summary, Hours and Productivity, Training Progress), **Inventory**
   (Stock Valuation and Movement), **Compliance** (GST Detail, TPAR and FBT summaries) and **Sales**
   (Sales Performance, Lead Performance). **Maintenance is left out**: Meroidea keeps no equipment,
   assets, service schedules or work orders, so there is nothing true to report. A category with
   no report a person may run is not shown; adding Maintenance later is a catalogue entry once an
   assets and maintenance module exists.
2. *Who sees it.* A new permission, `reports.library` (family `reports`, so the Reports switch
   governs it), opens the library; the Admin and Managers have it by default (migration 0127 grants
   it to every business's `owner` and `manager` roles). Each report also needs its own data
   permissions, checked with the same `hasPermission` the rest of Meroidea uses: a Manager sees
   Hours, Training, Stock and Sales, but no financial statement unless the Admin gives them
   `books.view`, and never the Payroll Summary without `books.view_payroll` (managers cannot see
   pay, ADR-049). Staff never see the library. A report a person may not run answers "not found",
   on the page, the download and MeroAI alike. Roles made from the Bookkeeper, Accountant or Books
   viewer templates need `reports.library` added in Settings → Roles to read statements here.
3. *Generated, never stored.* Each page view (`run=1` in the address, so opening the page reads and
   logs nothing until the person asks), each download and each MeroAI request generates the report
   again, as the person, under RLS, from the modules' own queries (`src/modules/reports/generators`).
   One document shape (`document.ts`) feeds the page, the PDF, the CSV and MeroAI, so they cannot
   disagree. Money stays decimal strings; sums and changes are worked in whole cents.
4. *Periods and the previous cycle* (`periods.ts`): presets for this and last month, quarter and
   financial year (the books' own year start), days such as the end of last quarter, and the last
   five tax or FBT years. The previous cycle of whole months is the same months just before; a
   period to date compares with the same part of the month, quarter or year before; any other range
   with as many days before; a day with the month, quarter or year end before; a tax year with the
   year before. Comparing adds Previous and Change columns, matched row by row, with lines that
   stopped still shown.
5. *Files.* CSV holds every row (figures as numbers, formulas escaped). The PDF is drawn with
   pdf-lib (approved in ADR-094) in the standard fonts: the business's legal name and ABN, the
   period, who generated it and when, headings repeated on each page, page numbers, landscape for
   wide reports, and at most 10,000 rows (it says so when rows are left out). Downloads need
   `reports.export` and are streamed by `GET /api/reports/[key]`.
6. *MeroAI* (`src/modules/reports/meroai.ts`) summarises, compares with the previous cycle, writes
   a detailed analysis or answers a question. The report reaches the model only inside `dataBlock`
   fences with `DATA_RULE`; the changes between periods are computed in code and the model is told
   to quote them, never to do its own arithmetic. It needs `ai.use`, keeps `enforceLimits`, checks
   the report before using any limit, and changes nothing.
7. *The permanent access log* (`report_access_logs`, migration 0126/0127) records every view,
   download and MeroAI request: when, who (name, role and whether a platform support seat, stamped
   by the database, not the request), the report, category, period, options and row count. Sessions
   may only append their own rows; nobody — the service role included — may change or remove one
   except by deleting a whole suspended business (ADR-056). Only the Admin reads it (`audit.view`,
   ADR-119), at `/reports/log`, filtered by day, person, report and action. Downloads also write an
   `export` audit row and MeroAI an `ai_assist` row. **What people ask MeroAI is not kept** (ADR-074:
   audit rows hold counts, never questions or answers); the log says that a question was asked,
   about which report and period.
8. *What moved.* `/books/reports/*` and `/inventory/valuation` are gone and redirect to the library
   (`next.config.ts`). The BAS stays in Books, where it is prepared and lodged; the TPAR and FBT
   preparation pages (payee and benefit forms) stay in Books at `/books/tpar` and `/books/fbt`, and
   their read-only summaries are in the library under Compliance. Books' overview figures open their
   library report. The Reports switch no longer needs Contacts (a restaurant has statements but no
   leads); the sales dashboard checks Contacts itself, and migration 0127 switches Reports on for
   every business with Books or Inventory so nobody loses a report. From then on Books requires
   Reports (switching Books on switches Reports on; Reports cannot be switched off while Books is
   on), since Books has no statements without it, and the shop business types (restaurant,
   grocery, retail) start with Reports for their stock, payroll and people reports.

**Consequences.** One place for every report, the same answer on screen, on paper and from MeroAI,
and a record of who saw which figures that cannot be edited away. Reports are generated live, so a
very large ledger is slower than a cached copy would be; the page shows at most 3,000 rows and says
so. A new report is one catalogue entry and one generator.

## ADR-121 — Meroidea's logo: two folded ribbons, drawn as vectors and gently animated

**Status.** Accepted (2026-12-22). The owner supplied the logo as a picture and asked for it
everywhere possible, animated. Amends the image rule of ADR-053; keeps ADR-113.

**Decision.**
1. *Artwork.* The picture (716 × 609, on a construction grid) was redrawn as vector shapes in
   `src/components/brand/meroidea-logo-art.ts`: eleven faces, each with its own gradient, and
   eight letters. Its colours belong to the artwork and never follow a business's theme.
2. *Components* (`src/components/brand/meroidea-logo.tsx`). `MeroideaLogo` (ribbons and
   lettering, in a row or stacked as in the original), `MeroideaMark` (ribbons only) and
   `MeroideaWordmark`. No image request, no client JavaScript.
3. *Where.* Everything that is Meroidea's own: the website, sign-in pages, the platform console,
   the service agreement, "check a signed document", suspended, awaiting-agreement, not-found and
   error pages, the browser and home-screen icons, the share card and platform emails. "Powered by
   Meroidea" and "Signed electronically with Meroidea" carry the small mark.
4. *Where not.* Inside a business and on the pages, emails and PDFs it sends, its own mark leads
   (ADR-113). MeroAI keeps its orb (ADR-080).
5. *Motion.* On arrival the ribbons unfold along their creases and the letters rise (about a
   second); a light crosses them on hover. On quiet pages where the logo stands alone the light
   passes on its own every seven seconds. CSS only, and none of it under reduced motion.
6. *Emails.* Platform emails show the ribbons from `/brand/email-mark.png` on our own https
   address, beside the name in text. With pictures blocked the email still says who sent it.

**Consequences.** The interface palette was left unchanged here; ADR-122 then moved `--primary` to
the logo's violet. A change to the logo means changing the
art file, `icon.svg` and the files in `public/icons` and `public/brand` together; a unit test
checks that the art file and the SVG files hold the same shapes.

## ADR-122 — Meroidea's logo is a business's default mark, and the logo's violet is the default colour

**Status.** Accepted (2026-12-22, owner's request). Amends ADR-113 and ADR-121. Its default colour (point 3) is
superseded by ADR-124.

**Decision.**
1. *Default mark.* Where a business's own people see its mark (the workspace menu, its sign-in and
   forgot-password pages, the branding settings), the order is: its logo; its initial on its brand
   colour; Meroidea's ribbons when it has set neither. Uploading a logo or saving a colour replaces
   the ribbons at once.
2. *Customers.* The client portal, and the emails and documents a business sends, keep the
   business's initial. Its customers deal with the business, and a stranger's logo beside its name
   would confuse them.
3. *Default colour.* `--primary` and the tokens that follow it change from indigo `#4b49ac` to the
   logo's violet `#603eae`, along with platform emails, the share card, the browser theme colour
   and the document editor's theme (`editor-host/build.mjs`). A business's own colour still
   overrides it. The supporting palette is unchanged. On white the violet reads at 7.5:1 (the
   indigo was 7.4:1), and it separates from periwinkle as well as before for colour-blind readers.

**Consequences.** Every business without its own colour changes to violet. Team colours in the
roster keep their tokens; the first is now called Violet and the fourth Periwinkle. The document
editor is a separate site, so it shows the violet only after it is next deployed.

## ADR-123 — Sign-up is closed on the auth server, not only in the app

**Status:** Accepted (owner's request, 2026-12-20). Completes ADR-029 and ADR-047; supersedes the
first-owner sign-up of ADR-052.

**Context.** Public sign-up was closed only in the app: `signUpAction` refused unless
`ALLOW_PUBLIC_SIGNUP` was set. The auth server's own sign-up endpoint stayed open, and it answers
anyone holding the publishable key, which every browser has. Locally, with sign-up open and email
auto-confirmed, a stranger made a working login for any address and was signed in at once. Since
platform owners are recognised by email (`PLATFORM_ADMIN_EMAILS`), a listed owner address with no
login yet opened the platform console to whoever registered it first; this was reproduced against
a production build. With confirmation on (Supabase's hosted default) a stranger cannot use an
address they do not receive mail for, but can still hold one, and a business then cannot add that
person, because their address "already has a login".

**Decision.**
1. *Sign-up is off on the auth server.* `[auth] enable_signup = false` in `supabase/config.toml`,
   and "Allow new users to sign up" off in the production project (Authentication → Sign In /
   Providers). Logins are only made on the server with the secret key (the platform console, staff
   invites, hires), which this does not block. `[auth.email] enable_signup` stays on: the CLI reads
   it as "email provider enabled", and off it stops every password sign-in.
2. *The app's sign-up path is removed*: `signUpAction`, its schema and form, and
   `ALLOW_PUBLIC_SIGNUP`. `/signup` only explains that Meroidea sets businesses up.
3. *Platform owners get their login from a script.* `npm run platform:owner -- <email>`
   (`scripts/create-platform-owner.mjs`) needs the address in `PLATFORM_ADMIN_EMAILS` and the
   secret key, makes the login with a random password nobody keeps, and prints a one-time
   `/auth/confirm` link to choose their own: the same path as every staff invite (ADR-031). Run
   again for a fresh link.
4. *The console checks production.* The switch lives in the Supabase dashboard, outside the code,
   so `/platform` reads the auth server's public settings (`disable_signup`,
   `mailer_autoconfirm`; `src/modules/platform/auth-settings.ts`) each time it opens and warns
   while sign-up is open: as critical when addresses need no confirming. A failed check is shown
   as unknown, never as closed.
5. *Tests:* `tests/db/auth-signup.test.ts` runs against the local auth server and fails if a
   stranger can sign up (by password or one-time code) or if server-made logins and password
   links stop working.

**Consequences.** Nobody can make a login without the secret key. Setting up the first owner is a
command, not a web form. Reopening self-serve sign-up would mean switching it back on at the auth
server and accepting the risk above.

## ADR-124 — Navy, from the logo's blue, is the default colour

**Status.** Accepted (2026-12-22, owner's request). Supersedes point 3 of ADR-122.

**Context.** The owner did not like the violet as the colour of the whole system, and asked for the
logo's navy blue. The logo's darkest blue, `#0468c0`, is a mid blue, so the default is a navy at the
same hue.

**Decision.**
1. *Primary.* `--primary` and the tokens that follow it become navy `#0b3f7a`, along with platform
   emails, the share card, the browser theme colour and the document editor's theme
   (`editor-host/build.mjs`). A business's own colour still overrides it.
2. *Periwinkle goes too.* `--info`, `--chart-4` and the live chat mark change from `#7978e9` to the
   logo's ocean blue `#1489cd`, or gradients, charts and stages would still look purple.
3. *The logo keeps its violet ribbon.* It is artwork, not a theme colour in the app.

**Consequences.** On white the navy reads at 10.5:1 (the violet was 7.5:1). Navy is darker than the
chart lightness band, and the light blues of `--chart-2` and `--chart-3` are as close to each other
as before, so charts keep their labels. Stages and teams that use `chart-4` change colour with the
token; in the roster the first team colour is now called Navy and the fourth Ocean.

## ADR-125 — Plainer design and wording, chosen from an audit

**Status.** Accepted (2026-12-22, owner's request).

**Context.** The owner asked for an audit of design and wording that looks machine-made, then chose
what to change. The website also made claims the product does not meet: self-serve set-up (ADR-029
says otherwise), an address on a domain that is not registered, and "every record is exportable".

**Decision.**
1. *Website.* The hero headline is one colour with no underline, the blurred glows and footer pills
   are gone, and each call to action appears once per place: "Talk to us" in the hero, then the
   header; "Sign in" in the header, the phone menu and the footer. The copy says what the product
   does.
2. *Legal pages.* `/privacy` and `/terms`, linked from the footer; the contact form links to the
   privacy policy. The policy describes what the code does today, so changing the contact form,
   cookies or a service that receives personal information means changing it too. Neither has been
   reviewed by a lawyer.
3. *App and customer pages.* The rules are in `design-system.md`, "Plain design and wording".
4. *Kept on purpose, by the owner's choice:* the hero wave, tablet demo, website
   section labels, feature icons, numbered steps, scroll fade-ins, dotted background, the
   dashboard's gradient cards and MeroAI's look and motion.
5. *The client-logo strip is hidden* until there are real clients to show: its ten companies were
   invented. The component stays for then.

**Consequences.** Text separators changed in screens, emails, PDFs and report rows. Saved records
are unaffected. Account labels read "469 – Rent".

## ADR-126 — The logo in warm orange and navy; script and capitals on the website

**Status.** Accepted (2026-12-22, owner's request). Changes the colours in ADR-121, replaces point 3
of ADR-124 and amends points 1 and 3 of ADR-125 for the website.

**Decision.**
1. *Logo.* The violet ribbon becomes warm orange and the sky ribbon navy; in the lettering
   MERO is orange, `#e8690f`, and IDEA the default navy, `#0b3f7a`. The shapes and motion are unchanged. Icons, the share card and the
   picture in platform emails change with it. It stays artwork: orange is not a theme colour in the app.
2. *Headline.* "your business" on the home page is set in Rouge Script (`next/font/google`, served
   from our own address and loaded on that page only), in the logo's orange (`--logo-orange`). The
   font has a single weight, so a thin outline in the same colour makes it bold. The
   orange is 3:1 on the page background: enough for large words and icons, too low for small text.
3. *Navigation.* The website's menu links are bold capitals, done in CSS so screen readers still
   read words. "Sign in" keeps normal case. Below 1024 px the links are behind the menu button,
   because the capitals don't fit a small tablet.
4. *Two brand colours, one job each, on the website.* Navy is for headings, buttons and step
   numbers. Orange is for "your business", section icons, the line under a menu link and small
   highlights in the pictures. Orange is never a button or small text, and stays out of the signed-in
   app apart from the logo, because each business has its own colour there.
5. *Nothing is wider than the screen.* In `globals.css`, a grid without its own columns gets one that
   can shrink, and long emails and links break onto the next line. Settings shows its side menu, and
   the top bar its search box and name, from 1024 px. `tests/e2e/no-overflow.spec.ts` checks widths
   from 320 to 1280 px.

**Consequences.** Browsers and email programs may show the old icon until their cache expires.

## ADR-127 — A moving strip: kinds of business now, client logos once they are real

**Status.** Accepted (2026-12-22, owner's request). Replaces point 5 of ADR-125.

**Decision.** The home page has a strip between "About us" and "How it works" (`logo-cloud.tsx`).
Its tiles have the same gap (logos also the same size) and move sideways at a steady speed. It pauses under
the pointer, and stands still for people who ask for less motion.

1. *For now* it names the kinds of business Meroidea is for, each with an icon, under "Built for
   businesses like yours". It claims no customers.
2. *Real clients only.* Once `CLIENTS` lists a business, the strip shows client logos in their own
   colours instead. Each must use Meroidea and have agreed in writing to be shown. Naming a business
   that is not a client is a false testimonial or endorsement under the Australian Consumer Law, and
   using its logo without permission is a trade mark risk.
3. *Title with logos.* "25+ Businesses with 300+ active employees trust us", the owner's wording. Both
   numbers must be true, and provable, before the first logo is added.
4. *Adding one.* Put the logo file in `public/logos/clients` and add its name and path to `CLIENTS`.

**Also.** Text that fades in on the website shows itself after three seconds if the page's scripts are
blocked or fail, so the headline can never stay blank (`reveal.tsx`).

## ADR-128 — Social inbox: notices for new messages, reactions, unsent messages, button taps and ad sources

**Status.** Accepted (2026-12-22, owner's choice of the next piece).

**Context.** Staff learned of a customer's message only by looking at the inbox. Reactions, tapped
buttons and the ad a chat came from were dropped, and a message a customer unsent stayed in
Meroidea. From Meta's documentation, read on 22 December 2026:
- Messenger and Instagram send `message_reactions`, `messaging_postbacks` and referrals. Ad details
  on a message need the referral subscription as well.
- Instagram sends `message.is_deleted`. No equivalent is documented for Messenger.
- WhatsApp sends reactions (removal is the same event without an emoji) and ad referrals to every
  number, but a customer's `revoke` and `edit` only to numbers also used in the Business app.
- TikTok's pages render only in a browser and were not read. Nothing is assumed about it.

**Decision.**
1. *Notices.* A customer's message on a chat channel (live chat included, email not) tells the
   assigned colleague, or everyone with `social.reply` when nobody is assigned or the assignee can no
   longer read the inbox. It is one row per person and conversation, brought back as new once read, so
   a long chat never fills the list. The title names the customer and channel, never the words; there
   is no email. Opening the conversation answers the person's own notice.
2. *The bell* asks `/api/notifications/unread` (a number) once a minute while the tab is in view.
   Realtime stays approved for the inbox only (ADR-065), so it is not used for this.
3. *Reactions* are kept on the message, one a side, newest wins. They are not messages: nothing is
   counted unread and no reply window opens. Only emoji are accepted.
4. *Unsending* removes the words, reactions and saved files, in the thread, the list and search.
   A retry of the original webhook does not bring it back.
5. *A tapped button* is stored as the customer's message. Its developer payload is not kept.
6. *Where they came from* is the latest referral on the conversation, shown in its details. WhatsApp's
   click tracking id is not kept. A visit without a message starts no conversation.
7. *Only webhooks write these* (database.md). Erasing a person clears them.
8. *Reading while open.* Messages that arrive in an open conversation are now marked read as they
   come, and only while the tab is in view, because the customer is told they were read.

**Consequences.** Accounts already connected must be connected again to subscribe to the new events.
An unsend that arrives before its message is ignored. Staff cannot react from Meroidea yet, and
there is no per-person switch for these notices.

## ADR-129 — The logo and a skeleton as the loading animation

**Status.** Accepted (2026-12-22, owner's request). Adds to ADR-054 and ADR-121.

**Decision.** While the next page is on its way, the page fades to a skeleton, Meroidea's ribbons fold
open and closed above it, and a band of light crosses both on the same 1.4 s beat (`PageLoader`).

1. *It must not feel slow.* The bar at the top answers each click at once. The loader waits 0.2 s, so a
   page that is nearly there never flashes it, and it never holds back a page that is ready. The
   light moves by `transform` only, which stays smooth while the browser is busy.
2. *One source.* CSS shows it while the bar is loading; there is no second timer. Signing in and
   choosing a password now announce their move to the dashboard, which had shown nothing.
3. *Three skeletons:* a workspace page, the whole workspace (after signing in) and a website page.
   They suggest the layout, they don't copy each page. The menu and header stay usable.
4. *Whose mark.* As in ADR-122: a business with its own logo or colour sees that, and the shapes take
   its colour. Pages for a business's customers show only the bar.
5. *No `loading.tsx`.* It would start sending the page before permission and not-found checks finish,
   so those answers would lose their status codes.
6. With reduced motion the logo and skeleton stand still.

## ADR-130 — One colour for each roster team

**Status.** Accepted (2026-12-23, owner's request). Amends ADR-041.

**Decision.** Each role or position on the roster is a roster team, and no two live teams in a
business share a colour.

1. *Sixteen colours, not five.* The chart colours were mostly blues and hard to tell apart. Teams get
   their own `--roster-*` tokens, ordered so the first few are the most different.
2. *Given, then changeable.* A new team starts on the first free colour. The team form fades colours
   already in use and `saveTeam` refuses them, one save at a time per business.
3. *A seventeenth team* may share a colour, because more than sixteen can't be told apart. Its name and
   two-letter code still identify it. That is why there is no unique index.
4. *Everywhere the same:* roster, its colour key, MeroAI's plan and timesheets. A vacant shift takes its
   team's colour with a dashed edge; a shift without a team is grey.

5. *Called positions.* People see "Position" on the roster, in timesheets and from MeroAI, because "team"
   also means who reports to whom, and "role" means permissions. Code and tables keep `team`. The
   timesheet workbook keeps "By Team", as it copies a layout payroll people already use.

**Consequences.** Migration 0131 moves existing teams to the new colours: the oldest team keeps the
nearest match to its old colour, and any that clashed get a free one.

## ADR-131 — A minimum age for using a workspace

**Status.** Accepted (2026-12-23, owner's request). Amends ADR-047.

**Decision.** Nobody under 16 can use Meroidea. The platform owner sets each business's minimum age
when onboarding it, 16 or older, and can change it later. Businesses can't.

1. *Everyone is asked once.* After signing in, a person without a date of birth goes to `/age-check`.
   This includes people who had logins before the rule. The page doesn't say which age is needed, so
   it doesn't tell anyone what to type, and a second answer is not accepted.
2. *Two sources, the younger counts:* what the person gave, and their staff record in that business.
   Staff records are where a business checks real documents. A staff record that is too young stops a
   login being made, linked or used.
3. *Refused in the database too.* `app.tenant_ids()` and `app.has_permission()` treat someone too
   young as having no access, so a missed check in the app opens nothing.
4. *Birthdays let people in.* Age is worked out on each request, in the business's timezone. Someone
   born on 29 February turns a year older on 1 March in other years.
5. *Private.* The date is in its own table that only the person can read. It is never logged.
6. *Mistakes.* A business corrects a staff record. Only the platform owner can clear a date the
   person gave, after which they are asked again.

**Consequences.** A typed date is a declaration, not proof: a person who lies is not caught unless
their staff record disagrees. Real proof would need an identity-checking service, which means a new
provider, a cost for each check and holding far more sensitive data. A business's customers (client
portal, public forms) have no login to the workspace and are not asked.

## ADR-132 — One card for every notification

**Status.** Accepted (2026-12-23, owner's request and reference design).

**Decision.** Everything that tells a person what happened, or what to watch out for, is a `Notice`
card: tinted, with the icon in a white circle, a bold title, quieter text and a × where it can be
closed. Success is green, error red, warning amber and information blue.

1. *Never colour alone.* Each tone has its own mark, and errors a different shape.
2. *A failure looks like one.* Many messages shared one grey line for "Saved." and for a refusal.
   Such state is now a `NoticeMessage`, which carries its tone.
3. *× only where it is safe.* A message that blocks work until someone acts on it has no ×.
   Closing one in the notifications list marks it as read.
4. *Not cards:* the error under a form field, "Saving…", "no results", badges and chat messages.
   They label something in place rather than notify.

## ADR-133 — The staff profile and staff documents

**Status.** Accepted (2026-12-23, owner's request).

**Decision.** Opening someone in People → Staff shows everything the business holds about them in six
sections: Personal details, Pay conditions, Time & attendance, Leave & availability, Payroll, and
Documents & contracts.

1. *It gathers, it doesn't copy.* Time, shifts, leave and pay are read from their own modules, and
   each keeps its own permission and feature switch. What someone can't open is left out.
2. *Pay conditions come from the contract.* They are shown, not edited in place. ADR-135 adds
   changing them.
3. *Staff documents have their own table.* `documents` is for customers' checklists, with different
   people allowed to see it.
4. *Reminders at 60, 30 and 7 days and once expired*, in the app and by email, to the person and to
   everyone who manages staff. Someone with no login is emailed at the address on their record.
   Documents that expired over a month before being recorded raise no reminder, but are flagged.
5. *A person can send in their own renewal.* It waits for an admin to check it, and the old one keeps
   reminding until then. Otherwise uploading any file would silence the warning.
6. *Notes are for admins.* The app says that the person may still have a legal right to ask for them.
   A note can be removed but not reworded.
7. *Removing a document deletes the file*, not just the listing. The record that it existed stays.
8. *Document numbers are not stored.* The file has them, and a passport number in a text field is a
   risk with no use here.

**Consequences.** Availability is a guide for whoever builds the roster; the roster does not enforce
it. Reminders go out when the daily run or someone's visit triggers them, so an email can arrive up
to a day into a stage. The right-to-work document type is named in the module's catalogue, the one
exception to the industry-word test, because every employer has to check it.

## ADR-134 — Details fixed at acceptance, and the TFN in Payroll

**Status.** Accepted (2026-12-23, owner's request).

**Decision.** Once someone accepts their contract, the name, email and phone on their staff record can't
be changed by anyone. To use another email, their employment is ended and they are hired again as a new
staff member. In Payroll, the tax field on screen is the tax file number.

1. *Enforced in the database*, by triggers that apply to every role, as well as in the service.
2. *Their login too.* Someone working under an accepted contract can't change the name or phone on
   their own details page, or the two would disagree.
3. *A blank phone can be filled in once.* It is optional at hire, and nothing accepted is altered.
4. *Preferred name, address, date of birth and emergency contact stay editable.* A new legal name goes
   in as the preferred name, or by hiring again.
5. *The TFN is its own field, not a new label on the tax treatment code.* The ATO treats them as two
   things: the TFN identifies the person, and the six-character code says how tax is withheld. STP
   reports both. Renaming the field would have put TFNs in an unencrypted column and reported them as
   the wrong item. The TFN goes in the encrypted column, is checked by its check digit, is never shown
   back except through the audited reveal, and needs `employees.view_sensitive`.
6. *The code is worked out* from the declaration. A field for it, "Special tax category", appears only
   when the declaration gives none, such as for a foreign resident.

**Consequences.** Hiring again starts a new record: a new Employee ID, and separate leave, payslips and
year-to-date figures. A typing mistake noticed after acceptance is fixed the same way, so the details
should be checked before the contract is sent. An admin can still link a staff record to a login with
another email; that changes who signs in, not the record.

## ADR-135 — Changing pay conditions

**Status.** Accepted (2026-12-23, owner's request).

**Decision.** An admin can change someone's pay conditions (employment type, position, hours, pay,
award, classification, end date) from their profile. The admin signs, then the staff member signs through
an emailed one-time link. The change applies from the day or pay cycle the admin chose, and only if both
have signed.

1. *A change is a new row in `employment_contracts`*, pointing at the one it takes over from
   (`supersedes_id`). Nothing agreed is overwritten, so the rows are the log.
2. *Which conditions apply is a question about a day.* `agreementOn()` picks the accepted agreement with
   the latest start on or before that day. The profile, staff list, roster costs, timesheets, payroll,
   leave and STP all use that rule.
3. *The past is closed.* A change can't start before today, or inside a period the person already has a
   payslip for. This is checked when it is prepared, when it is sent and when the staff member signs. The
   link stops working at the end of the start day.
4. *Enforced in the database*, by a trigger that applies to every role: terms are frozen once sent, an
   accepted agreement can't be edited, undone or deleted, and a change needs both signatures.
5. *Changing in the middle of a pay cycle is allowed*, because the owner asked for a specific date. Each
   day is paid on its own conditions, and the pay run names the person so someone checks weekly overtime,
   which can't be split reliably. Upcoming pay cycles are offered first for that reason.
6. *Employee to contractor is not a change of conditions.* It is a different legal relationship, so the
   person is hired again.
7. *Platform support can't sign.* The signature is the business's.
8. *One change waits at a time*, so two people can't be asked to sign conflicting terms.

**Consequences.** A signed change that has not started can only be replaced by another signed change. If
the staff member doesn't sign by the start date, the change is dropped and made again with a later date.
Someone moved from hourly to a salary partway through a cycle gets a payslip for the hourly days only,
and the pay run says so.

## ADR-136 — Hiring is part of Staff

**Status.** Accepted (2026-12-23, owner's request). Refines ADR-118.

**Decision.** People no longer has a separate Hiring page or switch. Everything it did is in Staff.

1. *One list.* The two pages listed the same people. The staff list now shows where each offer stands
   (contract not sent, awaiting acceptance, declined, withdrawn) and the start date, and opens a pending
   person at their contract. *Offer pending* filters to them.
2. *Hiring starts at `/staff/new`.* What is still to be set up before hiring is said there. Old
   `/hiring` links redirect, including the ones from Recruitment.
3. *One switch.* The `hiring` feature key is gone, leaving 39 sub-modules; Staff includes hiring. They already shared the
   `employees.manage` permission, so nobody's access changes except where a business had Staff without
   Hiring: it can now hire.
4. *No migration.* The new code ignores a stored `hiring` key, and saving a business's features drops it.
   The previous build still needs that key while a release rolls out.
5. *The code stays in `src/modules/hiring`.* Moving it would change no behaviour.

## ADR-137 — Award rates fill themselves in at hire

**Status.** Accepted (2026-12-24, owner's request). Refines ADR-042.

**Decision.** Choosing the employment type, position and date of birth is enough to suggest the award,
the level and the rate. The admin can change each one.

1. *Which award.* First the one used for that position before, then the business's latest, then the
   usual one for its kind of business. It is a suggestion: which award covers someone depends on the
   work and the business, which no database settles.
2. *Which level.* Only levels their age and service allow are offered. The level turns on the duties, so
   it is suggested only from an earlier hire in the same position, never guessed from the title.
3. *Which rate.* The published ordinary-hour rate for that level and employment type, casual loading
   included. A lower rate still needs a recorded reason.

## ADR-138 — Contracts have placeholders to fill in

**Status.** Accepted (2026-12-24, owner's request).

**Decision.** A draft contract is generated for the employment type, with named blanks and optional
clauses the admin completes beside a live preview. `employment_contracts.details` keeps the answers.

1. *Nothing goes out half finished.* Required blanks are checked again on the server when it is sent or
   signed, then the wording is frozen as before.
2. *What the law requires is not editable.* The admin fills in blanks, chooses clauses and adds their own
   terms; statutory statements and minimum entitlements stay as written.
3. *It is not legal advice.* The wording follows the rules as read on the day it was written. A lawyer
   should review each contract type once before a business relies on it.

## ADR-139 — One award engine, five awards

**Status.** Accepted (2026-12-24, owner's request). Extends ADR-043.

**Decision.** `src/modules/awards/engine.ts` works out pay from a table of one award's rules. Restaurant
(MA000119), Hospitality (MA000009), Retail (MA000004), Fast Food (MA000003) and Clerks (MA000002) are
written down, each with what it does not cover.

1. *Rates and rules are different things.* The pay database gives every award's rates. It does not say
   which hours they apply to, so those rules are written from each award's text with clause references.
2. *Other awards are not guessed.* Their rates and allowances show, ordinary hours and whole-day rates
   are paid, and the payslip is flagged to check for overtime and evening rates.
3. *Late trading is a setting.* Some awards let ordinary hours run later where the business trades late,
   so the business says so (`workforce_settings.trades_late`).

## ADR-140 — Award rates stay current by themselves

**Status.** Accepted (2026-12-24, owner's request). Refines ADR-042 and ADR-137.

**Context.** Rates were read once, at hire. People hired another way had none, and a July increase
needed someone to notice it.

**Decision.** Meroidea keeps its own copy of the Fair Work pay database, checks it every day, and keeps a
dated record of the award rates that apply to each person.

1. *Our copy answers first.* `award_data` is used if it was checked within a day; otherwise Fair Work is
   asked, and if it can't be reached the saved copy is used and its date is shown.
2. *`adminDb` for that copy.* It belongs to no business and nobody signed in may touch it, so a wrong rate
   can't be put in it. The daily run also uses `adminDb`: it acts for no user and works across businesses.
3. *The signed contract never changes.* A new `employee_award_rates` row says what applies from when. An
   hourly rate below the new minimum is paid at the minimum. A rate above it stays as agreed. A lower
   rate allowed for a recorded reason stays as well.
4. *From when.* An award increase starts with the first full pay period on or after its date. A junior
   moves up on their birthday, or after the service their award names.
5. *Salaries are flagged, not raised.* Whether a salary covers the award depends on the hours worked, and
   changing it is a change to pay conditions (ADR-135).
6. *A person confirms the level once.* Position and age don't settle an award level: it depends on the
   duties. Someone with none recorded, or a junior with more than one possible next level, is listed on
   the staff page with the likely level already chosen. After that it needs a signed change.
7. *Everyone can see their own.* Pay rate, penalties, allowances and the history show on the staff
   profile and on the person's own Profile and password page.
8. *Logins without a staff profile* are listed too, and setting one up links it to the login they have.

## ADR-141 — A calendar people add dates to

**Status.** Accepted (2026-12-24, owner's request). Extends ADR-117.

**Decision.** Work gains a Calendar sub-module (`calendar`, the fortieth). People add events, meetings,
birthdays and other dates, and choose who sees each one.

1. *Four audiences.* Only me, chosen people, roles, or everyone. Staff share with chosen people; sharing with
   a role or everyone needs `calendar.manage`, because it puts a date in front of people who did not ask.
2. *Private means private.* No permission opens someone's private date, the Admin's included, and the
   audit log records its kind and audience, never its title. A calendar people don't trust goes unused.
   Whoever has access to the database itself could still read it.
3. *Other areas are read, not copied.* Shifts, time off, tasks, projects and public holidays come from where
   they live, only for people whose role already covers that area. The calendar gives nobody new access.
4. *Birthdays show the day and month.* They come from staff records, through a function that never returns the
   year. The date someone gives at the age check stays private (ADR-131). Seeing them is its own permission,
   off for Staff by default: that date was collected to employ them, so the Admin decides who else sees it.
5. *Repeats are worked out when read.* One row is one series. The 31st falls on a shorter month's last day and
   29 February on the 28th. Times stay the same on the clock across daylight saving.
6. *The feed follows.* A person's calendar address (ADR-117) now also holds the dates they can see. Birthdays,
   leave and holidays stay out of it: anyone with the address can read it.
7. *Off until switched on.* Existing roles have the permissions; the platform owner turns the sub-module on.
   Support seats can look but not add: the calendar is the business's own.

**Not built.** Reminders ahead of a date (one due at its own time came with ADR-150), replies to a meeting, and editing one repeat on its own.

## ADR-142 — Reading the pay database gently, and saying when it fails

**Status.** Accepted (2026-12-25, owner's request). Refines ADR-140.

**Context.** The first daily run read the list of awards, then got `403` for the rates of the first three
awards and stopped. The Commission's terms publish no request limit, and only the status had been logged,
so the cause is not confirmed. Ten pages were being asked for at once.

**Decision.**

1. *Fewer at once.* The daily run reads two pages at a time and a lookup three.
2. *Wait, then try again.* After a refusal the run waits 5, then 20 seconds; a lookup waits one second. A
   `Retry-After` is honoured. One longer than 30 seconds ends the day's copying.
3. *Progress is kept.* Each page of a full copy is saved as it arrives (`part_copy`), and the next run
   carries on from there. Half-read pages are never used as rates. They are dropped when the award changes,
   when the number of pages changes, or after a week.
4. *The reason is kept.* The text of a refusal is logged and saved without our key.
5. *The owner is told.* The platform console says when the last check did not finish or did not run, with
   the Commission's own answer, and how many awards are held in full.

## ADR-143 — Security review, second pass: the fourteen common ways in

**Status.** Accepted (2026-12-25, owner's request). Follows ADR-059.

**Context.** The owner asked for the whole system to be checked against fourteen common attacks: hidden admin
pages, changed ids, keys in the browser, edited prices, negative quantities, faked payments, repeated
requests, roles chosen at sign-up, guessed codes, instructions hidden in text for the AI, scripts in names,
disguised uploads, secrets in Git, and direct database access.

**Decision.**

1. *Decided once.* Approving, declining, paying back or withdrawing an expense, and deciding or cancelling
   leave, lock the row first. Payments and credits already did, with a database check behind them.
   `tests/db/once-only.test.ts` asks for each several times at the same moment.
2. *A password link is not a way up.* It signs its holder in. Only an Admin can send one to an Admin, only an
   Admin is handed one that could not be emailed, and nobody sends one to a platform owner.
3. *Profiles need an open business.* Reading colleagues and editing your own profile now need the active
   business, as every other table does.
4. *A login keeps its email.* `app.keep_login_email` refuses a change from the sign-in service. The console and
   joining a second business go by that address. A wrong address means adding the person again (ADR-134).
5. *Easy passwords are refused.* Common words with digits added, keyboard runs, repeated patterns and the
   person's own address (`src/lib/password-strength.ts`). Ten characters alone let these through.
6. *Email is read in one pass.* `htmlToText` takes time in line with the message's length, whatever is in it,
   and the mail library no longer converts HTML itself.
7. *Dependencies.* Updated within their ranges. What `npm audit --omit=dev` still lists is the mail library's
   HTML converter, which point 6 switches off.

**Not done here.** A nonce-based script policy and two-step sign-in followed in ADR-144. Leaked-password checks and the
exposed schemas are settings in the Supabase dashboard, for the owner to change.

## ADR-144 — Two-step sign-in, and only our own scripts

**Status.** Accepted (2026-12-25, owner's request: close what ADR-143 left open, and keep it easy for the
people who belong here).

**Decision.**

1. *A code from the person's phone.* Supabase Auth's own authenticator-app codes; no new dependency and no
   text messages. Anyone can turn it on in Profile and password. The code is asked for at sign-in only, sends
   itself once six digits are in, and can be filled in by the phone or password manager.
2. *Platform owners must use it.* Their login opens every business. Without it `getPlatformAdmin` answers null
   and they are taken to set it up. Their last device can't be removed.
3. *One place decides.* `getSignedIn` (`src/server/session.ts`) checks the token with the auth server and says
   whether a second step is owed. Until it is done `getTenantContext` is null, so every page, action and route
   is closed without each having to ask. A reset link in someone's inbox does not get past it either.
4. *A lost phone.* An Admin resets it for their people from Team members or the person's profile; that person
   is told by email, and it is audited. For a business's only Admin, the platform owner does it from inside the
   business. Platform owners add a spare device; failing that, their factor is deleted in the Supabase dashboard.
5. *Wrong codes.* Ten in 15 minutes for one login, on top of Supabase's own limit.
6. *A new password signs out every other session.*
7. *Scripts.* `proxy.ts` gives each page a one-time number that only our scripts carry; the browser runs nothing
   else (`src/lib/script-policy.ts`). Pages built once for everyone can't carry one: they are listed there, hold
   nobody's data, and run scripts from this site only. A new such page must be added to that list. Unknown
   addresses go to `[...missing]`, so that page works too. Clicking from
   one of those pages into the app loads afresh once (`fresh-page.tsx`), because a browser keeps the policy
   of the page it loaded.

**Not built.** Making it compulsory for a business's Admins or staff, remembering a device after signing out,
passkeys and recovery codes.

## ADR-145 — Forms and lists that behave the same everywhere

**Context.** The owner asked for a smooth, premium feel: predictable buttons, errors that explain
the fix, Back that returns to the previous screen where it was left, visible progress, obvious
choices, and screens that say what to do next. Each screen had grown its own answer. Back also had
a real fault: it asked `document.referrer`, which never changes while moving around inside the app,
so it often went to the section's front page.

**Decision.** One shared piece per rule, so a new screen gets them by default:

- **Buttons** live in `FormActions`, `DialogFooter` or `SheetFooter`, all placed by `.form-actions`:
  the main button bottom right, Cancel to its left, deleting alone at the far left, whatever order
  they are written in. Long forms add `sticky`. `PageHeader` puts its main action last too.
- **Waiting buttons** are `ActionButton` with a `reason`. They stay reachable (`aria-disabled`, not
  `disabled`), so hover, focus and tap can show the reason; in a form's bar it is also written out.
  `disabled` is kept for "busy". A server check never depends on either.
- **Fields** keep their label above. `Input` and `Textarea` move their placeholder onto the top line
  once someone types, in CSS only, so the example is there to check against.
- **Errors** without wording of their own come from `src/lib/plain-errors.ts`, set as Zod's default
  in the browser and on the server. Every message says what to do; none says "invalid".
- **Back** asks the browser's Navigation API whether the last screen was ours, with a note kept for
  the tab where that is missing. `ScrollMemory` keeps how far down each screen was, and any part
  marked `data-keep-scroll`, for the tab only, and restores it on Back and Forward even when the
  page takes a moment to fill. `useLeaveForm` keeps saved forms out of the history.
- **Progress** is `FormSteps` ("Step 2 of 3") on importing, hiring, accepting an offer or the
  service agreement, signing a document and setting up two-step sign-in.
- **Choices** are `.choice-card` or, for short ones in a row, `.choice-chip`: chosen means a
  stronger border, a tick and a small lift, never colour alone.
- **Empty screens** (`EmptyState`) say what will appear and what to do next, and offer a way back
  when a search or filter hid everything.
- **Text** stops at 65 characters' width unless it is laid out as a row or sits in its own box.

**Not done.** Tables, calendars and the pipeline keep their full width: they are scanned, not read.
Short add-one-thing rows keep their button beside the box.

## ADR-146 — MeroAI's mark: orange and navy dots that become Meroidea's logo

**Status.** Accepted (2026-12-26, owner's request). Replaces the look of ADR-086 and the white mark
on the launcher of ADR-107. ADR-086's loop, pausing and reduced-motion rules stand.

**Context.** The dots turned into the word "meroAI", which was also written right below. The owner
asked for them to become Meroidea's logo instead, in the logo's two colours, and for the change
itself to be creative and futuristic.

**Decision.**

1. *One loop, under eight seconds.* A glassy sphere with an orange and a navy band winding around
   each other; two streams that leave it as a turning double helix; strands that fold into the two
   ribbons on a honeycomb grid; a slanted beam that turns the dots into the finished logo; a glint
   while it holds; and a vortex back to the sphere.
2. *The real logo.* The dots are sampled from the logo's own artwork (`meroidea-logo-canvas.ts`), so
   each lands where it belongs in the shade it has there, and the finished logo is that artwork.
   A dot keeps its colour's ribbon throughout.
3. *While MeroAI works* it stays a sphere, spinning faster, with an orange and a navy spark in orbit.
4. *The name is written.* The mark no longer spells it, so the panel's heading and the launcher now
   say "MeroAI" in text, as every other place already did.
5. *The launcher is a pearl lens* in a rim of the business's colour. Navy ribbons can't be seen on
   navy glass, and the logo is never recoloured (ADR-121).

**Not done.** MeroAI's buttons, text and panels keep their black ink.

## ADR-147 — MeroAI's chat is a floating window that grows out of its button

**Status.** Accepted (2026-12-26, owner's request, from their sketch). Replaces the slide-over of
ADR-074 and the part of ADR-107 where the launcher steps aside while the panel is open. What MeroAI
can do, and the rule that conversations are never stored, are unchanged.

**Context.** The panel slid in from the right, dimmed the page and blocked it. The owner drew a
rounded window above the launcher, with a tail pointing at it, the launcher as the close button, the
logo beside the name, and a pill to type in beside a round send button. They asked for an
origin-aware morph.

**Decision.**

1. *A window, not a panel* (`AssistantChat`). At most 27rem by 42rem at the bottom right, and nearly
   the whole screen on a phone. It stays below the top bar, and does not block or dim the page, so a person can read and work
   beside it, and it stays open from page to page. Clicking the page does not close it. The launcher,
   Escape and Ctrl+. (⌘.) do; on a phone, so does following a link in it.
2. *The launcher is the close button.* It stays put, fills with the business's colour and its mark
   turns into a cross. Its accessible name becomes "Close MeroAI".
3. *The morph.* Launcher and window share the same position variables (`--meroai-size`, `-right`,
   `-bottom`, `-lift`). The window is a `clip-path` over a box that also covers the launcher: closed,
   the clip is exactly the launcher's circle; open, it is the window. So it grows out of the button
   wherever the button is, without measuring, and its contents are never stretched. Height, width
   and lift run on their own clocks. They are transitions on registered properties, so closing
   part-way turns round from where it is. A browser without `@starting-style` shows the window at once.
4. *Reduced motion.* A short fade, with no growing.
5. *Focus.* Opening puts the cursor in the message box, except on touch screens, where the keyboard
   would cover the window. Closing returns focus to the launcher.

6. *Suggestions live in the message box* (owner's request, replacing the row of buttons). While it is
   empty, what MeroAI can do for this person takes turns as the placeholder, what fits the page
   first (Roster offers the roster; an open contact, a follow-up to them), and what was already
   asked last. Part-way through a sentence, the rest of a matching one shows in grey. Tab types it;
   Up and Down go through them. On a touch screen, sliding a finger along the
   grey text types it, and the letters darken as it goes. The box shows no button for this (owner's
   request); one only screen readers find covers phones without Tab or the slide. They go round once and rest, and don't turn by themselves under reduced motion. Nothing is sent until
   the person sends it. `src/modules/ai/suggestions.ts` decides what is offered, without the AI.
7. *Tab is never a trap.* It is only taken with the cursor at the end of the text and something to
   offer, so a second Tab, or Shift+Tab at any time, leaves the box.
8. *The mark stands alone in the header*, with no circle behind it.

**Consequences.** The window sits under dialogs (z-index 39, launcher 40, dialogs 50). The browser
tests set a placeholder AI key so the launcher shows; no test sends a question.

## ADR-148 — Automations anyone can set up: say it in words, read it back, turn it on

**Status.** Accepted (2026-12-26). Extends ADR-114. Builds on ADR-074 (Gemini, preview only),
ADR-077 (payment reminders) and ADR-036 (review links).

**Context.** The owner wants automation to be one of Meroidea's main strengths for small businesses:
people who are not technical describe what they want in plain English, the system builds a working
flow, and it asks when it needs an answer or permission. ADR-114 had three triggers and four steps,
nothing that reached a customer, no waiting, and a form that assumed the person knew the terms.

**Decision.**
1. *Words in, rule out* (`ai/meroai-automations.ts`, `automations/draft.ts`). MeroAI gets the
   conversation and what this business has, by name: triggers, steps, stages, people, roles. No ids
   and no customer. It answers with a rule, one question, or "cannot". Our code finds each name
   among the real records and asks when it fits none or several, then runs the form's own checks. A
   slip the person can't help with goes back to the model, up to three tries. So a rule can't point
   at something made up, and nothing gets in that the form would refuse.
2. *Read back by code, not by the model* (`describe.ts`). The flow on screen is written from the
   rule that will run. Nothing is saved until the person presses "Turn it on".
3. *It works without MeroAI.* Ready-made automations (`recipes.ts`) cover the usual cases and are
   offered only when the business and the person have what they need. The form does everything.
4. *Triggers and steps* are one list (`catalog.ts`) that the form, MeroAI and the runner share. New
   triggers: a new contact (not an import), birthday, unanswered or accepted quote, overdue or paid
   invoice, late task, ticket, review, leave request, and a set time. New steps: email the customer,
   payment reminder, business summary, wait.
5. *Emails to customers ask first.* `askFirst` is on unless the person says otherwise. The run stops,
   the person it runs as is told once, and the page shows the exact email to change, send or refuse.
   It goes in the name of whoever sends it, with their permissions. The database hands the run to one
   person (`app.automation_answer`) before anything is sent, so two people can't send it twice. If
   sending fails it comes back. Fourteen days unanswered and it is dropped.
6. *Existing rules hold.* Emails go through `sendContactEmail` and `sendInvoiceReminder`, so "do not
   email", daily limits, the timeline and the audit log apply. Marketing goes only to people who
   agreed and says how to stop (Spam Act 2003); offers, greetings and review requests count as
   marketing. A reminder's amounts come from the invoice, never from the model.
7. *Waits check before going on.* Hours are exact; days end at 9am the business's time. Then the
   record is read again: an invoice paid, a quote answered, a task done, an opportunity moved on, or
   the rule switched off stops the run and says why.
8. *No pile when switching on.* Clock triggers look back at most six days and never before the rule
   was switched on. Each finds a record once per rule.
9. *Nobody learns more than they may.* Saving needs the permission of what the rule watches. A
   summary is worked out for each reader with their own permissions. Emails to staff say only that
   something is waiting.
10. *The clock.* A Vercel Schedule calls `/api/cron/automations` hourly with `CRON_SECRET`. Schedules
    run on Hobby (every 15 minutes at most, up to 15 minutes late), which ADR-114's daily cron could
    not. It is a path, not a private function, because that would need the `@vercel/schedules`
    package. The daily cron and the sweep while people work remain.
11. *No loops.* A late task can only notify, since a task it made could fall due in turn. No step
    creates a contact, or changes a stage, stock, an invoice or a quote.
12. *Interrupted runs* are reported and never redone: an email may already have gone.

**Consequences.** Schedules are in beta at Vercel; if they stop, set times and overdue checks fall
back to when people use the app and once a day. A set time can be up to about 20 minutes late.
An invoice has no contact, so an email after "invoice paid" goes to the one contact with the same
address, or is not sent. A saved automation is changed by hand, not by words. The page counts steps
done; it makes no claim about time saved.

## ADR-149 — Analytics: the public website, the platform, and each business

**Status.** Accepted (2026-12-27, owner's request: all three, with website visits measured inside
Meroidea). Extends ADR-029, ADR-052 and ADR-120.

**Context.** Nothing measured the public website: no visits, sources or enquiry rate. The console
could not say which businesses use what they have. And the dashboard's charts are about
opportunities, so a shop or restaurant without them had no trends at all.

**Decision.**
1. *Website: visits, not people.* A visit is a page load that arrives from outside the site and is
   not a reload or the Back button. That needs no cookie, storage, fingerprint or hash of the
   address, so nothing kept can identify anyone. The cost is that returning people cannot be told
   from new ones, and the page says so.
2. *What is counted* (`website_events`): pages, the contact form coming into view, and the form being
   started, with the source, campaign, device and country. Enquiries carry the source of the visit
   they were sent from, so sources can be judged by enquiries and not only by visits.
3. *What is not*: programs that say what they are, and anyone signed in, since customers' staff pass
   the home page on their way to work. Programs that pretend to be people are counted.
4. *Our own endpoint* (`/api/visits`), not a vendor: no new company receives data, no new dependency.
5. *Use of Meroidea* is counted from the audit log businesses already keep, so it covers the past and
   records nothing new about staff. Counts and last-active days only. Support visits are left out.
   People who only read are not in the log, and an automation counts as the person it runs as; the
   page says both. A business is *gone quiet* after 14 days with nothing recorded. Sign-ins are not
   shown: they are not logged, and people stay signed in for weeks.
6. *Insight → Analytics* for a business: takings, hours, invoices, expenses, new contacts,
   opportunities, tickets and reviews, each only with its feature and its own page's permission,
   under RLS. It opens with `reports.library`, so no new permission. It is a live view like the
   dashboard, so it is not in the report access log, and it has no download; reports do that.
7. *Comparisons are honest.* Every period is set against the one before (a year against the same
   months a year earlier). Where counting had not started, or there was nothing, no line or
   percentage is drawn.
8. *Charts are our own SVG* (`src/components/charts`), one measure and one axis each, with a table of
   the same numbers. Recharts stays approved but not installed: it brings Redux Toolkit with it, and
   one line chart does not need it.

**Consequences.** Figures are read straight from the tables; if a query is measured slow, roll days up
then. The website figures start on the day this is released.

## ADR-150 — Calendar: click a day, notes, and reminders that remind

**Status.** Accepted (2026-12-28, owner's request). Extends ADR-141.

**Decision.**
1. *Click a day to add to it.* On a phone, choose the day, then "Add to this day". The day's plus button stays,
   for the keyboard.
2. *A note is its own kind*, and reminders and notes have their own colour and filter.
3. *Reminders and notes are one moment*: a day and at most one time, stored as a start and an equal end. They
   have no finish, last day or place, so the form is short.
4. *A reminder notifies in Meroidea* when it is due, or at 8:00 am with no time. It goes to its owner and to
   whoever it is shared with. A private one reaches its owner only. One whose time has already passed is refused,
   because it would be saved and never remind anyone.
5. *The database raises them* (`app.calendar_reminder_sweep`, every five minutes), like the ticket targets: the
   hosting plan's own schedule runs hourly at best. So one can arrive up to five minutes late.
6. *Support seats still cannot add*, and the page now says so instead of only leaving the button out.

**Not built.** Emails or phone alerts for reminders, and choosing how long ahead to be reminded.

## ADR-151 — Notifications open under the bell, not on a page of their own

**Status.** Accepted (2026-12-28, owner's request). Extends ADR-128 and ADR-132; replaces "email not" in
ADR-128 item 1 and its once a minute in item 2.

**Decision.**
1. *The bell opens the notices over the current page*, which is lightly blurred behind them. Someone checking a notice
   keeps their place and anything half typed.
2. *Opening a notice* goes to what it is about and marks it read. *Dismissing* it (its button, a swipe on a
   touch screen, or "Clear all") marks it read and takes it off the list.
3. *Nothing is deleted.* The latest ones already dealt with are behind "Show earlier", so a wrong swipe loses
   nothing, and an alert that has been raised once is not raised again.
4. *"Clear all" clears what was on the screen*, by id. One that arrives in between stays unread.
5. *`/notifications` still works*, because emails link to it: it opens the panel over My Day.
6. *Read when opened*, from `/api/notifications`, so pages do not carry a list most people will not open.
7. *A new notice pops up* below the bell for three seconds, on any page, and then waits under the bell unread.
   Pointing at it or reaching it by keyboard keeps it there. It can be opened or dismissed like the rest. What
   was waiting before the page opened does not pop up, nor does one about the page already on screen, and
   at most three show at once.
8. *A received email is a notice too*: "New email from" its sender, opening that thread, to the same people as
   a chat message. Each email counts as new, even in a thread already unread. Not told: a sender marked "Not a
   customer", and earlier mail brought in when a mailbox is first read. The subject and words stay out of it.
9. *Checked every half minute* while the tab is in view, which also reads the business's own mailboxes when due
   (every two minutes, ADR-117). So a pop-up follows a Meroidea inbox email within about half a minute and an
   own-mailbox email within about three. Realtime stays for the inbox only (ADR-065).

## ADR-152 — ABN Lookup: checking a business against the Australian Business Register

**Status.** Accepted (2026-12-31, owner's request). Completes what ADR-047 left for later.

**Context.** The ABN check digit catches typing errors only. An ABN that was never issued, has been
cancelled, or belongs to another business passed, and payslips, invoices and activity statements are
issued under it.

**Decision.**
1. *The register's own free JSON service*, called from `src/server/abn-lookup.ts` with a GUID
   (`ABN_LOOKUP_GUID`, server only). No reseller, no new dependency. The GUID travels in the address, so
   neither the address nor a failed request's message is ever logged.
2. *Find, then fill.* On the onboarding form and a business's details, the platform owner types an ABN,
   an ACN or a name and sees legal name, status, kind of entity, GST, location and business names. "Use
   these details" fills the form; a business name already typed is kept.
3. *Checked again when saved*, because the screen can be skipped. Never issued or cancelled is refused.
   Only a new ABN is checked, so a business whose ABN later lapses can still be edited.
4. *An outage never blocks.* If the register is not connected or does not answer, the save goes on and
   the business's audit log says so (`abnCheck`: `active`, `register unavailable`, `not connected`),
   with the registered name when there is one.
5. *A name that does not match warns, and does not refuse.* The register stopped collecting
   trading names in 2012 and sole traders are listed under their own name, so a true business can fail to match.
6. *Failures are not answers.* The service replies HTTP 200 to everything. Only "No record found" counts
   as not found; any other message, such as a refused GUID, is an error.
7. *Nothing is copied.* Only what the owner saves is kept, and there is no cache.

**Consequences.** This shows an ABN is current and whose it is; it does not show that the person signing
up is that business. ABN Lookup is a public copy of the register and can lag it. The response format was
taken from published clients, because the register's site could not be reached while this was built: try
one lookup with the real GUID before relying on it. Contractors, taxable-payment payees and CRM
organizations are not looked up yet; opening this to businesses needs a per-business rate limit, since
they would share one GUID.

## ADR-153 — Pre-release test: payroll holds until tax is settled, and pages refuse with "not found"

**Status.** Accepted (2026-12-31, from the full journey test before commercial release).

**Context.** Driving a hire from contract to payslip in a browser showed that the notes made while
authorising a roster (tax to enter by hand, payslips to check) were kept only on the form, which the page
replaced at once. Nobody saw them, and a payslip with $0 tax could be released. Only MeroAI's route
(ADR-083) stopped.

**Decision.**
1. *The notes are saved on the draft payslip* (`tax_note`, `review_notes`) and shown on the pay run until
   it is released.
2. *`releasePayslips` refuses while any draft has a `tax_note`.* Entering an amount, or confirming the one
   shown (zero can be right), clears it. The rule is in the service, so every route has it. Drafts made
   before this with an untouched zero are asked about too.
3. *Weekend and public-holiday loadings always reach pay.* They were dropped, silently, when whoever
   ran payroll could not see rosters. `rosterRulesForPay` reads them for pay whatever that person sees.
4. *A national public holiday missing from the business's list is pointed out* before authorising and on
   each payslip that worked it. The list starts empty and pay follows it. It is not filled in or paid
   automatically: substitute days and state holidays differ, and the business decides.
5. *A page someone may not open answers 404*, inside the workspace (`requirePageAccess`). It used to fail
   with a 500, so an ordinary refusal looked like a fault to the person and in the error log.
6. *Sign-in cookies are `Secure` in production* (`src/lib/auth-cookies.ts`), from server and browser alike.

**Consequences.** State public holidays, and national ones moved to a weekday, are still not pointed out.
Someone with no award on their contract gets no note about penalty rates.
