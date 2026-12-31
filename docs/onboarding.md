# Sign-up, Provisioning & Onboarding

> **How it works today (ADR-029, ADR-047, ADR-123).** Self-serve sign-up is closed, in the app
> and on the auth server itself; platform owners get their own login from
> `npm run platform:owner`. The platform owner
> onboards each business from `/platform/new`: name, legal name, ABN, type, primary contact,
> the admin's name and email, optional clock-in location, and features. Those identity details
> are locked to the platform console. With `ABN_LOOKUP_GUID` set, the form finds the business on the
> Australian Business Register by ABN, ACN or name and fills in its details, and a cancelled or
> never-issued ABN is refused (ADR-152). The business starts as `awaiting_agreement`; its admin is
> emailed a one-time link to read and accept the current service agreement (typed name, version,
> time, IP and browser are recorded), which opens the workspace and takes them straight to
> choosing their own password. Nobody else ever knows it. The admin then adds staff
> (ADR-031). Agreement versions are published at `/platform/agreement`. The self-serve flow
> below is kept as the design for if sign-up reopens.
>
> **Features are modules and sub-modules (ADR-118).** The console shows the nine modules of the
> sidebar, each with its sub-modules; the owner ticks a whole module or single sub-modules (only
> Documents under Work, say). What a sub-module needs is switched on with it, and what needs a
> removed one goes with it. Dashboard, My Day, Settings and the Audit log are always included.
>
> **Features after onboarding.** The platform owner switches features on or off at any time on
> the business's page in the console (`/platform/[id]` → Features). The business's audit log
> records which were added and removed. When a business in use (`trialing`, `active`,
> `past_due`) gets a feature switched on, each of its Admins is told: by a notice that stays on
> their dashboard until dismissed (a `features_enabled` notification) and by an email. Both
> point to Settings → Roles, because built-in roles already hold the new permissions but roles
> the business created itself do not. Switching a feature off is not announced.

How a company becomes a Meroidea workspace, and how its people get in. This is the flow the
marketing site promises, so it is core product, not a Phase 3 extra (ADR-021).

```
meroidea.com (marketing)
        │  Start free
        ▼
 1. Create account        email + password (Supabase Auth), email verification
        │
 2. Tell us about the company   name · industry · team size · country/timezone/currency
        │
 3. Provisioning (one transaction)
        │   tenant + slug · industry template · owner membership · default team
        │   trial started · welcome email
        ▼
 4. Admin dashboard  ──►  setup checklist: brand it · shape the pipeline · invite the team · import
        │
 5. Invitations      ──►  branded email, one-time link (7 days)
        ▼
 6. {slug}.meroidea.app   the company's own branded entry page — never the Meroidea marketing site
        │   accept invite → set password → land in their workspace
        ▼
 7. Daily use, scoped by the role the admin chose
```

---

## 1. Create account

- Email + password via Supabase Auth (SSO later). Public sign-up is **open** on the marketing
  site; it is still closed inside existing workspaces, where only admins add people.
- Email verification is required before **invitations can be sent** or billing starts. The
  workspace itself is created straight away so the founder isn't left waiting.
- Abuse control: rate limit sign-ups per IP, block disposable-domain sign-ups, and cap
  unverified workspaces to a single seat.

## 2. Company profile (the questions that shape the workspace)

| Field | Stored as | Used for |
|---|---|---|
| Company name | `tenants.name` | Branding, emails, workspace title |
| Workspace address | `tenants.slug` | `{slug}.meroidea.app`, invite links |
| Industry / what the company does | `tenants.industry` | **Chooses the starting template** |
| Team size | `tenants.settings.teamSize` | Plan suggestion, seat default, onboarding copy |
| Country / timezone / currency | `tenants.default_country`, `timezone`, `default_currency` | Dates, money, phone parsing |
| How they work today (spreadsheet, another CRM, nothing) | `tenants.settings.migratingFrom` | Import prompts in the checklist |

