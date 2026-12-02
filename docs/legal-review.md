# Legal review brief: privacy policy, terms of use and data deletion

**Status:** drafts written 2 December 2026 for review by a qualified Australian lawyer. Not legal
advice. Do not submit Meta's or TikTok's app review, or rely on these pages, until they are
reviewed and the owner's decisions below are made.

**What was built (ADR-108)**

| Page | Address | Source file |
|---|---|---|
| Privacy Policy | `/privacy` | `src/app/(marketing)/privacy/page.tsx` |
| Terms of Use | `/terms` | `src/app/(marketing)/terms/page.tsx` |
| Delete your data | `/data-deletion` | `src/app/(marketing)/data-deletion/page.tsx` |

- The operator's details (legal name, ABN, privacy email, postal address) come from the settings
  `LEGAL_ENTITY_NAME`, `LEGAL_ABN`, `PRIVACY_EMAIL` and `LEGAL_POSTAL_ADDRESS`. While they are
  unset, the pages say "Meroidea" and point to the website's contact form.
- Links:
  - every public page's footer, visible without opening a menu;
  - the sign-in pages;
  - a collection notice on the website contact form (APP 5).
- So the deletion promises are real, two controls were built in the product, both for people
  with `social.manage`:
  - **Delete conversation** in a conversation's details;
  - **Delete its data** for a disconnected account on Connected accounts. It deletes every
    conversation, message, note, file, template and token, and the account itself.

  Both are audited without content, and database tests cover the permission and cross-business
  checks.
- Every statement in the pages was checked against the code as of this date. When the code
  changes, the pages must change with it.

---

## 1. Sources, and how far each was verified

| Source | Status |
|---|---|
| Privacy Act 1988 (Cth), compilation No. 104 (4 June 2026), Schedule 1: APP 1.3–1.6, 5.2, 8.1–8.2, 12.4, 12.7–12.8, 13.5; s 6D, s 6EA, s 11, s 26WE | **Read verbatim** from the authorised PDF on legislation.gov.au |
| APP 1.7–1.9 (automated decisions), commencing 10 December 2026 | Not in the June 2026 compilation, because they had not commenced. Content and date taken from OAIC guidance as reported (APP 1 Guidelines v2, September 2026) and law firm commentary. **The OAIC website refused automated access (HTTP 403), so the guideline text itself was not read.** |
| Privacy (Tax File Number) Rule 2015, cl 5, 6, 10, 11 | **Read** (as made) on legislation.gov.au |
| Tranche 2 reforms: Privacy Amendment (Personal Data Protection) Bill 2026 exposure draft (31 August 2026) | Commentary only. Whether it removes the small business exemption was **not confirmed**. |
| Meta Platform Terms (last updated 3 February 2026), sections 3–7; Data Deletion Request Callback page; Developer Policies (1 December 2026) | **Read** (sections 10B–12 only in summary) |
| Meta Terms for WhatsApp Business Platform (23 September 2026); WhatsApp Business Messaging Policy (23 September 2026); WhatsApp Business Data Processing Terms (22 August 2025) | **Read** |
| TikTok Developer Terms of Service (26 December 2025); App Review Guidelines (30 November 2026); Basic Information Specifications (28 August 2026) | **Read**. The TikTok Controller to Controller Data Terms and Commercial Terms were **not read**. |
| Gemini API Additional Terms of Service (effective 23 March 2026) | **Read** |

## 2. Requirements and where the drafts meet them

