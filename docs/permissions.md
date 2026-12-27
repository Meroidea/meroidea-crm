# Permissions

## Model

```
auth user → users → tenant_memberships (tenant, role, team) → roles → role_permissions (permission, scope)
```

- **Permission** — a string key from the code catalog (`src/lib/permissions/catalog.ts`).
- **Scope** — for record permissions only:
  - `own` — records where `owner_user_id = me` (tasks: `assigned_to = me`)
  - `team` — records owned by members of my team(s) or teams I manage, plus `own`
  - `all` — every record in the tenant
- Child records inherit the parent's access: you can see an opportunity's activities,
  tasks, and documents if you can see the opportunity (subject to their own permission, e.g. `documents.download`).
- Unassigned records (`owner_user_id is null`) are visible to `all` scope, and to `own`/`team`
  scope when `tenant.settings.consultantCanSeeUnassigned` is true (a shared "claim a lead" queue).
- Roles are editable per tenant. The `owner` role is a system role and always keeps `users.manage`
  and `settings.manage` so a tenant can't lock itself out.
- **A business has three roles (ADR-048):** **Admin** (key `owner`), and two staff levels,
  **Manager** (`manager`) and **Staff** (`member`). Keys are what code and the database use and
  never change; the names are what people see. Businesses created before ADR-048 may also have a
  `support` role; new ones do not. A Manager sees everyone's published roster, assigns tasks to
  staff, approves time and leave, and works the business's day-to-day records; they do not see
  pay, hire, or change settings, people or roles. Staff see their own roster, payslips, time,
  leave and tasks, and the records they work on.
- Everyone added to a business joins its team (the one made when the business was created), so
  a Manager's `team` scope covers the staff they assign work to.

## Enforcement points

```ts
const ctx = await getTenantContext();                    // who, which tenant, grants
requirePermission(ctx, 'opportunities.edit');            // has the permission at any scope?
const where = scopeFilter(ctx, 'opportunities.view', opportunities);   // SQL condition for lists
await assertCanAccess(ctx, 'opportunities.edit', opp);  // single-record check → NOT_FOUND if outside scope
canViewField(ctx, 'contacts.view_sensitive');            // mask sensitive fields in DTOs
```

Every one of these lives in `src/lib/permissions/` and has unit tests. Modules never
re-implement scope logic.

**Nobody signs off their own pay.** Approving hours, leave or an expense claim needs someone
other than the person it pays, whatever their permissions: a manager cannot approve their own.
Only the Admin (`owner`) may approve their own. The rule is `maySignOffFor()` in
`src/lib/permissions/sign-off.ts`, applied in the services and used to hide the controls.

## Features come first (ADR-029)

Each permission family belongs to a sub-module the platform owner switches on per business
(`src/lib/features.ts`, nine modules and their sub-modules, ADR-118): `contacts`, `activities` →
**contacts**; `opportunities`, `revenue`, `products` → **opportunities**; `organizations` →
**organizations**; `documents` → **checklists**; `partners` → **partners**; `reports` →
**reports**; `contacts.import` alone → **imports**; `portal` → **client_portal**; `quotes` →
**quotes**; `purchasing` → **suppliers** (Orders share it, and also check the **orders** switch);
`employees` → **staff** (hiring is part of it, ADR-136); `automations` →
**automations**; `tasks` → **tasks**; `rosters` → **roster**; `timeoff` → **timeoff**;
`timesheets` → **timesheets**; `reviews` → **reviews**; `tickets` → **helpdesk**; `recruitment`,
`projects`, `productivity`, `expenses`, `concerns`, `training`, `inventory`, `invoices`, `payroll`,
`files`, `calendar`, `books`, `webhooks` → sub-modules of the same name. Leads and Pipeline have no family of
their own; their pages check the switch. `settings`, `users`, `roles` and `audit` are always
available. A grant whose
feature is off is dropped when the context is built, for every role including Admin, and the
database enforces the same rule: `app.has_permission` refuses it and the feature's own tables
hide their rows (ADR-038). The SQL copy of this map is `app.permission_feature`; a DB test keeps
the two identical.

**Platform owners** are not a role inside a business. They are named in `PLATFORM_ADMIN_EMAILS`
and work in `/platform`; inside a business they hold a temporary Admin seat marked as support.

## Catalog

