---
paths:
  - "src/**"
  - "drizzle/**"
---

# Security rules

This CRM stores passports, transcripts, dates of birth and contact details. Treat every
change as touching sensitive personal data.

## Authentication

- Supabase Auth only. Never store passwords, hash passwords, or build sessions.
- On the server, trust `supabase.auth.getClaims()` / `getUser()` — never `getSession()`
  (its contents come from a cookie and are not verified).
- Sign-up is off on the auth server itself (ADR-123): `[auth] enable_signup = false` in
  `supabase/config.toml` and in the production project, checked by `tests/db/auth-signup.test.ts`
  and warned about on `/platform`. Never turn it back on, and never add a path that calls
  `auth.signUp`: the publishable key is public, so any app-level gate is bypassed. Logins are made
  only on the server with the secret key; platform owners get theirs from `npm run platform:owner`.
  Keep `[auth.email] enable_signup` on (off, it disables password sign-in entirely).
- People are added by an admin (`src/modules/access`, guarded by
  `users.manage`), who never sets or sees a password: the person gets a one-time link
  (`/auth/confirm` → `/set-password`) to choose their own. The link is emailed when email is set
  up; otherwise it is shown once to the admin and never stored.
- "Forgot password" always answers the same way, whether or not the address has a login.
- Deactivating a membership removes access at once (`loadTenantContext` needs `status = 'active'`)
  and keeps the person's history. A person cannot deactivate themselves.

## Authorization (every mutation and every sensitive read)

1. `getTenantContext()` → `{ userId, tenantId, membershipId, roleKey, permissions, teamIds }`.
   Throws `UNAUTHENTICATED` if no valid session, `FORBIDDEN` if no active membership.
2. `requirePermission(ctx, key)`, or `requirePageAccess(ctx, key)` in a page, which answers "not found"
   (404) instead of failing (ADR-153); for records also `assertCanAccess(ctx, key, record)`.
3. Zod-parse all input. Never spread raw input into an insert/update.
4. Return `NOT_FOUND` (not `FORBIDDEN`) for records outside the user's scope — don't leak existence.

## Data exposure

- `public.users.email` is a profile copy. Anything that decides who a login is (password links,
  linking a hire to an existing login, platform owners) reads the verified email from Supabase
  Auth (`auth.users` / `auth.admin.getUserById` / `auth.getUser()`), never `public.users` (ADR-059).
- Security headers live in `next.config.ts`: no page may be framed by another site except website
  forms (`/f/*`), and pages whose address carries a one-time secret send no referrer.
- `src/server/**` and every `service.ts`, `queries.ts`, `actions.ts` start with `import 'server-only'`
  (actions files use `'use server'` which implies server, but still never import admin clients into them).
- Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` may be public.
- Every table has RLS enabled with no `anon` policies. Supabase exposes the `public` schema
  over its REST API with the public key — a table without RLS is a public data leak.
- Select only the columns a view needs. Sensitive fields (DOB, passport number, document
  files) require `contacts.view_sensitive` / `documents.download`.
- Never put personal data in URLs, query strings, logs, or error messages.

## Files

- Storage bucket `documents` is private. No storage policies for `anon`/`authenticated`.
- Uploads: server checks permission, then issues a signed upload URL for a server-chosen
  path `{tenant_id}/{entity_type}/{entity_id}/{uuid}`. Client-supplied paths are never trusted.
- Downloads: server checks permission, writes an audit row, returns a signed URL valid ≤ 60s.
- Validate MIME type and size server-side (allow-list: pdf, jpg, png, webp, heic, docx; ≤ 15 MB).
- Record documents (`src/modules/documents`, ADR-106) go only under
  `{tenant_id}/contacts/{contact_id}/`; `finishDocumentUpload` re-checks that path, the size and
  the leading bytes and deletes what it refuses, but never an object a document already names
  (`pathAlreadyRecorded`: a replayed finish step must not destroy a saved file). Keep `documents_guard` and
  `document_requirements_guard`: decisions need `documents.verify` in the database too, and a
  removed file is never brought back. A contact-level document reached through an opportunity
  must check that opportunity belongs to the same contact (`assertBelongsVisible`).
  `src/modules/documents/upload-sweep.ts` (called only by `/api/cron/document-uploads` with
  `CRON_SECRET`) and `src/modules/documents/public.ts` are the only documents code that may use
  `adminDb`. The sweep removes only objects with the checklist or staff path shape, a day old, that
  no `documents` or `employee_documents` row names.
- Staff documents (`src/modules/staff-files`, ADR-133) go only under
  `{tenant_id}/staff/{employee_id}/`, with the same checks when the upload finishes. The person is
  taken from the session when they act on their own record, never from the caller. They never see
  notes, availability or category `other`, in the app, a reminder or an email. Titles and note text
  never go in `audit_logs`. `staff-files/reminders.ts` is the only code there that may use `adminDb`.
- Customer upload links (ADR-106 §16): `documents/public.ts` starts from the link's hash and never
  takes a tenant, contact, opportunity or request id from the caller; a checklist item id is
  checked against the request's own items. The link only takes files: never return a file, a file
  name, notes, a rejection reason or the person's details from it. Keep the path regex, size and
  leading-bytes checks, the honeypot and both rate limits. Never grant sessions `token_hash` or
  any way to set `documents.document_request_id`. `/upload/*` sends no referrer and stays out of
  the request log.
- The document library (`src/modules/files`) accepts docx, xlsx, pptx and pdf only, and checks
  the file's leading bytes match its extension after upload; a mismatch is deleted from storage.
- Every uploaded or received file is scanned for hidden threats (ADR-109): `refuseUnsafeUpload`
  (`src/server/upload-scan.ts`) for staff and public uploads, `unsafeMediaMessage` /
  `downloadMedia` for channel media, `scanFile` for MeroAI attachments. A new upload path must call
  one of them before the file is recorded. A blocked file is deleted (never one a record already
  names) and audited as `block_upload` with the area and threat code only, never the file's name
  or content. Never send customer files to an outside scanning service without the owner's
  approval and a privacy review; never weaken a check to let one file through (ask instead).
  Show refusals with `uploadScan.refused` (the file's name stays in the browser; never send it to
  logs or audit rows).
- The browser editor (ADR-108) is a static site on its own origin, never the CRM's:
  - Keep its `connect-src 'self'` and `frame-ancestors` (`editor-host/build.mjs`), and the
    frame's sandbox without `allow-downloads`.
  - Post only to the editor's origin, and accept messages only from that origin and that frame.
  - Saves go only through `startSave`/`finishSave`: a server-chosen path, re-checked prefix,
    size and leading bytes, and the refused file deleted. Never accept a path the browser made up.
  - A version an e-signature request pinned is never replaced.
  - Opening a document in the editor is audited as a download.
  - Never send the editor a document by URL: the page fetches the one-minute link itself.
  - The editor's look and MeroAI's access come only from our own files added by `build.mjs`
    (`meroidea-theme.js`, `meroidea-theme.css`, `meroidea-office.css`, `meroidea-bridge.js`);
    never edit upstream files. Link them only with their content version (`?v=`), and keep the
    release clean-up in `meroidea-theme.js` limited to the editor's own caches and our own files.
    A "Save as PDF" copy goes through `startUpload`/`finishUpload` as a new document, scanned
    like any upload.
- The document Bin (ADR-110): keep `app.library_documents_guard` stamping `deleted_at` and
  `deleted_by` itself, refusing restores after 30 days and any change to a binned or purged
  document, and the read policy that shows binned documents only to `files.manage`. Removing for
  good runs only through `app.library_bin_purge` (ungranted) from `files/bin-sweep.ts`, the only
  files code that may use `adminDb`, called only by `/api/cron/document-bin` with `CRON_SECRET`.
  Files are removed after the commit and never one a signature request pinned. Never offer a
  way to open, download or preview a document in the Bin.

## Front door, branding and seats (ADR-113)

- `src/modules/settings/public.ts` is the only settings code that may use `adminDb`. It starts
  from the slug (shape-checked) and serves only an open business. An unknown, suspended or
  not-yet-accepted business gets the same neutral page and the same logo 404: never let the door
  say which it is.
- Signing in from a door only sets the active-business cookie; membership still decides. A
  branded reset email goes only to an active, non-support member of that business, and the reply
  on screen never changes.
- Logos: PNG, JPEG or WebP from the leading bytes, 1 MB, 4096 px a side, threat-scanned, at a
  server-chosen `{tenant}/logo-{random}` path that `tenants_logo_path_own` also enforces. Never
  accept SVG or a path from the browser; serve logos only through `/api/brand/[slug]/logo`.
- A logo in an email is only an https link on the app's own host under `/api/brand/` (`safeLogoUrl`).
- Brand colours are validated hex in Zod and in the database; never put a colour in CSS unchecked.
- `seat_limit` is written only by `src/modules/platform/service.ts`; never grant it to sessions.
  Keep the `tenant_memberships_seats` trigger and its advisory lock: the service check alone
  races. Support seats never count.

## Automations (ADR-114)

- Events are written only by the `security definer` triggers and `app.automation_emit_stale`.
  Never grant sessions insert or update on `automation_events` or `automation_runs`, and never let
  a request create an event: a rule must only ever act on what really happened.
- A rule runs as `run_as_user_id`, which RLS keeps equal to the person saving or switching it on.
  Keep that `with check`. Steps run with that person's context through the module services
  (permissions, scope, RLS and audit as usual); never write a step's records with `adminDb`.
- `src/modules/automations/runner.ts` may use `adminDb` only to claim events, read rules and their
  steps, and write runs. Keep the unique `(automation_id, event_id)` claim and notification dedupe
  keys so a rule runs once per event.
- Events carry ids only. A run's messages are our own words (`failureMessage`), never a driver
  error or a record's content. A notice may name the record, and the editor says so; its email
  says only that something is waiting.
- A step must never change what its trigger watches (a stage, stock) without a loop guard.

## Public endpoints (webhooks, web forms)

- Verify signatures (e.g. Meta `X-Hub-Signature-256`) before any DB write.
- Web forms: per-form secret key, honeypot field, rate limit, Zod validation.
- Store the raw payload in `lead_intake_events` for replay/audit; process idempotently on `external_id`.

## Recruitment (ADR-034)

- `src/modules/recruitment/public.ts` is the only recruitment code that may use `adminDb`. It
  starts from the job's token, serves only open jobs, and writes only a new application.
- Applicant details and résumés need `recruitment.manage`; every résumé download is audited.
- Never email or expose whether an address has already applied.

## Reviews and helpdesk (ADR-036, ADR-037)

- `src/modules/reviews/public.ts` and `src/modules/helpdesk/public.ts` are the only code in
  those modules that may use `adminDb`. Each starts from a token and never takes a business,
  review or ticket id from the caller.
- The customer's ticket page must never return `is_internal` messages or staff identities
  beyond a display name.
- Every public intake route keeps its honeypot, size limit, Zod parse, per-form hourly cap and
  per-sender limit (ADR-039). Read bodies with `readJsonBody` / `readFormBody`
  (`src/server/request.ts`), never `request.json()` after a `Content-Length` check: a chunked
  request declares no length. Count senders with `enforceRateLimit` (`src/server/rate-limit.ts`),
  which stores only a keyed hash of the address.
- Response targets (ADR-069):
  - Only the `tickets_sla` trigger and `app.sla_sweep` write the SLA columns of `tickets`. Never
    grant them to sessions. Application code passes only the ADR-037 fallback `response_due_at`,
    which the trigger replaces whenever a policy applies. Keep `first_response_at` set once, by
    the trigger, to the moment it happens.
  - `app.business_add` / `app.business_minutes_between` refuse a signed-in person outside the
    hours' business; keep that check if they change.
  - SLA notices name the ticket number and the target, never its subject or what the customer
    wrote.
  - A ticket's channel reply goes through `replyToConversation`, which needs `social.reply` and
    the channel's own checks. A ticket from a conversation never sends an email.
  - Following up a customer's message (matching, tickets) runs in a savepoint after the message
    is stored, so a failure there never loses the message.

## Platform owners (ADR-029)

- `/platform` and every platform action call `requirePlatformAdmin()` / `assertPlatformAdmin()`
  first. Identity is the verified auth user; the allowed emails come only from the server-side
  `PLATFORM_ADMIN_EMAILS`. Non-owners get "not found".
- `src/modules/platform/service.ts` may use `adminDb` because it works across businesses. Every
  change to a business writes a row to that business's `audit_logs` with `actor_type = 'platform'`.
- Deleting a business (ADR-056) is `deleteBusiness` in `src/modules/platform/service.ts` only: the
  business must already be suspended, its name typed exactly, and every row goes in one
  transaction ordered by the database's foreign keys, with a `platform_audit_logs` row. Never
  delete a platform owner's login, or one that belongs to another business.
- Never add a way to read a business's data that skips membership. Support access is a real,
  visible membership (`is_support`) so RLS keeps applying; remove it when the owner leaves.
- `src/modules/platform/usage.ts` (ADR-149) is the one place the console counts what businesses do.
  It may use `adminDb` to return counts and last-active days per business, and nothing else: never
  a person's name or id, a record, an `entity_id`, `changes` or `context`. Support seats are left out.
- A new permission family must be mapped to its feature in `src/lib/features.ts` and in
  `app.permission_feature`, or the feature switch will not hide it. A table owned by one feature
  gets a restrictive `feature_switch` policy (ADR-038).
- Features are sub-modules (ADR-118). Where two sub-modules share a permission (Orders and
  Suppliers share `purchasing.manage`), the service
  calls `requireFeature(ctx, …)` and the page answers "not found". Code that skips RLS (public
  pages, intake, sweeps, the automation runner) checks the sub-module itself. Keep
  `withPrerequisites` in `setFeaturesSchema`, so a sub-module is never saved without what it needs.

## Service agreement and business identity (ADR-047)

- A business's name, legal name, ABN and primary contact are written only by
  `src/modules/platform/service.ts`. Never add them to a schema a business's own user submits.
- Nobody sets or sees a business admin's password, the platform owner included. The admin
  accepts the service agreement through a one-time link, then chooses a password via ADR-031.
- `src/modules/platform/agreement-public.ts` may use `adminDb`. It starts from the link's hash,
  never takes a tenant or record id from the caller, and clears the hash once accepted.
- Never grant `authenticated` the `token_hash`, `accepted_ip` or `accepted_user_agent` columns
  of `tenant_agreements`. Published `service_agreements` rows are never updated.
- A business in `awaiting_agreement` is closed to its own people in `requireTenantContext` and
  `authedAction`, exactly like `suspended`.

## Questions and concerns (ADR-049)

- A question sent to the admin only must never reach a manager (managers cannot see pay). That
  rule lives in the RLS policies on `concerns` / `concern_messages`; never read them through
  `adminDb` or widen `concerns.handle` to cover them.
- A question may link only the asker's own released payslip; keep both the service check and the
  insert policy. A manager answering never gets the payslip itself, only that one is linked.
- What a question says never goes into `audit_logs`, emails or logs. Notification emails say only
  that a question is waiting.
- Nobody can change what was asked, to whom or about which payslip (column grants). The asker may
  set only `open` or `resolved`.

## Training (ADR-050)

- The right answers to quiz questions live only in `training_question_keys`. Never select them in
  a query a learner's page uses, never send them to the browser outside the module editor, and
  never mark answers anywhere but `app.submit_training_module`.
- Results (`training_completions`) are written only by that function; keep `authenticated`
  without insert or update grants on the table.
- Writing or assigning training needs `training.manage`; a learner sees a course only when it is
  published and assigned to them, enforced by RLS.

## Bookkeeping (ADR-060)

- Only the `app.ledger_*` functions write `ledger_entries` and `ledger_lines`. Never grant
  `authenticated` insert, update or delete on them, never write them through `adminDb`, and never
  weaken the balance, immutability or lock-date checks.
- Entries posted from an invoice or payslip change only through that document. Call the hooks in
  `src/modules/books/hooks.ts` inside the document's own transaction.
- Entries from payroll stay `payroll = true` and hidden without `books.view_payroll`. Never show
  pay amounts from the books in a query that skips RLS.
- Super payments (ADR-100) are written only by the `app.super_*` functions and posted only by
  `app.ledger_pay_super`. Keep `super_payments` and `super_payment_items` select-only for sessions,
  never let a payslip be covered for more than `app.super_outstanding`, and keep voiding reversing
  the payment's ledger entry in the same transaction.

## Social inbox (ADR-064)

- `src/modules/social/webhooks.ts` (and `key-rotation.ts`, for platform owners) are the only social
  code that may use `adminDb`. Store a Meta event only after `verifyMetaSignature` passes on the raw
  bytes. Never store a TikTok notification's content: it only names a conversation to read again
  through TikTok's API with the account's own token.
- Account tokens are sealed with `encryptField` and live only in `social_account_credentials`,
  which `authenticated` has no grants on. Read and write them through the `app.social_*`
  functions; never log them, put them in a URL (send them in headers or bodies), or return them to
  the browser.
- Connecting Meta and TikTok runs only through the state cookie check in
  `/api/social/oauth/[provider]`, as the signed-in person with `social.manage`; the code is never
  logged or redirected onwards. WhatsApp's Embedded Signup returns its code to the page instead
  (below).
- One live business per account (`social_accounts_live_key`): never relax it, or one business's
  customers' messages could reach another.
- Message content never goes into `audit_logs`, logs or error messages.
- Realtime (ADR-065): broadcasts carry ids only, never content; the browser re-reads through
  RLS. Channels are private `social:<tenant>`, joined only through `app.social_channel_allowed`.
  Never broadcast to a public channel or put a message's words in a payload.
- Media go into the private `social-media` bucket only through `src/modules/social/media.ts`:
  https, the platforms' media hosts, redirects checked at each hop, size cap, leading bytes
  matched to an accepted type. Never fetch an address from a payload any other way, and serve
  files only through `/api/social/media` and `/api/social/avatar` (permission check, one-minute
  link).
- A TikTok notification whose signature fails is treated as unsigned, never as verified; read
  receipts need a valid signature.
- WhatsApp (ADR-066):
  - Connecting runs through Embedded Signup and `connectWhatsAppAction` (`social.manage`). The
    account and number ids come from the browser: trust them only after the business's own new
    token finds that number in that account (`findWhatsAppNumber`).
  - Meta's SDK loads on Connected accounts only, after a click. Never load it anywhere else.
  - The number's two-step PIN is sealed in the credentials row and never shown or logged.
  - WhatsApp media are fetched only through `media.ts`. The token goes only to Meta's file
    hosts, checked at every redirect; never pass it to `downloadMedia` for any other host.
  - History imported from the WhatsApp Business app never opens the 24-hour window: keep
    `opensWindow: false` for anything older than the connection.
- Files in replies (ADR-067):
  - Only through `startMediaUpload` (a ticket for a path under
    `{tenant}/social/{conversation}/outbound/` that the server chose) and `sendMediaReply`.
  - `sendMediaReply` re-checks the path prefix, the leading bytes and the platform's type and
    size, and deletes what it refuses. Never send a path the browser made up.
  - Meta gets a ten-minute signed link to that one object, never a longer or broader one.
- An assignment notice never contains what the customer wrote.
- Inbox foundations (ADR-068):
  - Private notes are `social_messages` with `direction = 'note'`. Every customer-facing read
    (email, live chat, any public page) must exclude them. Keep `social_messages_note_author` and
    never add `body` to the update grants.
  - Account settings are written only through `app.social_set_account_settings` (`social.manage`).
    Never grant the `settings` column to sessions.
  - The presence channel `social-presence:<tenant>` carries ids and a typing flag only. Never put
    a draft, a note or a message in a presence payload.
  - Matching a sender to a contact links exactly one match, never the first of several, and never
    overrides `contact_match = 'manual'`. A lead made from a channel stores the conversation id,
    never the message.

## Email inbox (ADR-070)

- `/api/webhooks/resend` reads nothing before `verifyResendSignature` passes on the raw bytes
  (Svix: `id.timestamp.body`, HMAC-SHA256 with the key after `whsec_`, five minutes). Keep the
  body cap and the 500-on-failure (Resend retries); storing is idempotent on Resend's email id.
- Only `src/modules/social/webhooks.ts` writes received email, `email_message_id` and
  `email_meta`, through `adminDb` after the signature check. Never grant those columns to
  sessions: `email_meta.verified` decides whether a sender may be linked to a contact.
- An email's From address can be forged. Link a sender to a contact, or make them a lead, only
  when Resend reports DKIM or DMARC `pass`; otherwise only offer the match.
- A message joins a thread by its reply token or Message-ID **and** only when it comes from that
  thread's customer. Never relax that, or anyone could write into another customer's thread.
- Received HTML is reduced to text and shown as text; never render an email's HTML. Outgoing
  bodies are escaped (`emailHtml`).
- Reply tokens are 24 random characters from `newReplyToken`; never derive them from ids.
- Attachment links are fetched only through `media.ts`, from `inbound-cdn.resend.com`; a file
  from anywhere else is refused.
- Nothing an email says goes into logs, audit rows or error messages.
- A new email to any address (ADR-089, ADR-090) goes only through `startEmailConversation`:
  `social.reply`, a live inbox of the person's own business, the recipient-weighted daily limits,
  and never an address at the inbox domain. It never links a contact (RLS may hide other
  matches); the answer does, from the webhook.
- Composed HTML is built only by `emailDocHtml` from a document that passed `emailDocSchema`.
  Never accept HTML from the browser, never widen the schema with raw styles, classes or
  attributes, and render stored documents only through `EmailDocView` (React elements).
- Compose files only through `startComposeUpload` (a path under
  `{tenant}/social/compose/{user}/` the server chose), `checkComposeUpload` as soon as a file is
  attached and `checkComposeFiles` on send; both re-check the prefix, the leading bytes, the type,
  the sizes and the threat scan (`checkComposeFile`), and delete what they refuse. Never send a path the browser
  made up.
- Sessions never write `social_messages.email_meta` or `email_message_id` (restrictive policy
  `social_messages_email_columns`); keep it whenever the insert grant or policies change.
- Pictures in an email (ADR-091) are only paths matching `COMPOSE_PATH`, re-checked on send by
  `prepareComposedFiles` as the sender's own images, and sent as `cid:` attachments. Never let a
  picture be a web address, and serve unsent ones only through `/api/social/compose-file/<file>`,
  which builds the folder from the signed-in person, never from the request.
- Drafts and signatures are their owner's alone (`email_drafts_own`, `email_signatures_own`);
  keep `user_id = auth.uid()` in the policies and in every query. Never audit a draft's or a
  signature's words.
- Forwarding copies the original's files into the forwarder's own folder (`prepareForward`); it
  reads the message under RLS and never a note. Address suggestions stay within `contacts.view`
  and `scopeFilter`.
- The Email area's "Not a customer" rules (ADR-073) only sort threads into Filtered; they never
  stop an email being received or stored. Keep `created_by = auth.uid()` on insert and no update
  grant, and never put the address in an audit row.

## Email Bin and Important (ADR-093)

- Only email threads go in the Bin or are marked important. Keep `social_conversations_bin_guard`:
  sessions need `social.reply`, and the database sets the Bin time, so 30 days cannot be shortened.
- Deleting forever runs only through `app.email_purge_thread` (`social.manage`, only from the Bin)
  and the daily sweep in `bin-sweep.ts` (the only Bin code that may use `adminDb`, called only by
  `/api/cron/email-bin` with `CRON_SECRET`). Keep `app.email_delete_thread_rows` ungranted.
- Files are removed from storage after the rows are committed, never before, and never one a
  signature or draft still names.
- A new email from the customer takes a thread out of the Bin; never let the Bin hide it.

## MeroAI in Email (ADR-092)

- Email text reaches the model only inside `dataBlock` fences with `DATA_RULE`. Never send a
  private note, an inbox or contact address, or an email address in the text (`withoutAddresses`).
- A model answer becomes an email only through `blocksToEmailDoc` and `emailDocDraftSchema`:
  plain paragraphs and lists. Never let it carry links, pictures, styles or HTML.
- MeroAI never sends, saves a note or creates a task. Those stay the person's clicks, through
  the modules' own actions and permissions.
- Thread refs (T1..Tn) are mapped to links in code; drop any ref the model was not given.
- Audit rows say `surface: 'email'` (`'inbox'` for chat threads), the action and counts or ids only.

## Command bar and MeroAI actions (ADR-115)

- The command bar searches only through each module's own scoped queries (`searchEverything`).
  Never add a search that reads tables directly, skips `scopeFilter`, or uses `adminDb`. Show names
  only: never a contact's email or phone, and never a record's words in a link (ids only).
- MeroAI's `create_task` and `move_opportunity_stage` only prepare cards. Writes happen only from
  the person's click, through `approveTaskDraftAction` / `approveStageMoveAction`, which call the
  tasks and opportunities services and write `ai_approve`. Never let a tool write, and never skip
  a stage's gates, approval or lost reason.
- A record outside the person's scope gets the same answer as one that does not exist.
- Chat and social threads reach the model under the same rules as email (fences, no notes, no
  addresses). Drafting replies with MeroAI stays email-only; nothing is sent from a summary.

## MeroAI in Documents (ADR-112)

- `askDocumentWithMeroAI` needs `ai.use` and `files.view`, keeps `enforceLimits`, and reads the
  document as the person under RLS (another business's document, or one in the Bin, is not found).
  A PDF's bytes are read only through `readDocumentForMeroAI` (12 MB cap, audited as a download
  `via: 'meroai'`).
- Document text and business details reach the model only inside `dataBlock` fences with
  `DATA_RULE`. Never send it a file by URL, or let the editor call Gemini: keep the editor's
  `connect-src 'self'`.
- A model answer is written into a document only after `checkedWrite`: never into a PDF, never
  without `files.edit`, never for another kind of document, and only as plain blocks, rows or
  slides. Markdown becomes blocks only through `markdown-blocks.ts`, and the panel shows answers
  only through it. Never let a write carry HTML, links, pictures or styles.
- What MeroAI says it wrote is counted from the checked writing, never taken from the model. Never
  rewrite a whole document that was read only in part (`truncated`).
- `meroidea-bridge.js` answers only `window.parent` from an origin in `EDITOR_ALLOWED_PARENTS`,
  refuses view-only documents, and builds Word HTML itself with every character escaped. Keep its
  formula allow-list: any other value starting with `=` is written as text.
- Audit rows say `surface: 'documents'`, the action, the format and counts only; never the
  document, the message or the answer.

## Quotes and the client portal (ADR-116)

- Only the customer accepts or declines a quote. Never grant sessions `decided_at`,
  `decision_name` or `decision_note`, and keep `app.quotes_guard` (status changes draft→sent and
  sent→withdrawn only, no edits once sent, `invoice_id` once and only on an accepted quote).
- `src/modules/portal/public.ts` is the only portal code that may use `adminDb`. It starts from the
  link's hash and never takes a tenant, contact or opportunity id from the visitor; a quote,
  request or checklist item id is checked against that link's own person (and opportunity). A link
  is served only while live, the business open with `contacts` and `client_portal` on, the person
  not removed or erased. Deals show only with `opportunities`, quotes only with `quotes`, and
  uploads only with `checklists` (ADR-118).
- The portal shows progress, not the business's notes: never return amounts or notes of
  opportunities, owners, lost opportunities, task titles, documents or file names. Uploads go only
  into live document requests through the ADR-106 checks and the threat scan.
- Keep the honeypot and both rate limits on answers. Audit rows say `customer_portal` with the link
  and contact ids, never the typed name or reason; the owner's email says only that a quote was
  answered. Never grant sessions `token_hash`; `/portal/*` sends no referrer and stays out of the
  request log.

## Integrations (ADR-117)

- Every address a business types (webhook endpoints, mail servers) is a host name, never an IP or
  a local name (`isAcceptableHostName`), and every connection to it resolves through
  `publicOnlyLookup` / `resolvePublicAddress` (`src/server/public-net.ts`), which refuses private,
  loopback, link-local, carrier-grade NAT, multicast and reserved ranges on the address actually
  used. Never connect to a business-supplied address any other way, never follow a redirect from
  one, and never store or show what it answered beyond the status. Keep IPv4-mapped IPv6 out of
  the IPv6 block list: `BlockList` already judges those by the IPv4 rules, and such a rule would
  block every IPv4 address.
- Mailboxes: encrypted ports only, TLS 1.2+, certificates checked, the resolved address pinned.
  The app password is sealed through `app.social_store_credentials` and never returned, logged or
  put in an audit row; checks are limited per person. `social/mailbox-sync.ts` is the only mailbox
  code that may use `adminDb`; a request finds the mailbox as the person under RLS first. Received
  mail goes only through `storeReceivedEmail` (limits, threading by Message-ID **and** the thread's
  customer, attachment checks and the threat scan). A sender is trusted only from the topmost
  `Authentication-Results` header (`senderVerified`): never relax it to lower headers or SPF alone.
  A mailbox thread is never reachable through Resend's inbound path (`notMailbox`), and the
  sent Message-ID is written only by `app.social_record_mailbox_message_id`.
- Calendar feeds: only the token's sha256 is stored and never granted; `calendar/public.ts` starts
  from it, reads as the link's owner through the ordinary queries, and answers "not found" alike
  for every refusal. `/api/calendar/*` stays out of the request log.
- Inbound webhooks: keys are `mwk_` and 256 random bits, only the hash stored, shown once.
  `webhooks/inbound.ts` (the only inbound code that may use `adminDb`) starts from the key's hash
  and kind, never from a tenant or person in the request, then acts as the key's saver through
  the module services. Keep the rate limit, the 16 KB cap, the Zod parse, the idempotent receipt
  and `created_by = auth.uid()` on key writes. Never log a body.
- Outbound webhooks: events are written only by the `*_webhook` triggers through
  `app.webhook_emit` and carry ids only; never let a session insert a delivery. Payloads are read
  as the endpoint's saver through the module queries (ids only for what they cannot see, amounts
  only with revenue access). Secrets are sealed with `encryptField`, shown once and never granted.
  `webhooks/outbound.ts` may use `adminDb` only to claim deliveries, read endpoints and record
  outcomes.
- Daily sales: keep `app.daily_sales_guard` (posting needs `books.record`; a posted day changes
  only with its entry) and the column grants.
- Merging duplicates runs only through `mergeContacts` / `mergeOrganizations` and their
  security-definer helpers, which check the permission and the business themselves; the
  duplicate list compares only records the person may edit.

## Knowledge base (ADR-071)

- `src/modules/kb/public.ts` is the only knowledge base code that may use `adminDb`. It starts
  from the business's slug and serves only an open business with the feature on, an open portal,
  and published, live articles. It never takes a business, article or contact id from a visitor.
- Article Markdown is rendered only through `Markdown` (`skipHtml`, react-markdown's URL filter,
  https-only pictures without a referrer). Never add `rehype-raw` or render an article's HTML.
- Drafts are for `kb.manage` only, in RLS as well as in queries. Never widen `kb_articles_read`.
- A tracked link carries a random token; only its sha256 is stored. The token never names a person
  or record, and the page drops it from the address bar after reporting the read.
- A linked read counts only when the token, the business and the article all match and the link is
  live. Reads are reported from the browser, so mail scanners that do not run scripts are not
  counted; they can still count where they do.
- The portal's public routes keep their size caps, Zod parsing, honeypot and per-sender limits.
- Erasing a person deletes their `kb_article_views` and `kb_article_links`.

## Electronic signatures (ADR-094)

- `src/modules/esign/public.ts` is the only esign code that may use `adminDb`. It starts from the
  signer's link hash and never takes a tenant, request or signer id from the caller; field ids are
  checked against that signer's own fields.
- The browser never sends a PDF. Stamping reads the pinned original from storage and refuses it
  unless its SHA-256 matches `original_sha256`. Keep the last signature and the stamping in one
  transaction, and remove uploaded images if it fails.
- Never grant sessions `token_hash`, `otp_*`, `session_hash`, `signed_ip` or `signed_user_agent`
  on `sign_request_signers` for reading, or any write to `signed_*`, `completed_at`,
  `declined_at`, field values or signers' events. Keep the insert policies that require those
  columns empty and the `sign_requests_guard` trigger; `/verify` is only as trustworthy as they are.
- Codes: 6 digits from `crypto.randomInt`, stored only as the keyed hash, 10 minutes, 5 tries,
  send limits per signer and per connection. A right code opens a session only through the
  HttpOnly `msign_*` cookie whose hash matches. Never weaken any of these or accept a code
  without the cookie step.
- A signing link is shown to staff only when it could not be emailed. Never log it, store it, or
  put a signer's details in a URL; `/sign/*` and `/api/esign/sign/*` send no referrer and are kept
  out of the request log.
- Signature images are accepted only as PNGs (header checked, size and dimensions capped), stored
  under `{tenant}/esign/{request}/`, and only paths under that prefix are read back for stamping.
- pdf.js loads only through `PdfPages` (worker from our own origin, `isEvalSupported: false`, no
  XFA). Never load it, or its worker, from a CDN.

## Location (ADR-033)

- A business's coordinates are set only through the platform console. Never accept them from a
  business's own users.
- The clock-in position comes from the client: validate it with Zod, use it only to measure the
  distance, and store the distance in metres, never the coordinates. Do not log positions.
- Any new way to record worked time must apply the same location rule or be manager-only.

## Employment and payroll data

- Tax file numbers, bank and super member numbers are stored only as ciphertext via
  `encryptField()` (`src/server/crypto.ts`). Never log them, put them in URLs, or select the
  ciphertext columns unless you are about to decrypt for an audited reveal.
- Reading them requires `employees.view_sensitive`; every reveal calls `audit()` first.
- Keys rotate without downtime (ADR-040): retiring keys go in `HR_ENCRYPTION_KEYS_PREVIOUS`,
  re-encryption runs from `/platform`, and only then is the old key removed. Never decrypt with
  a key that is not configured, and never overwrite a value that failed to open.
- The new hire's one-time link path (`src/modules/hiring/public.ts`) is the only place outside
  provisioning that may use `adminDb` in a request. It must start from the link's hash and never
  accept a tenant or record id from the caller (ADR-026).
- Accepting an offer creates the login chosen at hire through `src/modules/access/hire-login.ts`
  (ADR-048), which may use `adminDb`. It is called only after the acceptance is committed, with
  ids read from the link's own contract. Choosing a login at hire needs `users.manage` as well as
  `employees.manage`, and the Admin (`owner`) role is never given this way.

## Audit

Call `audit()` inside the transaction for: create/update/delete/restore of business records,
owner changes, stage changes, permission/role/user changes, settings changes, exports,
imports, and document downloads.

Reading `audit_logs` needs `audit.view` (policy `audit_read`, ADR-063). A feature that needs part
of the log without that permission gets a `security definer` function returning only that part
(as `app.record_field_changes` returns field names, never values); never widen the policy and
never read the log through `adminDb` in a request.

Only the Admin role (`owner`) holds `audit.view` (ADR-119, `ADMIN_ONLY_PERMISSIONS`). Keep it out
of the roles editor, the refusal in `saveRole`, the context check in `loadTenantContext`, and the
`role_permissions_admin_only` and `roles_owner_key_fixed` triggers. Never offer an auditor role.

## Report library (ADR-120)

- Every report is generated again, as the person, through `prepareReport`/`generateReport`
  (`src/modules/reports/generate.ts`), which check `reports.library`, the report's features and
  every data permission in its catalogue entry, and answer "not found" otherwise. Never serve a
  report, a file or a MeroAI answer from figures the browser sent, a cache or `adminDb`.
- A report's data permissions are never loosened: the Payroll Summary needs `books.view_payroll`
  (managers cannot see pay), TPAR and FBT need `books.tax`. A new report lists all it reads.
- Generating happens only on the person's request (`run=1`, a download, a MeroAI click): links that
  generate use `prefetch={false}`.
- `report_access_logs` is permanent: keep the stamping trigger, the `user_id = auth.uid()` and
  `reports.library` check on insert, the `audit.view`-only read policy, no update or delete grant,
  and the triggers that refuse change and removal (deletion only once the business is suspended).
- Downloads write `download_pdf`/`download_csv` and an `export` audit row before the file is sent;
  MeroAI writes `ai_*` and `ai_assist` rows. Never store what a person asked MeroAI or its answer.
- Report data reaches MeroAI only inside `dataBlock` fences with `DATA_RULE`, without links or
  ids; changes between periods are computed in code (`comparisonSummary`), never by the model.

## Settings pages (ADR-119)

Every page under `/settings/*` is an entry in `SETTINGS_SECTIONS` and starts with
`requireSettingsSection(ctx, key)`; the menu, overview and command bar read the same entry. Its
actions still check their own permission: a page guard never protects an action.

## Analytics (ADR-149)

- `website_events` never holds an address, a browser string, a cookie, a visitor number or a hash of
  any of them, so no row can be tied to a person. Adding one needs the owner's approval and a new
  privacy policy. `/api/visits` answers 204 whatever happens and only `website-analytics/collect.ts`
  writes the table, through `adminDb`, behind a limit per sender and one across the site.
- The browser's side (`website-analytics/visit.ts`) stores nothing on the visitor's device.
- Insight → Analytics (`src/modules/insights`) adds an area only behind the permission of that area's
  own page, runs under `withRls`, and says whose records a narrower scope covers.
