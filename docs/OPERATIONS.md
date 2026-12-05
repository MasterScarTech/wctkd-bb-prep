# World Class Black Belt Prep

Head-instructor app for moving black belt candidates from their entry rank to testing, at Inverness and Hoover.

**Preview:** https://bbprep-example.pages.dev (Cloudflare Pages project `bbprep`, production branch `main`).
Go-live approved Nov 18, 2026: custom domain `bbprep.example.com` is attached in Pages (pending until the owner adds the GoDaddy CNAME), and the hub has a Black Belt Prep card (testing-app commit 14830b3).

## What it does

- **School switcher** (Inverness / Hoover). The owner sees both. A head instructor sees only the school(s) assigned on the staff site.
- **Four Dan tabs** per school, each a drag-and-drop board:

| Tab | Entered when the student reaches | Forms |
|---|---|---|
| 1st Dan | Double Black Stripe | Pal Jang, Chil Jang, Yuk Jang |
| 2nd Dan | 1st Dan Level 6 | Koryo, Moo-il Il Jang, Moo-il Ee Jang |
| 3rd Dan | 2nd Dan Level 9 (last 2nd Dan level) | Keumgang, Moo-il Sam Jang, Taeguk Chil Jang |
| 4th Dan | 3rd Dan Level 12 | Taebaek, Moo-il Sah Jang, Taeguk Pal Jang |

  Form names live in the `bbprep_tabs` table. The owner can rename them in the app (**Rename forms** on a Dan board), or with SQL.
- **Stages**, left to right: the entry rank (Initial), Eligible for Maintenance Testing (a practice test to move from their rank to candidate), Candidate, Prep Class, Tested. Grab any card and drop it on any stage. Skipping and going back are both allowed. On a phone, press and hold the card, then drag. Every move writes a history note.
- **Cards** are compact. Name, live age (exact birthday, Chicago date), and tested date are on every card. What else shows depends on the stage: Initial and Eligible for Maintenance Testing show the 3 form checkboxes, Board Breaking, and Self-Defense (n/5 chip). Candidate shows editable items: Fee, Photo, Certificate name, Belt name, Extras, Uniform size and Belt size (0–8). Prep Class shows a Partner dropdown (other non-archived Prep students on the same school and Dan tab, or Other with a typed name, saved in `partner_student_id` / `partner_name`; a partner who has left Prep stays shown by saved name) plus the same items. Tested shows a one-line summary. Everything saves as soon as it is changed.
- **Click a card** to open the detail panel. Everything there saves automatically:
  - Eligible testing date
  - Requirements (the same 5 checkboxes)
  - Items needed: Fee paid, Uniform size (0–8), Belt size (0–8), Name on certificate, Name on belt, Photo taken, Extras ordered
  - Notes: add a note (author and time are stamped by the database), with scrollable history, newest first, including stage moves
  - Basic info: name, birthdate, entered/tested date, stage, Dan tab
  - Archive or Restore
- **Summary** tab: a quick-glance table of the item fields, stage, age, forms progress, and eligible date for the current school. It filters by Dan tab (or All), and a strip on top counts what is missing.
- **Archive**: archive one student from the panel, or use **Archive all in Tested** at the top of the Tested column. The **Archived** tab lists them, filterable by Dan, and Restore puts a card back on its board in the stage it left.
- **Add student**: name, birthdate, school, Dan tab, entered/tested date, and an optional note. The card starts in the Initial stage.
- **Spark webhook**: Spark posts when a student reaches one of the four ranks, and a fresh card is created in the right school and tab. Re-entries always make a new card.

## Access

Same World Class Staff login + Turnstile as the other example.com apps. No 2-step.
Access is decided in the database by `bbprep_my_schools()`, using the same rule as `testing_my_schools()` for the two TKD schools:

| Role (staff site) | Access |
|---|---|
| Owner | Inverness and Hoover; can rename forms; can delete rows (no delete button in v1) |
| Head instructor | Only the school(s) in `profiles.schools`; full use of those boards |
| Administrator, staff, disabled, or a head with no school | Refused |
| Signed out | Login form only |

