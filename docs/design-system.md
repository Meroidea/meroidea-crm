# Design System (implementation notes)

Visual source: `../blanxer_ui_design.md` (Skydash palette), except that its indigo `#4B49AC` is
replaced by navy `#0B3F7A`, from the logo's blue (ADR-124). This file says how to apply it in
a white-label CRM built on shadcn/ui + Tailwind.

## Tokens

The palette is the **default theme**. Tenants override `--primary` (and derived tokens) with
`tenants.primary_color`, injected as CSS variables in the app layout. Components use semantic
tokens only (`bg-primary`, `text-muted-foreground`, `border-destructive`) — never hex values.

| Semantic token (shadcn) | Default | Source |
|---|---|---|
| `--background` | `#F5F7FF` | page ground |
| `--card`, `--popover` | `#FFFFFF` | surfaces |
| `--foreground` | `#1F2937` | primary text |
| `--primary` | `#0B3F7A` | CTAs, active nav, key figures; navy, from the logo's blue (ADR-124) |
| `--primary-foreground` | `#FFFFFF` | |
| `--secondary` / `--accent` | `#98BDFF` at low opacity | hover, selected rows, active nav tint |
| `--info` (custom) | `#1489CD` | badges, counters |
| `--chart-1…5` | `#0B3F7A`, `#98BDFF`, `#7DA0FA`, `#1489CD`, `#F3797E` | charts (validate with the dataviz skill before shipping) |
| `--roster-*` | 16 colours, listed in `globals.css` | roster teams only, one each (ADR-130): dots, and tints up to 55% under `--foreground`. No team is grey |
| `--calendar-*` | 10 colours, listed in `globals.css` | kinds of date on the calendar (ADR-141): dots, and 16% tints under `--foreground`, always beside words |
| `--destructive` | `#F3797E` fill; darker shade for text | delete, errors, negative trends |
| `--radius` | `12px` cards, `8px` inputs/buttons | |

## Accessibility corrections to the palette

Checked against WCAG AA (4.5:1 for normal text on white):

- `#0B3F7A` on white ≈ 10.5:1 — fine for text.
- `#F3797E` (coral) on white ≈ 2.7:1, `#7DA0FA` ≈ 2.5:1, `#1489CD` ≈ 3.8:1 — **not readable as
  small text** (and white text on them fails too). Use them for fills, icons, and chart marks.
  For text (error messages, trend labels, badge text) use darker shades — coral → `#C2383F`
  (5.3:1), blue → `#3159C9` (6.2:1) — defined as `--destructive-text` / `--positive-text`.
- `#98BDFF` is a background tint only; never text.
- Don't signal state with colour alone: trend arrows, status badges with labels.
- Tenant brand colours are user input — compute a readable foreground automatically and fall
  back to the default primary if contrast is too low.

## CRM-specific patterns

- **Pipeline board**: one column per stage, header shows count + sum amount; stage colour as a
  4px top border, not a full fill. Cards: contact name, opportunity name, owner avatar, days in
  stage (amber when past `stale_after_days`), next task due, partner badge.
- **Record page**: header (name, stage stepper, owner, key actions) → two columns on desktop
  (details + custom fields | timeline with composer for call/email/note/task); tabs on mobile.
- **My Day**: sections Overdue (coral indicator) · Today · Upcoming · Stale opportunities.
- **Tables**: density toggle, sticky header, column chooser, saved filters in URL.
- **Status count bar** (from `research/selma-analysis.md`): above every list, one chip per
  status/stage/type with its count under the current search and filters; clicking filters the list
  through the URL. Colour is a small dot only — label and number carry the meaning.
  `src/components/data/status-count-bar.tsx`. Below `md` the list becomes stacked rows.
- **Record header**: identity + status badge + one-line context (owner, source, added) → quick
  actions (Email, Call) → primary **Edit** → one **Actions** menu for everything else (delete with
  confirm). `src/components/data/record-actions-menu.tsx`.
- **Privacy blur**: eye toggle in the top bar (`Shift+P`) blurs anything marked `data-sensitive`
  while screen sharing. Display aid only; masking stays server-side (`contacts.view_sensitive`).
- **Small tables on phones**: `StackedTable` (`src/components/data/stacked-table.tsx`) is a table from
  `sm` up and one labelled card per row below it, so nothing scrolls sideways.
