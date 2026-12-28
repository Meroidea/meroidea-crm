# Terminology

The core uses these words in code, schema, and docs. Tenants can rename any object in the
UI via `tenants.labels`, but the **code name never changes**.

| Code name | Meaning | Education label (seed) | Real-estate label (example) |
|---|---|---|---|
| **Tenant** | A company using the CRM. All data belongs to exactly one tenant. | — | — |
| **User** | A person who can sign in. Global; joins tenants via memberships. | Staff | Agent |
| **Membership** | A user's seat in one tenant, with a role and optional team. | — | — |
| **Role** | Named bundle of permissions with scopes. Every business starts with Admin, Manager and Staff (ADR-048). | — | — |
| **Team** | Group of memberships led by a manager. Drives `team` scope. | Branch / Team | Office |
| **Contact** | A person we sell to or work with. There is **no separate Lead object**. | Student | Buyer / Renter |
| **Organization** | A company/institution. Can be a partner, an institution, or a B2B client. | Institution / Agency | Agency / Developer |
| **Opportunity** | One sales journey for a contact, moving through a pipeline. Holds the direct fee. | Case | Deal |
| **Opportunity item** | One specific thing pursued inside an opportunity, with **its own status track** and its own value (e.g. commission). Points at an organization and optionally a product. | Application (to one institution, course, intake) | Offer (on one property) |
| **Pipeline** | An ordered set of stages, for either opportunities or opportunity items. A tenant can have several. | Study Abroad (cases) · Applications (items) | Sales / Rentals |
| **Stage** | One step in a pipeline. Category is `open`, `won`, or `lost`. | e.g. Consultation Booked | e.g. Inspection |
| **Lost reason** | Why an opportunity ended in a `lost` stage. | Visa refused, Chose competitor | Finance fell through |
| **Lead source** | Where a contact/opportunity came from (Facebook, Walk-in, Partner…). | — | — |
| **Partner** | An organization that refers business to us and may earn commission. | Sub-agent / Referral partner | Referral agency |
| **Product** | What is being sold or placed. Optional on an opportunity (e.g. service package) and on an item (e.g. course). `type` distinguishes them. | Service package · Course | Service · Property listing |
| **Revenue** | Money expected/received. Direct (`opportunities.amount`, e.g. service fee) and item-level (`opportunity_items.expected_revenue`, e.g. institution commission). | Service fee · Commission | Fee · Commission |
| **Activity** | Something that **happened**: call, email, meeting, message, note, or a system event. Immutable history. | Interaction | — |
| **Task** | Something that **should happen**: a follow-up with an assignee and due date. | Follow-up | — |
| **Calendar entry** | A date someone put on the calendar: an event, reminder, note, meeting, birthday. Called "a date" on screen. Distinct from *Task* (someone has to do it) and *Activity* (it happened). | — | — |
| **Document type** | A kind of file a tenant tracks (Passport, Transcript). | — | Contract, ID |
| **Document requirement** | A checklist item on an opportunity: type + status (pending/received/verified/rejected/waived). | Checklist item | — |
| **Document** | An uploaded file. May satisfy a requirement. | — | — |
| **Custom field** | Tenant-defined field on Contact/Opportunity/Organization/Product. | Preferred country, IELTS score, Intake | Budget, Bedrooms |
| **Library document** | A Word, Excel, PowerPoint or PDF file in a business's shared library, with every saved version kept. Distinct from *Document* (a file attached to a contact or opportunity checklist). | — | — |
| **Signature request** | A PDF from the library sent for electronic signature: a draft, then out for signature, then completed, declined or voided (or expired, when its time runs out). | — | — |
| **Signer** | A person asked to sign a signature request. Not a login: they open a personal emailed link, and confirm it's them with an emailed code when the request asks for one. | — | — |
| **Signed copy** | The finished PDF of a completed signature request: every signer's values drawn on the original, with a certificate of completion added. Checked on `/verify` by its SHA-256 fingerprint. | — | — |
| **Invoice** | A numbered bill to a customer: draft, then sent, then paid or void. Cannot be edited once sent. | — | — |
| **Payslip** | One employee's pay for one authorised roster period: draft until released, then visible to that employee and fixed. | — | — |
| **Supplier** | A business the workspace buys from, with a price list, delivery days and an ordering lead time. | — | — |
| **Purchase order** | A numbered order to one supplier for one delivery date, sent through that supplier's order channel (email today). | — | — |
| **Inventory item** | Something the workspace keeps in stock, with a running quantity on hand in a unit of the tenant's choosing. | — | — |
| **Stock movement** | One change to an item's quantity: received, used, wasted, a correction, or a stocktake. Never edited or removed. | — | — |
| **Employee** | A person the workspace has hired or offered work to. Not a login: an employee may never sign in. | — | — |
| **Employee ID** | The number the system gives an employee when they are hired. Unique, never reused and never changed: it is how one employee is told from another, whatever their name. | — | — |
| **Department** | A named group of employees. The tenant decides what it stands for: department, division, site. | — | — |
| **Change to pay conditions** | An agreement that takes over from someone's current one on a chosen date, once the business and the staff member have both signed. | — | — |
| **Employment contract** | The terms offered to an employee, frozen once sent and accepted through a one-time link. | — | — |
| **Roster** | A week or a fortnight of planned shifts for the workspace. A draft until published. | — | — |
| **Shift** | One planned block of work on a roster, with breaks and optionally a position. *Vacant* while nobody is on it. A draft until published, shift by shift. | — | — |
| **Position** | Called *roster team* in code (`roster_teams`). A named, coloured group people are rostered into; the tenant decides what it stands for (a role, an area, a level). Not the same as *Team* in record scope, which is who reports to whom. | — | — |
| **Loading** | A multiplier of the contract hourly rate for a Saturday, a Sunday or a public holiday. 1 is the ordinary rate. | — | — |
| **Owner** | The user responsible for a contact or opportunity. Drives `own` scope. | Consultant | Agent |
| **Scope** | How far a permission reaches: `own`, `team`, or `all`. | — | — |
| **Ticket** | A customer's request for help, numbered per business, from first contact to closed. May follow an inbox conversation. | — | — |
| **SLA policy** | A business's response targets by priority: a first reply within, and solved within, so many counted hours. Priority `normal` is shown as Medium. | — | — |
| **Business hours** | The opening hours, in one timezone, that response targets count in; public holidays can be skipped. | — | — |
| **Knowledge base article** | A help page a business writes in Markdown and publishes on its public help portal (`/help/<slug>`). Drafts are seen only by its editors. | — | — |
| **On track / At risk / Breached** | Where a running target stands: before its at-risk point, past it, or past its due time. A target stands still (Paused) while the ticket is pending the customer. | — | — |