| Requirement | Where |
|---|---|
| APP 1.3: a clearly expressed, up-to-date policy | `/privacy`, dated, with a short summary first (layered) |
| APP 1.4(a): kinds of information collected and held | Privacy §2 |
| APP 1.4(b): how it is collected and held | Privacy §3 (collection), §8 (holding and security) |
| APP 1.4(c): purposes of collection, use and disclosure | Privacy §4, §6 |
| APP 1.4(d): access and correction | Privacy §11 |
| APP 1.4(e): complaints and how they are handled | Privacy §12 (OAIC named as next step) |
| APP 1.4(f)–(g): likely overseas disclosure, and countries | Privacy §6 table, §7 |
| APP 1.5–1.6: free, appropriate form, copy in another form on request | Public web page; §15 offers another form |
| APP 1.7–1.9 (from 10 December 2026): automated decisions | Privacy §5. **Position taken:** Meroidea makes no such decisions itself; businesses' features are decision aids (see question 4). |
| APP 2: anonymity | Privacy §2, last paragraph |
| APP 5: notice at collection | Website contact form notice; the policy covers APP 5.2's matters. **Gap:** businesses' public forms (question 9). |
| APP 8 / s 16C: overseas recipients | Privacy §7 (reasonable contractual steps) |
| APP 11: security | Privacy §8 |
| APP 12.4 / 13.5: respond within a reasonable period; no charge for requests or corrections | Privacy §11 ("usually within 30 days", no charge) |
| NDB scheme (Part IIIC) | Privacy §8 |
| TFN Rule 2015 | Privacy §9. **Gap:** destruction (question 6). |
| Meta Platform Terms 4.a–4.b: public, crawlable, non-geoblocked policy explaining what is processed, how, why, and how to request deletion | `/privacy` (allowed in `robots.ts`); deletion in Privacy §11 and `/data-deletion` |
| Meta 3.d: an easy, clearly marked way to request deletion, and prompt deletion | `/data-deletion`, plus the two in-product controls |
| Meta 3.a / Developer Policies 5.4: no selling, profiling, eligibility decisions or data brokers; messaging data used only to support messaging | Privacy §4 "We do not" |
| Meta Data Deletion Instructions URL (as an alternative to a callback) | `/data-deletion` |
| WhatsApp Business Messaging Policy §1 (opt-in) and §3 (a published privacy policy) | Terms §4 puts opt-in on businesses. The policy requirement falls on **each business** (question 10). |
| WhatsApp Terms 4.7: no use of platform data to train AI | Privacy §4 |
| TikTok App Review: Privacy Policy and Terms of Service visible on the website without a menu, on a fully developed site | Footer bottom bar on every public page |
| TikTok Developer Terms III.2(c): accurate disclosure of privacy practices | Privacy §2, §6 |
| Gemini paid tier: no training on prompts, logs kept for a limited period for abuse detection, processing may be overseas | Privacy §5, §6 |
| Australian Consumer Law: guarantees cannot be excluded | Terms §9 |

## 3. Decisions the owner must make

1. **Operator details.** Set `LEGAL_ENTITY_NAME`, `LEGAL_ABN`, `PRIVACY_EMAIL` and
   `LEGAL_POSTAL_ADDRESS` in production. Meta's and TikTok's reviewers will look for them.
2. **Retention periods.** The drafts deliberately state no number of days for:
   - deleting a business's workspace after its service ends (currently done by hand with
     `deleteBusiness`, after the business exports what it must keep);
   - deleting website enquiries;
   - backups. Supabase's backup retention depends on the plan.

   Choose periods. Meta requires deletion "as soon as reasonably possible" once the service through
   which the data was acquired stops (Platform Terms 3.d.i.2.b).
3. **Response time for deletion requests.** `/data-deletion` says "usually within 30 days".
   Meta says "promptly". Consider a shorter commitment.
4. **Email provider region.** The policy says Resend is in the United States. Confirm the region
   the Resend account uses.
5. **Document editing server.** OnlyOffice runs on a server the platform owner provides
   (`docker-compose.onlyoffice.yml`). If a hosting company runs it, add that company and its
   country to Privacy §6.
6. **Written terms with providers.** Meta Platform Terms 5.a requires written terms with every
   service provider that touches Meta data (use only on your instructions, deletion when done),
   and a list on request. Confirm the data processing terms of Supabase, Vercel, Resend and
   Google are accepted, and keep that list.
7. **Meta's deletion requests.** Without a callback, Meta lists the user IDs that asked for
   deletion every 21 days under App Dashboard → Advanced → "User Data Deletion Requests". Someone
   must check and act on them. A callback can be built later if the volume justifies it.

## 4. Questions for the lawyer

1. **Is Meroidea an APP entity?** If annual turnover is $3 million or less, the small business
   exemption (s 6D) may apply, unless an exception does: s 6D(4)(c)–(d) cover disclosing
   personal information for a benefit, or paying to collect it. Meroidea does neither.
   Either way:
   - Meroidea holds employees' tax file numbers, so it is a **file number recipient** (s 11).
   - The TFN Rule binds it, and the Notifiable Data Breaches scheme covers that information
     (s 26WE(1)(d)), regardless of size.

   The drafts are written as if Meroidea is fully covered, which `docs/architecture.md` §15 also
   asks for. Should the owner opt in under s 6EA? The tranche 2 exposure draft may remove the
   exemption anyway.