| Key | Scoped | Meaning |
|---|---|---|
| `contacts.view` | ✓ | See contacts and their timeline |
| `contacts.create` | | Create contacts (owner defaults to self) |
| `contacts.edit` | ✓ | Edit contact fields |
| `contacts.delete` | ✓ | Soft-delete contacts |
| `contacts.assign` | ✓ | Change owner (within scope) |
| `contacts.view_sensitive` | | See DOB, passport number, and fields flagged sensitive |
| `contacts.import` | | Run CSV/Excel imports |
| `contacts.export` | | Export contact and lead lists as CSV, within view scope (audited) |
| `contacts.merge` | | Merge two records of the same person: the kept one fills its gaps and takes the other's timeline, tasks, opportunities and links (needs edit access to both; docs/leads.md §3.4) |
| `contacts.anonymize` | | Erase a person's personal data on request, everywhere it is held; cannot be undone (docs/leads.md §6.5) |
| `opportunities.view` | ✓ | See opportunities, board, list |
| `opportunities.create` | | Create opportunities |
| `opportunities.edit` | ✓ | Edit fields and move stages |
| `opportunities.delete` | ✓ | Soft-delete |
| `opportunities.assign` | ✓ | Change owner |
| `opportunities.export` | | Export (audited) |
| `opportunities.approve` | | Approve or decline a move into a stage that needs approval, and approve B2C conversions when the business asks for it, for opportunities in your `opportunities.view` scope (docs/leads.md §4.8, §5.4) |
| — opportunity items | | Follow the parent, within its record scope: seeing items needs `opportunities.view` on the opportunity; adding, changing and moving one needs `opportunities.edit` on it; removing one needs `opportunities.delete` on it. Revenue on items follows `revenue.view` on the opportunity. An item's owner gains no access by owning it: ops staff who handle an item still need access to the parent (ADR-058). |
| `revenue.view` | ✓ | See service fees, tuition, commission rates and expected revenue (masked otherwise) |
| `revenue.manage` 🟡 | | Record invoices/receipts in the revenue ledger |
| `activities.create` | | Log calls, emails, meetings, messages, notes on records you can see |
| `activities.edit_any` | | Edit/delete others' activities (own are editable for 24h by default) |
| `tasks.view` | ✓ | See tasks (`own` = assigned to me) |
| `tasks.manage` | ✓ | Create, edit, complete, cancel tasks |
| `tasks.assign_others` | | Assign tasks to other users |
| `documents.view` | | See the checklist and file names |
| `documents.upload` | | Upload files, and send or withdraw a link for the customer to upload requested documents (ADR-106 §16) |
| `documents.download` | | Download files of sensitive document types (every download is audited; files of types marked not sensitive need only `documents.view`) |
| `documents.verify` | | Mark requirements verified / rejected / waived, reopen them, and remove the last file of a verified one |
| `documents.delete` | | Soft-delete files |
| `partners.view` | | See partners and partner panels |
| `partners.manage` | | Create/edit partners and terms |
| `partners.view_commission` | | See commission terms and amounts |
| `organizations.view` / `organizations.manage` | | Organizations |
| `organizations.merge` | | Find and merge duplicate organizations: people links, partners, opportunities, items, tickets and activities move to the one kept (ADR-117). Needs `organizations.manage` too. Feature `organizations` |
| `sales.view` | | See the Daily sales list (ADR-117). Feature `daily_sales`. Enforced again by RLS on `daily_sales` |
| `sales.record` | | Type in, correct and remove a day's takings and post it to the books (posting also needs `books.record`, in the database too). A point-of-sale key acts with its saver's permissions (ADR-117). Feature `daily_sales` |
| `webhooks.manage` | | Settings › Webhooks: keys other systems send events in with (a point-of-sale key needs `sales.record`, an invoice-status key `invoices.manage`), outbound endpoints, test sends and retries (ADR-117). Feature `webhooks`, off by default |
| `products.manage` | | Products |
| `calendar.view` | | Open the calendar (ADR-141): their own dates, the ones shared with them, their role or everyone, and dates from other areas their role already covers (own shifts and public holidays with `rosters.view`; own approved leave with `timeoff.request`, everyone's with `timeoff.manage`; own tasks with `tasks.view`; projects due with `projects.view`). Feature `calendar`. Enforced again by RLS on `calendar_entries` |
| `calendar.create` | | Add dates, private or shared with chosen people, and change or remove their own. Nobody else can read a private date, the Admin included |
| `calendar.manage` | | Share dates with roles or everyone, see every date shared with a role, and change or remove shared ones someone else added |
| `calendar.birthdays` | | See current staff's birthdays from their staff records: name, day and month, never the year or age. Read through `app.staff_birthdays()`; the staff record still needs `employees.manage`. Off for Staff by default |
| `files.view` | | See the document library, open documents read-only, download any version |
| `files.edit` | | Edit documents in the browser editor and save new versions (ADR-108). Enforced again by RLS and `app.library_documents_guard`: no renaming, moving or deleting |
| `files.manage` | | Upload, create blank Word, Excel and PowerPoint files, rename, move and delete documents. Enforced again by RLS on `library_documents` |
| `files.request_signatures` | | Send library PDFs for electronic signature, place fields, resend links, void requests and download signed copies (ADR-094). Enforced again by RLS on `sign_requests`, `sign_request_signers`, `sign_request_fields`, `sign_request_events`. Signers need no permission: their link is the credential |
| `invoices.manage` | | Create, edit, send and void invoices; record and void payments (part payments, one payment across several invoices) and credit notes (ADR-061). Enforced again by RLS on `invoices`, `invoice_lines`, `invoice_payments`, `invoice_payment_allocations`, `invoice_credit_notes` |
| `quotes.view` | ✓ | See quotes (ADR-116). Feature `invoices`. Enforced again by RLS on `quotes`, `quote_lines` |
| `quotes.manage` | ✓ | Create and edit draft quotes, email or mark them sent, withdraw and remove them. Turning an accepted quote into an invoice also needs `invoices.manage`. Nobody signed in can accept or decline a quote: only the customer, in the client portal (`app.quotes_guard`) |
| `portal.share` | | Send or copy a client portal link for a contact or one opportunity, and close links (ADR-116). Feature `client_portal`, off by default. Enforced again by RLS on `portal_links` |
| `timeoff.request` | | Ask for leave, see and withdraw your own requests |
| `timeoff.manage` | | See everyone's requests, approve or decline, cancel approved leave, enter leave for someone else, manage leave types. Enforced again by RLS on `leave_requests` |
| `timesheets.clock` | | Clock in and out, add your own time by hand, see your own entries |
| `timesheets.manage` | | See, correct, approve and reject everyone's time, day by day against the roster; type what was worked when nobody clocked in; see the pay period and export approved time (pay figures only with `employees.manage`); needed with `payroll.manage` to pay from timesheets. Enforced again by RLS on `time_entries` |
| `recruitment.manage` | | Create and open jobs, read applicants and their résumés, move, rate, note and delete them. Enforced again by RLS |
| `projects.view` | | See projects and tasks, move your own tasks, time your own tasks |
| `projects.manage` | | Create and edit projects and tasks, assign people, move any task, see everyone's logged time |
| `productivity.view` | | Read the productivity report for everyone. Hours of a kind appear only if you may also see everyone's records of that kind |
| `reviews.view` | | Read customer reviews, the summary and the review links |
| `reviews.manage` | | Create and switch review links, mark reviews read or followed up, keep notes, remove a review |
| `social.view` | | Read the inbox: conversations and messages from connected email inboxes and Facebook, Instagram, WhatsApp and TikTok accounts, and the approved WhatsApp templates. The `social` family is usable while the `social`, `email_channel` or `live_chat` feature is on, and each account shows only while its own channel's feature is (ADR-070, ADR-072). Enforced again by RLS on every `social_*` table (ADR-064, ADR-066) |
| `social.reply` | | Reply from Meroidea within each platform's reply window (text, photos and files), write new emails from Compose to anyone from the business's inbox addresses, with Cc, Bcc, formatting, pictures and files (at most 200 recipients a day per person, ADR-089, ADR-090), keep their own drafts and signature, reply with formatting, Reply all and Forward, and get address suggestions from contacts they may see (ADR-091), send an approved WhatsApp template, assign a conversation to a colleague who can read the inbox, snooze it, mark it done, and link it to a contact the person can see; opening a conversation also sends the platform's read receipt (ADR-067). Also: leave private notes for colleagues in a conversation, and keep and use their own saved replies (ADR-068). In Email, delete threads to the Bin, restore them, and mark them important (ADR-093) |
| `social.manage` | | Connect and disconnect the business's social media accounts (Meta, WhatsApp Embedded Signup or TikTok) and create or remove email inboxes (ADR-070), create, refresh and delete WhatsApp templates, and choose per account whether unknown senders become new leads (ADR-068). Delete email threads in the Bin forever, one at a time or with Empty Bin (ADR-093) |
| `social.canned_manage` | | Write, change and delete the saved replies the whole team shares. Enforced again by RLS on `social_canned_responses` (ADR-068) |
| `tickets.work` | | See every ticket, create one, reply, add private notes, change status, priority, category and assignee; make a ticket from an inbox conversation (also needs `social.view`; replying there needs `social.reply`); set the ticket's organization and link the customer's opportunities (within `organizations.view` / `opportunities.view` and its scope); read the response targets (ADR-069) |
| `kb.manage` | | Write, publish and delete knowledge base articles and categories, open or close the public help portal, and read readers' feedback. Feature `knowledge_base`. People with `social.reply` or `tickets.work` can find published articles and send tracked links to them from replies (ADR-071) |
| `ai.use` | | Use the AI assistant (ADR-074): ask it to draft invoices, rosters and messages, review an attached document, and suggest next steps. Feature `ai_assistant`. Each tool is offered only with the permission of what it reads or drafts, at the person's own scope: invoices need `invoices.manage`, rosters `rosters.manage`, messages `contacts.view`, next steps `opportunities.view` or `tasks.view`. Approving a draft needs that same permission (and `activities.create` for a note), not `ai.use` Ask MeroAI on the roster page needs `ai.use` and `rosters.manage` (ADR-076). Ask MeroAI on the invoices page needs `ai.use` and `invoices.manage` (ADR-077). The roster agent needs `ai.use` and `rosters.manage`; its proposals are applied with `rosters.manage`, and Instant build needs only `rosters.manage` (ADR-079). Authorise with MeroAI on the timesheets pay period needs `ai.use` and `timesheets.manage` to prepare; the final authorisation needs `timesheets.manage` (ADR-082). Authorise timesheets with MeroAI on the roster needs `ai.use` and `timesheets.manage`; Run payroll with MeroAI needs `ai.use`, `payroll.manage` and `timesheets.manage` (ADR-084). MeroAI in Email needs `ai.use` and `social.view` to summarise and answer questions, and `social.reply` as well to write, reply and rewrite; saving a summary as a note needs `social.reply`, a follow-up as a task `tasks.manage` (ADR-092). MeroAI in Documents needs `ai.use` and `files.view` to ask about a document, and `files.edit` as well to write into it; it never writes into a PDF (ADR-112). |
| `tickets.manage` | | Switch the public contact form on or off, delete tickets, and set the response targets: targets by priority, at-risk point, escalation person and business hours (ADR-069) |
| `concerns.raise` | | Ask managers or the admin a question (about a payslip of your own, too), follow it, reply, mark it resolved or reopen it (ADR-049) |
| `concerns.handle` | | Read, answer and change the status of questions sent to managers. Never those sent to the admin only. Enforced again by RLS on `concerns` / `concern_messages` |
| `concerns.handle_all` | | Read, answer and change the status of every question, including those sent to the admin only and those about a payslip |
| `training.learn` | | See and complete your own assigned training, and your own results (ADR-050) |
| `training.view_all` | | See everyone's training progress, per person and per course. Enforced again by RLS and `app.training_progress` |
| `training.manage` | | Write courses, modules and quizzes (including the right answers), publish and archive them, and assign them by role, department or person |
| `payroll.manage` | | Authorise a roster for pay, check and correct tax withheld (worked out only with `employees.view_sensitive`, ADR-055), release payslips, and read every payslip. Everyone can read their own released payslips without it (RLS on `payslips`) |
| `books.view` | | See the books: accounts, transactions, the reports, and the entries behind an invoice or payslip. Enforced again by RLS on every `ledger_*` table (ADR-060) |
| `books.view_payroll` | | See entries posted from payroll (wages, PAYG withheld, super). Without it those whole entries are hidden by RLS, so reports still balance and say so |
| `books.record` | | Record money in, money out and transfers, void them, and record net pay as paid (with `books.view_payroll`); enter, pay, credit and void supplier bills (ADR-062). Checked again inside `app.ledger_post_entry` and by RLS on the `ledger_bill*` tables |
| `books.journal` | | Post manual journals, flagged as adjusting journals if wanted (accountant level) |
| `books.export` | | Download reports and account transactions as CSV (audited) |
| `books.manage` | | Set up the books, edit the chart of accounts and tax codes, opening balances, financial year, posting accounts and the lock date; post on or before the lock date |
| `books.tax` | | GST and BAS settings; save a statement's adjustments; record a statement as lodged (which keeps its labels, moves the lock date to the period end and posts the settlement) and void that record (ADR-095). Checked again inside `app.bas_lodge` / `app.bas_void` and by RLS on `bas_settings` / `bas_returns`. Lodging with the ATO itself happens outside Meroidea |
| `purchasing.manage` | | See and manage suppliers and their price lists, and place, re-send and cancel orders. Enforced again by RLS on `suppliers`, `supplier_items`, `purchase_orders`, `purchase_order_lines` |
| `inventory.view` | | See stock items, quantities, values and each item's history |
| `inventory.manage` | | Add and edit items, archive them, and record stock changes. Enforced again by RLS on the `inventory_*` tables |
| `employees.manage` | | Hire, see employment records and contracts, send and withdraw offers; prepare, sign and withdraw changes to pay conditions (ADR-135; platform support can't sign); keep staff documents, notes and usual availability, and be told before a document expires (ADR-133). Enforced again by RLS on `employees` / `employment_contracts` / `employee_documents` / `employee_notes` / `employee_availability`. Confirms award levels and sees everyone's pay rates and award rates (ADR-140). Without it, a person sees only their own pay rates, allowances and documents, on Profile and password, and can send a new one in. On the profile, time, leave and pay each still need their own permission, and changing an access level or sending a password link needs `users.manage` |
| `employees.view_sensitive` | | See that tax, bank and super details exist and reveal the numbers (each reveal audited). With `employees.manage`, also record or replace a tax file number (ADR-134). Enforced again by RLS on `employee_payroll_details` |
| `rosters.view` | | See your own published shifts, the position each is in, and the workspace's loadings and public holidays |
| `rosters.view_all` | | See everyone's published shifts and who holds each position. Enforced by RLS on `roster_shifts` / `roster_team_members` |
| `rosters.manage` | | Create, edit, publish and delete rosters and shifts, including unpublished ones; manage positions, pay loadings, break rules and public holidays; email staff their roster. Enforced again by RLS on every roster table. Shift cost is shown only to someone who also holds `employees.manage`, because it is worked out from contract pay rates |
| `reports.view` | ✓ | Dashboards and reports, limited to scope |
| `reports.export` | | Download a library report as PDF or CSV (audited as an export, and kept in the report access log) |
| `reports.library` | | Open Insight → Reports, the report library (ADR-120). Also opens Insight → Analytics, where each area needs the permission of its own page (ADR-149). Each report there also needs its sub-modules and the permissions for the data it reads (`books.view`; `books.view_payroll` for the Payroll Summary; `books.tax` for TPAR and FBT; `inventory.view`; `productivity.view`; `training.view_all`; `reports.view` at its scope for Sales and Leads). Reading the report access log needs `audit.view` (Admin only) |
| `automations.manage` | | Automations, a main module at `/automations` (ADR-114, ADR-119, ADR-148): create, change, switch on or off and delete rules, read their log, and send or refuse the emails they prepare. What a rule may watch also needs that record's own permission (`TRIGGER_PERMISSION`), such as `invoices.manage` for invoices; an email about a customer outside the person's reach shows no words and can't be sent by them. Describing one in words needs `ai.use` as well. A rule runs as whoever last saved or switched it on, with their permissions at run time |
| `settings.manage` | | Pipelines, stages, sources, lost reasons, document types, custom fields, labels, branding, and the business's trading hours (ADR-076; everyone in the business can read them) |
| `users.manage` | | Invite, deactivate, change role/team. Only an Admin can send a password link to an Admin, or be handed one that could not be emailed (ADR-143), or reset someone's two-step sign-in (ADR-144) |
| `roles.manage` | | Edit roles and their permissions |
| `audit.view` | | Audit log viewer and export (Settings › Audit log, `/settings/audit-log`). Enforced again by RLS on `audit_logs`, and it shows every value the log recorded whatever else the person may see. **Admin role only** (ADR-119): never offered in the roles editor, refused by `saveRole`, dropped from any other role's context, and refused in the database (`role_permissions_admin_only`) |

## Default role matrix (seed)

| Permission | Admin (`owner`) | Manager (`manager`) | Staff (`member`) | Support (`support`, businesses before ADR-048 only) |
|---|---|---|---|---|
| contacts.view | all | team | own | all |
| contacts.create | ✓ | ✓ | ✓ | |
| contacts.edit | all | team | own | all |
| contacts.delete | all | team | | |
| contacts.assign | all | team | | |
| contacts.view_sensitive | ✓ | ✓ | ✓ | ✓ |
| contacts.import | ✓ | ✓ | | |
| contacts.export | ✓ | ✓ | | |
| contacts.merge | ✓ | ✓ | | |
| contacts.anonymize | ✓ | | | |
| opportunities.view | all | team | own | all |
| opportunities.create | ✓ | ✓ | ✓ | |
| opportunities.edit | all | team | own | all |
| opportunities.delete | all | team | | |
| opportunities.assign | all | team | | |
| opportunities.export | ✓ | ✓ | | |
| opportunities.approve | ✓ | ✓ | | |
| revenue.view | all | team | own | |
| revenue.manage 🟡 | ✓ | | | |
| activities.create | ✓ | ✓ | ✓ | ✓ |
| activities.edit_any | ✓ | | | |
| tasks.view | all | team | own | own |
| tasks.manage | all | team | own | own |
| tasks.assign_others | ✓ | ✓ | | ✓ |
| documents.view / upload | ✓ | ✓ | ✓ | ✓ |
| documents.download | ✓ | ✓ | ✓ | ✓ |
| documents.verify | ✓ | ✓ | | ✓ |
| documents.delete | ✓ | | | |
| partners.view | ✓ | ✓ | ✓ | ✓ |
| partners.manage | ✓ | | | |
| partners.view_commission | ✓ | ✓ | | |
| organizations.view | ✓ | ✓ | ✓ | ✓ |
| organizations.manage | ✓ | ✓ | | |
| organizations.merge | ✓ | ✓ | | |
| sales.view | ✓ | ✓ | | |
| sales.record | ✓ | ✓ | | |
| webhooks.manage | ✓ | | | |
| products.manage | ✓ | | | |
| calendar.view | ✓ | ✓ | ✓ | |
| calendar.create | ✓ | ✓ | ✓ | |
| calendar.manage | ✓ | ✓ | | |
| calendar.birthdays | ✓ | ✓ | | |
| files.view | ✓ | ✓ | ✓ | ✓ |
| files.edit | ✓ | ✓ | ✓ | ✓ |
| files.manage | ✓ | ✓ | | |
| files.request_signatures | ✓ | ✓ | | |
| invoices.manage | ✓ | | | |
| quotes.view | all | team | own | |
| quotes.manage | all | team | own | |
| portal.share | ✓ | ✓ | ✓ | |
| timeoff.request | ✓ | ✓ | ✓ | ✓ |
| timeoff.manage | ✓ | ✓ | | |
| timesheets.clock | ✓ | ✓ | ✓ | ✓ |
| timesheets.manage | ✓ | ✓ | | |
| recruitment.manage | ✓ | ✓ | | |
| projects.view | ✓ | ✓ | ✓ | ✓ |
| projects.manage | ✓ | ✓ | | |
| productivity.view | ✓ | ✓ | | |
| reviews.view | ✓ | ✓ | | |
| reviews.manage | ✓ | ✓ | | |
| social.view | ✓ | ✓ | | |
| social.reply | ✓ | ✓ | | |
| social.manage | ✓ | | | |
| social.canned_manage | ✓ | ✓ | | |
| tickets.work | ✓ | ✓ | ✓ | ✓ |
| tickets.manage | ✓ | ✓ | | |
| kb.manage | ✓ | ✓ | | |
| ai.use | ✓ | ✓ | | |
| concerns.raise | ✓ | ✓ | ✓ | ✓ |
| concerns.handle | ✓ | ✓ | | |
| concerns.handle_all | ✓ | | | |
| training.learn | ✓ | ✓ | ✓ | ✓ |
| training.view_all | ✓ | ✓ | | |
| training.manage | ✓ | | | |
| payroll.manage | ✓ | | | |
| purchasing.manage | ✓ | | | |
| inventory.view | ✓ | ✓ | ✓ | ✓ |
| inventory.manage | ✓ | ✓ | | |
| employees.manage | ✓ | | | |
| employees.view_sensitive | ✓ | | | |
| rosters.view | ✓ | ✓ | ✓ | ✓ |
| rosters.view_all | ✓ | ✓ | | |
| rosters.manage | ✓ | | | |
| reports.view | all | team | own | |
| reports.export | ✓ | ✓ | | |
| reports.library | ✓ | ✓ | | |
| settings.manage | ✓ | | | |
| automations.manage | ✓ | ✓ | | |
| users.manage | ✓ | | | |
| roles.manage | ✓ | | | |
| audit.view | ✓ | | | |

Examples from the requirements, expressed in this model:
- *"Can view team's leads but not edit"* → `opportunities.view: team`, `opportunities.edit: own`.
- *"Can see reports but not contact details"* → `reports.view: all`, no `contacts.view_sensitive`
  (and optionally no `contacts.view` — reports show aggregates and owner names only).
- *Ops working on another consultant's application* → Ops role has `opportunities.edit: all`
  but no delete/assign/export. Record-level sharing (`record_shares`) is Phase 2 if needed.


## Sales team role templates (docs/leads.md §6.2)

Settings → Roles can start a role from a template; nothing is created until an Admin saves it,
and every permission stays editable. Templates live in `ROLE_TEMPLATES`
(`src/lib/permissions/catalog.ts`).

| Template | Shape |
|---|---|
| SDR / BDR | Own contacts and leads: add, edit, import, log activity, own tasks, see organizations, own reports. No opportunities |
| Sales rep | Own leads handed to them and own opportunities (with their revenue), organizations, documents, own reports |
| Customer relations | Works B2C leads directly: own contacts and opportunities, activity, tasks, documents, own reports |
| Stage team (e.g. delivery) | Own opportunities in the stages they look after, activity and tasks, documents to view |
| Read only | Sees every record and report (`all`), changes nothing |

A lead counts as the responsibility of its owner, its originator (the SDR who handed it over) and
the rep it was handed to; `own` and `team` scopes include all three.

## Bookkeeping role templates (ADR-060)

Not created automatically; an admin adds one from Settings → Roles. Admin holds every `books.*`
permission. Manager and Staff hold none: managers do not see pay, and the books show it.

| Template | Grants |
|---|---|
| Bookkeeper | `books.view`, `books.record`, `books.export` |
| Accountant or tax agent | `books.view`, `books.view_payroll`, `books.journal`, `books.export`, `books.tax` |
| Books viewer | `books.view` |

## Required tests (tests/db/permissions.test.ts)

- Consultant A cannot list, open, edit, or export Consultant B's contact or opportunity (gets NOT_FOUND).
- Manager sees their team's opportunities, not another team's.
- Consultant without `contacts.view_sensitive` receives DTOs with DOB/passport masked.
- Duplicate check tells Consultant A "exists, owned by B" without returning B's record fields.
- User in tenant A cannot read any tenant B row (see `database.md` §11).
- Deactivated membership → UNAUTHENTICATED/FORBIDDEN on every action.

## Who sees what in Settings (ADR-119)

Settings is open to everyone. Each page in `SETTINGS_SECTIONS` (`src/modules/settings/sections.ts`)
names the permission, feature and (for the audit log) Admin-only rule that opens it; the overview,
the side menu, the command bar and the page guard all use that one list.

| Page | Needs |
|---|---|
| Profile and password | everyone |
| Email signature | `social.reply` + Email |
| Business details, Logo and colour, Opening hours | `settings.manage` |
| Team members | `users.manage` |
| Roles and permissions | `roles.manage` |
| Leads and sources | `settings.manage` + Contacts ("Sources" without Leads) |
| Pipelines and stages (with Lost reasons) | `settings.manage` + Opportunities |
| Document checklists | `settings.manage` + Checklists |
| Fields and names, Email templates and sequences | `settings.manage` + Contacts |
| Website forms | `settings.manage` + Leads |
| Connected accounts | `social.manage` + Social media, Live chat or Email |
| WhatsApp templates | `social.manage` + Social media |
| Helpdesk response times | `tickets.manage` + Helpdesk |
| Bookkeeping | `books.view` + Books (changes need `books.manage`) |
| Webhooks | `webhooks.manage` + Webhooks |
| Audit log | the Admin role only (`audit.view`) |

With the default roles: Staff see Profile and password; Managers add Helpdesk response times;
the Admin sees every page whose feature is on.