## Words to avoid in code

| Don't write | Write |
|---|---|
| lead (as a table/type) | contact (+ opportunity in the first stage) |
| deal, case (as a table/type) | opportunity |
| application, offer, submission (as a table/type) | opportunity item |
| course, package | product |
| customer, student, client, prospect | contact |
| account, company, university, agency | organization |
| note, log, interaction, communication | activity (type `note`, `call`, …) |
| reminder, follow-up (as a table) | task |
| agent (for referrers) | partner |
| status (for pipeline position) | stage |

**Lead** is a contact with a lead status (`contacts.lead_status_id`), being qualified before it
becomes an opportunity (docs/leads.md, ADR-051). It is a state of a contact, not a separate data
object: code says "lead" for that state (`modules/leads`), and the contact stays the record.

| Word | Meaning |
|---|---|
| **Lead type** | `b2b` (selling to a business, through the SDR → rep handover) or `b2c` (selling to a person) |
| **Lead status** | The business's named step for a lead; its **kind** (new, working, pending_acceptance, returned, converted, closed) drives behaviour |
| **Sub-source** | The detail under a lead source (Marketing → Meta ads) |
| **Originator** | The SDR/BDR who worked a lead before handing it over; credited in reports |
| **Handover** | Passing a qualified lead to a sales rep, who **accepts** (converting it) or **returns** it with a reason |
| **Routing rule** | How a new or handed-over lead picks its person: conditions, round robin or least loaded |
| **Upload batch** | One spreadsheet import, with its shared source, campaign and per-row report |
| **Sequence** | A named list of outreach steps that becomes tasks for a lead |
| **Erase** (anonymise) | Clearing a person's personal data on request; the record stays as "Erased" |