- **Notifications** (ADR-132): `Notice` (`src/components/ui/notice.tsx`) for anything that says what
  happened or needs attention: `tone` success, error, warning or info; optional `title` and
  `action`; `size="sm"` in rows and side panels. After an action, keep a `NoticeMessage`
  (`src/lib/notice-message.ts`) in state and render `MessageNotice`; for errors, `ErrorNote`. Pass
  `onDismiss` for a message in state, `dismissible` for one that comes with the page, neither when
  the person must act. Set `role="alert"` for errors and `role="status"` for the rest. Colours are
  `--notice-*` and `--notice-*-icon`. Never build a tinted message box by hand.
- **Warning badges and cells** (stale, not sent): `--warning` fill, `--warning-border`,
  `--warning-text` (#6B4200 on #FFF6E0, 7.9:1). Never raw Tailwind ambers.
- **Mobile**: bottom-anchored primary action on record pages (log activity / add task),
  thumb-reachable per the source design doc.
- Typography: Inter (fallback system-ui). Numbers in KPI cards semibold, `--primary`.
- **Public website background**: marketing and sign-in pages sit on a fixed 20px dot grid
  (`--dot`), faded towards the screen edges (`src/components/layout/dot-background.tsx`). Not
  used inside the signed-in app, where it would compete with tables and forms.
- **File type sign**: every list or header that shows a file uses `FileTypeIcon`
  (`src/components/data/file-type-icon.tsx`): a tinted tile in the format's colour (`--file-word`,
  `--file-excel`, `--file-powerpoint`, `--file-pdf`, `--file-image`) with an icon, an extension
  tag on `md`, and a screen-reader label. `xs` is the inline pill for compact rows. The colour is
  never the only signal: the icon and the tag carry it too.
- **Create forms open centred**: creating something short (a new document) uses `Dialog`
  (`src/components/ui/dialog.tsx`), a centred modal card. Side sheets stay for editing an
  existing record beside its list.
- **Uploads**: report each file through `uploadScan` (uploading → scanning → clean, or refused);
  never show an upload's failure as small inline text only. The card sits bottom-centre above
  dialogs; the refusal is a centred `Dialog`. Respect reduced motion (the beam stops mid-page).
- **Document editor**: the embedded editor uses the light theme in our palette (ADR-108
  amendment). Its colours live in `BRAND` in `editor-host/build.mjs`; change them with
  `globals.css`.
- Dark mode: not in MVP; tokens make it a later addition.

## Forms, choices and empty screens (ADR-145)

- Buttons go in `FormActions` (`sticky` on a long form), `DialogFooter` or `SheetFooter`. The main
  button ends up bottom right by itself. Give a deleting button `variant="destructive"` or
  `text-destructive-text` and it moves to the far left. Never place buttons by hand.
- A button that can't be used yet is `<ActionButton reason={!name && 'Enter a name first'}>`. Say
  what to do, not what is wrong. `disabled` means busy, nothing else.
- Labels sit above the box. A placeholder is an example, never the label.
- An error says how to fix it: "Enter an email address like name@example.com".
- One of several: `.choice-card` on a `label` around its input (or a button with `aria-pressed` or
  `aria-checked`); `.choice-chip` for short options, filters and tabs. Do not add colours for the
  chosen state.
- More than one screen or stage to finish: show `FormSteps`.
- After saving use `useLeaveForm().saved(href)`; after deleting use `router.replace`. A scrolling
  part of a page gets `data-keep-scroll="name"`.
- `EmptyState`: a title, one or two sentences on what to do next, and an `action` or `clearHref`.

## Meroidea's logo (ADR-121)

- Use `MeroideaLogo`, `MeroideaMark` or `MeroideaWordmark` from
  `src/components/brand/meroidea-logo.tsx`; never an "M" tile, a picture of the logo or a recolour.
- Meroidea's own pages only, and MeroAI's mark (ADR-146). Inside a business, use `BrandMark`: the business's logo, else its
  initial on its colour, else Meroidea's ribbons (ADR-122). Pages its customers see pass
  `customerFacing`, which shows the initial instead of the ribbons.
- `height` is the ribbons' height: 22–30 in a header, 44–56 stacked above a card, 12 for the mark
  beside small print. Below 20 use the mark with the name in text, not the lettering.
- `motion`: `once` in headers, `ambient` where the logo stands alone on a quiet page, `still` in
  footers and small print.
- Loading: `PageLoader` (`src/components/motion/page-loader.tsx`) shows a skeleton with the ribbons
  folding above it while a page is on its way, after 0.2 s (ADR-129). It is in the website, sign-in,
  console and workspace layouts; a business with its own logo or colour sees its own mark, and
  pages for a business's customers have only the bar. Inside buttons and fields keep the small
  `Loader2`: the ribbons can't be read at 16 px. Code that changes page itself calls
  `announceNavigation()` first.