Slug rules: lowercase, 3–40 chars, `[a-z0-9-]`, generated from the company name, collision gets
a numeric suffix, and a **reserved list** (`app`, `www`, `admin`, `api`, `help`, `status`,
`mail`, `billing`, `support`, `docs`, `blog`, `meroidea`…) is refused. Changing a slug later is
an admin action that keeps the old one redirecting for 30 days.

## 3. Provisioning

`provisionTenant(input)` runs with `adminDb` in **one transaction** — if any step fails, no
half-built workspace is left behind:

1. `tenants` row (name, slug, industry, locale settings, `status = 'trialing'`).
2. Apply the **industry template** (§3.1).
3. `users` row (if new) + `tenant_memberships` row with the system `owner` role, status `active`.
4. Default team named after the company; owner is its manager.
5. `tenant_subscriptions` row: plan `trial`, 14 days, no card required.
6. Optional sample data if the user ticks "add example records so I can look around" —
   tagged `is_sample = true` so **Settings → Remove sample data** deletes it in one click.
7. Audit entry `tenant.provisioned`, welcome email queued.

### 3.1 Industry templates

A template is a JSON pack in `src/lib/templates/`, versioned in code and applied as ordinary
tenant data — never as special-cased logic:

```
template = {
  labels:        { contact, opportunity, opportunityItem, organization, product },
  pipelines:     [{ name, objectType, stages[] }],
  leadSources:   [...], lostReasons: [...],
  documentTypes: [{ name, level, isRequired }],
  customFields:  [{ entityType, key, label, fieldType, options }],
  roles:         [owner, manager, member, support] + default scopes,
  sampleData:    optional
}
```

Shipped templates: **General business** (default), Education agency, Real estate, Recruitment,
Clinic/practice, Professional services. Picking one is a starting point, not a lock-in — every
label, stage and field stays editable, and an admin can switch template later (new objects are
added; nothing is deleted).

## 4. Admin dashboard — the CEO's first screen

Opens on a **setup checklist** with progress, each item deep-linking into settings:

1. Add your logo and brand colour → the workspace and its emails start looking like the company.
2. Check your pipeline stages → template stages shown, editable inline.
3. Add the fields you track → suggested fields from the template.
4. **Invite your team** → §5.
5. Import your contacts → CSV/Excel wizard.
6. Add billing → only needed before the trial ends.

**As built (ADR-113):** the dashboard shows the admin (`settings.manage`, never a support seat)
a "Set up {business}" card until every step is done or they hide it: logo or colour, contact
details, trading hours (only with the roster feature) and adding a second person. Pipeline,
fields and import are covered by the CRM's own "Get your workspace running" card; billing is
manual (ADR-057).

Beyond the checklist the admin area holds: people & roles, teams, pipelines & stages, custom
fields, labels, document types, lead sources, branding, import/export, billing & seats, audit
log, and workspace settings (timezone, currency, data retention).

## 5. Inviting people

- Admin enters email(s), picks a **role** (which carries permission scopes) and an optional
  **team**; bulk paste and CSV are supported.
- Seat check runs first: at the seat limit, the invite is blocked with a clear upgrade path.
- An `invitations` row is created with a **hashed** single-use token, 7-day expiry.
- The email is sent by our transactional provider, **branded for the company** (their logo,
  their colour, "Sarah invited you to join *Company A* on Meroidea"), and links to
  `https://{slug}.meroidea.app/invite/{token}`.
- Admin can resend (rate-limited) or revoke; the list shows invited / accepted / expired.

**As built (ADR-031, ADR-113):** an admin adds a person with a role; Supabase sends no invite,
the person gets a one-time link to choose their own password, emailed in the business's colour
and logo and naming its sign-in page. The seat check runs before the login is created: at the
limit set by the platform owner the add (and a reactivation, and a login chosen at hire) is
refused with "Your business is using all N of its seats", and the database trigger refuses it
too. Support seats never count. There is no `invitations` table or plan upgrade path.

### Accepting