Row Level Security on every `bbprep_*` table enforces this. The browser only uses the public key. Notes are append-only from the app, and history notes (`kind = 'system'`) can only be written by the database triggers.

## Stack

- Static HTML/CSS/JS in `site/` (no build step), modeled on the Lead Funnel (same auth, styles, and drag code).
- Same Supabase project as the staff site. `supabase/migration_bbprep.sql` is additive and idempotent: new `bbprep_*` tables, functions, triggers, and policies only. Staff-site tables, auth, `testing_*`, and `leads_*` objects are untouched.
- Edge function `bbprep-spark-webhook` (`supabase/functions/`), with verify_jwt off. It authenticates with a token in `?token=`, which is compared against a sha256 hash in `bbprep_ingest_secrets`. The token itself is not stored in the database or repo. It writes with the service role server-side, the same pattern as `leads-spark-webhook`. Posts it cannot place (unknown rank, school, or missing name) go to `bbprep_ingest_pending` and get a 422.
- Spark location ids: 1001 = Inverness, 1002 = Hoover (`bbprep_spark_locations`, copied from the lead funnel mapping).
- Brand colors only: red `#D03040`, blue `#20C0F0`, white, black (plus neutral greys).

## Spark payload (for the automation)

One automation per rank trigger, all posting to the same URL (the token is kept privately and never committed).

| Field | Example | Notes |
|---|---|---|
| `firstname` / `lastname` | Jordan / Lee | or a single `name` |
| `birthdate` | 05/14/2014 | MM/DD/YYYY, YYYY-MM-DD, or "May 14, 2014". Used for live age |
| `rank` | Double Black Stripe | the NEW rank: `Double Black Stripe`, `1st Dan Level 6`, `2nd Dan Level 9`, `3rd Dan Level 12`. Typed as fixed text in each automation |
| `locationID` | {LOCATION-ID} | picks the school; or send `school=Inverness` / `school=Hoover` |
| `testdate` | 11/14/2026 | optional; defaults to the day Spark posts (Chicago) |
| `contactID` | {CONTACT-ID} | optional; stored for reference |

## Deploy

```bash
tools/deploy.sh
```

Needs wrangler 4 in `/tmp/wr4` and a wrangler login. It only updates `bbprep` production (`main`), and creates the project the first time. It never adds a custom domain or changes DNS.

Database: run `supabase/migration_bbprep.sql` as the database owner (safe to re-run). Edge function: deploy `supabase/functions/bbprep-spark-webhook/index.ts` with verify_jwt off.

## Preview sign-in limitation

The staff Turnstile widget allows `example.com` (and subdomains), not `*.pages.dev`. Sign-in on https://bbprep-example.pages.dev will fail the "I am human" check until `bbprep.example.com` is attached. Tests use headed Chrome with a hostname workaround that serves the pages.dev files under `bbprep.example.com`. Do not add `*.pages.dev` to the widget.

## Go-live

1. Done: Cloudflare Pages > `bbprep` > Custom domains > `bbprep.example.com`.
2. GoDaddy DNS for example.com: CNAME `bbprep` -> `bbprep-example.pages.dev` (the owner adds it).
3. Done: Black Belt Prep card on the hub (`/path/to/project/hub/js/app.js`, `tools/deploy.sh Hub`), owner + head instructors.
4. Set up the four Spark automations from the payload above.

## Tests

```bash
DISPLAY=:8 python3 tests/stage_v1.py
DISPLAY=:8 BP_LOCAL_SITE=../site python3 tests/stage_v1.py   # unreleased local files under the real hostname
```

The test creates temporary example.com logins (owner, Inverness head, Hoover head, administrator, head with no school) and test students named `BP Test …`. It posts test payloads to the webhook, covers the board, drag, checkboxes, detail panel, notes, items, eligible date, summary, archive/restore, archive-all-Tested, add student, form renaming, RLS scoping, and the phone layout, and writes screenshots to `screenshots/`. Afterward it deletes the temporary users, credentials file, test students, notes, and held webhook rows.