2. **Holding data "on behalf of" businesses.** The Privacy Act has no controller and processor
   split: Meroidea also "holds" the information its clients store. Is the framing in Privacy §1
   right? Does the service agreement (ADR-047) need data handling terms to match? Those would
   cover acting on instructions, security, breach notice, sub-processors, deletion at the end,
   and Meta's Tech Provider duties (Platform Terms 5.b).
3. **Overseas disclosure.** Is listing the United States, Ireland and Singapore enough
   (APP 1.4(g), "if practicable")? TikTok's processing locations were **not verified** from
   TikTok's documents. Do messages that pass through Meta and TikTok on a business's
   instruction count as Meroidea's disclosure?
4. **Automated decisions (APP 1.7–1.9, from 10 December 2026).** The drafts say Meroidea makes no
   decisions that significantly affect individuals. Features that help businesses decide:
   - pay worked out from award rates (`src/modules/awards`, payroll);
   - leads routed round robin or by rules (ADR-051);
   - roster suggestions and the roster agent (ADR-079);
   - timesheet authorisation with MeroAI (ADR-082, ADR-084);
   - helpdesk escalations (ADR-069);
   - a new lead made automatically for an unknown sender (ADR-068).

   Is it right that the business, not Meroidea, "arranged" these for APP 1.7? Should Meroidea give
   businesses model wording for their own policies?
5. **Gemini and under-18s.** Google's Gemini API terms bar apps "directed towards or likely to be
   accessed by individuals under the age of 18". Meroidea's users can include young staff, such
   as casual restaurant workers. MeroAI needs the `ai.use` permission, which a business grants by
   role. Is that enough, or should MeroAI be limited to adult users?
6. **Tax file number destruction.** The TFN Rule (cl 11(2)) requires TFNs to be destroyed or
   de-identified once no longer needed. Meroidea has no automatic destruction. A TFN stays until
   the business deletes the employee or its workspace is deleted. Fair Work record-keeping keeps
   employee records for 7 years, and tax law keeps records for 5. What should the product do,
   for example clear the TFN a set time after employment ends? Privacy §9 needs to match.
7. **Terms of Use.** They are short on purpose:
   - the service agreement prevails;
   - the ACL guarantees are preserved;
   - liability beyond that defers to the service agreement;
   - New South Wales law is assumed.

   Please check them against the unfair contract terms regime (standard-form small business
   contracts) and the service agreement.
8. **Marketing claims.** The home page says "Every record is exportable", "Every change audited"
   and "Data stored in Australia". The policy discloses overseas processing (Gemini, Resend,
   Meta, TikTok). Exports exist for leads, reports, the books, payroll and the audit log, but
   "every record" was not confirmed. Are these claims safe under ACL s 18?
9. **Businesses' own public forms.** Several public pages collect personal information for a
   business, not for Meroidea:
   - job applications and new-hire onboarding (including TFN, bank and super details);
   - website forms;
   - helpdesk tickets and reviews;
   - live chat;
   - electronic signing.

   They show no collection notice or privacy policy link for that business (APP 5). Should
   Meroidea let each business set a privacy policy address to show on those pages, and require
   it?
10. **WhatsApp opt-in and businesses' policies.** The WhatsApp Business Messaging Policy requires
    opt-in before a business messages someone, and a published privacy policy. Meroidea does not
    record opt-in. Is the duty in Terms §4 enough? Should templates (business-started messages)
    require the sender to confirm opt-in?
11. **Children's Online Privacy Code.** The 2024 amendments direct the OAIC to make a code for
    online services likely to be accessed by children. Its status and date were **not verified**.
    Does it reach Meroidea's public pages (live chat, help portal)?
12. **Statutory tort (from 10 June 2025).** Does anything in the design need changing in light of
    the new cause of action for serious invasions of privacy?

## 5. Gaps in the product the pages depend on

- **No public way to report a vulnerability.** Meta Platform Terms 6.a asks for one. Today it is
  only GitHub private reporting (`SECURITY.md`). Consider a `security@` address on the privacy
  page, or `/.well-known/security.txt`.
- **No written data breach response plan** in the repository. The OAIC expects one for the NDB
  scheme.
- **Privacy requests are handled by hand.** Identity checks, a log of requests and response
  deadlines have no tool. A simple register kept by the platform owner would do for now.