1. Link opens the **company's branded page**, not the Meroidea marketing site.
2. Token is validated: exists, unexpired, unrevoked, unused. Failures show a "ask your admin to
   resend" page — never a message that reveals whether an email is registered.
3. The person sets a password (or signs in if they already have a Meroidea account, e.g. staff
   at two workspaces), accepts terms, and the membership flips to `active`.
4. They land in **their workspace**, scoped by the role the admin chose, with a short tour.
5. `invitations.accepted_at` set, audit entry `membership.accepted`.

## 6. The company's own front door

Every workspace answers on its own address; the Meroidea marketing site never appears to a
member of a workspace:

| Stage | Address | Notes |
|---|---|---|
| Now (built, ADR-113) | `crm.meroidea.com/w/{slug}` | no DNS change; the page resolves the slug |
| Next | `{slug}.meroidea.com` (or a dedicated domain) | wildcard DNS + TLS; slug resolved in `proxy.ts`, `/w/{slug}` kept as an alias |
| Later | `crm.companya.com` | custom domain via CNAME + verification, higher plan |

The entry page shows the company's logo, name and brand colour, a sign-in form, and password
reset — plus a discreet "Powered by Meroidea" that white-label plans can remove. Branding is
read from a small cached lookup (slug → id, name, logo, colour, status), so an unknown or
suspended slug renders a neutral page and never leaks another tenant's data.

As built: `src/modules/settings/public.ts` serves only an open business. An unknown, suspended
or not-yet-accepted business gets the same plain "Sign in" page and the same 404 for its logo.
Signing in there opens that business when the person belongs to it; signing out returns them to
it; "Forgot password" there sends a branded email. The page is `noindex`. White-label removal of
"Powered by Meroidea" is not built.

## 7. Billing

> **Superseded by ADR-057.** Businesses pay the platform owner directly by bank transfer, and the
> platform owner suspends or reactivates a business by hand from the console. The Stripe design
> below is kept only for if online payment or self-serve sign-up comes back.

- Stripe Checkout for subscription, Customer Portal for card/invoice self-service (ADR-024).
- 14-day trial, no card. Trial end: read-only mode for 14 days, then export-only, with reminder
  emails at day 3, 1 and 0 — nothing is deleted.
- Plan entitlements are enforced server-side from `tenant_subscriptions`: seats, pipelines,
  features (partners/commissions, white-label, API), storage.
- `/api/webhooks/stripe` (signature-verified) keeps status, seats and period end in sync.

## 8. Emails

Transactional email moves into Phase 1 because invitations are the product's front door.

- Sent through our own provider (Resend or SES) on a verified domain with SPF, DKIM and DMARC —
  **not** Supabase's built-in mailer, which is rate-limited and can't carry tenant branding.
- Auth links are generated server-side (`auth.admin.generateLink`) and delivered in **our**
  templates so every email carries the workspace's branding and address.
- Templates: welcome, invitation, invitation reminder, password reset, email verification,
  seat/plan notices, trial reminders. All logged with `message_id` for support.

## 9. Data model additions

See `database.md` for columns. New tables: `invitations`, `tenant_subscriptions`,
`plan_entitlements` (code-defined), `reserved_slugs` (code-defined), plus
`tenants.industry`, `tenants.status` (`trialing | active | past_due | suspended | cancelled`),
`tenants.onboarding` (checklist state jsonb) and `is_sample` flags on seeded demo rows.

## 10. Open questions

1. Does self-serve sign-up open publicly at launch, or stay invite-only while we pilot?
   (Recommended: invite-only for the first weeks, same code path, a feature flag.)
2. Card required to start the trial, or after? (Recommended: after — fewer abandoned sign-ups.)
3. Can one person belong to several workspaces with one login? (The data model already allows it.)
4. Who else besides the owner can invite — managers within their team?
5. Does the workspace need SSO (Google/Microsoft) at launch, or is email + password enough?
6. What happens to a workspace that cancels: export window, then delete after how long?