- Colours: a warm orange ribbon over a navy one, lettering MERO in orange
  `#E8690F` and IDEA in navy `#0B3F7A` (ADR-126).
- On the website, navy (`text-primary`) is for headings, buttons and step numbers. Orange
  (`text-logo-orange`) is for "your business", section icons and small highlights, never for buttons
  or small text (3:1). The one exception is "Sign in" in the website's top bar and phone menu, orange at the
  owner's request. Neither rule applies inside a business, which has its own colour (ADR-126).
- The hex colours in `meroidea-logo-art.ts` are artwork, the one exception to "tokens only".

## MeroAI (ADR-078, ADR-080, ADR-085, ADR-146)

- **Mark.** `MeroOrb` from `src/components/motion/mero-orb.tsx`. Never use a sparkle icon for
  MeroAI. Use `state="thinking"` while a MeroAI request runs and `idle` otherwise.
- **Sizes.** `size` is the height. 20–24 in a summary or row, 30 in the header button, 32–40 on a
  card, 120–140 for an empty state. Below 64 the mark is as wide as the ribbons (twice its
  height), so leave room for it in the row.
- **Look.** A turning sphere of orange and navy dots streams into a double helix, folds into
  Meroidea's two ribbons, and a beam of light leaves the finished logo; it holds about two seconds,
  then the dots spiral back into the sphere (under eight seconds a loop, ADR-146). The colours are
  the logo's own and never follow a business. Put it on a light ground: navy dots vanish on a dark
  one. While MeroAI works it rests as the sphere, with two sparks circling it.
- **Chat window.** `AssistantChat` grows out of the launcher and folds back into it (ADR-147). Its
  shape is `.meroai-window` in `globals.css`; anything that moves the launcher must do it through
  `--meroai-lift`, `--meroai-right` or `--meroai-bottom`, so the window follows.
- **Name.** The mark no longer spells the name: always put "MeroAI" beside or below it.
- **Classes.** These are for MeroAI only:
  - `.meroai-text`: the "MeroAI" wordmark, ink with a passing glint.
  - `.meroai-chip`: the mark as a button on its own (the header trigger): a quiet raised pill
    that lifts a hair on hover and settles when pressed.
  - `.meroai-button`: the one primary action of a MeroAI surface, on a shadcn `Button`: ink, a
    fine dot grain and a passing glint.
  - `.meroai-surface`: the panel background, a faint field of dots fading down the card.
  - `.meroai-edge`: the panel border, ink fading to the border colour. It combines with
    `.meroai-surface`.
- **Motion.** The mark pauses off screen and in background tabs. With reduced motion, it is the
  logo, still, the glints don't move and the chip doesn't lift. The orb is `aria-hidden`; always pair it with words.

## Automations (ADR-148)

- **Flow.** `AutomationFlow` shows a rule as one line of steps joined icon to icon: the start in a
  filled node, each step in a bordered one, a wait in a dashed one. Its words come from
  `automations/describe.ts`, written from the saved rule. Fields show as words in square brackets
  ("[invoice]"), never as `{name}`.
- **Look first, then turn on.** Whatever starts a draft (words, a ready-made one, the form), the
  person sees the flow before the one main button, "Turn it on". Emails can be read in place.
- **Waiting for your OK** sits at the top of the page, above everything else, and only when there is
  something to answer.

## Plain design and wording (ADR-125)

Rules for new screens, on the website and in the app:

- **Separators.** No middots (·) between words. Use a comma, an en dash for a code and its name
  ("469 – Rent"), or spacing between separate items. A long dash (—) only marks an empty value.
- **Labels.** Sentence case in the app and on customer pages. No capital-letter labels. The
  website's navigation links are the exception: bold capitals, except "Sign in" (ADR-126).
- **Badges and filters.** `rounded-md`, not pills. Circles are for avatars, dots and counts.
- **Boxes.** One card per group. Inside a card, separate rows with a line, not another box. Keep an
  inner box only for something that is itself a document, warning or control.
- **Coloured left edges, trailing arrows, sparkles** and stock icons (rocket, shield, globe,
  lightning) are not used. Pick an icon that shows the thing itself.
- **Wording.** Say what the screen shows or what to do next. No taglines, no praise, no "quiet".
  On the website, claim only what the product does today.

## Charts (ADR-149)

Use `src/components/charts`: `TrendLine` for change over time, `StatTile` for one figure with its
change, `RangePicker` for the period, one row above everything it changes. One measure and one axis
per chart; two measures are two charts. The period before is always the grey line. Say a change in
words with an arrow, never by colour alone and never as good or bad: fewer hours may be either.
Every chart keeps its table of the same numbers and its arrow-key reading.
