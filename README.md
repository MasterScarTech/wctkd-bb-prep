# WCTKD Black Belt Prep (showcase copy)

A head-instructor board that walks black belt candidates from their entry rank through maintenance testing, candidate status and a prep class to the day they test, at a two-location martial arts school.

> Built with Grok Bot. This is a sanitized showcase copy: no keys, no student data, fresh git history. All hostnames, keys, IDs and the webhook token are placeholders (see `.env.example`).

## The problem
Black belt candidates are a school's most important students, and each Dan level has its own forms, requirements, fees, belt and certificate details. Tracking all that on paper meant missed uniform sizes, wrong names on certificates and surprise late fees.

## What it does
- **School switcher** (Hoover / Inverness); the owner sees both, a head instructor sees only their school.
- **Four Dan tabs** per school (1st through 4th Dan), each with its own required forms.
- **Drag-and-drop stages:** entry rank, Eligible for Maintenance Testing, Candidate, Prep Class, Tested. Every move writes a history note.
- **Compact cards** whose contents change by stage: form checkboxes, board breaking, self-defense progress (n of 5), fee, photo, certificate and belt names, uniform and belt size, extras, prep-class partner.
- **Detail panel** that auto-saves, with append-only notes stamped by the database.
- **Summary table** of everything still missing, filterable by Dan.
- **Archive and restore**, including "archive all Tested".
- **Webhook intake:** the membership system posts when a student reaches a Dan-entry rank and a new card appears in the right school and tab; authenticated by a token stored only as a hash.
- **Access control in the database** (Row Level Security on every table; history notes writable only by triggers).

## Stack
Static HTML/CSS/vanilla JS (`site/`, drag logic shared with the Lead Funnel) on Cloudflare Pages; Supabase Postgres + RLS + Auth (`supabase/migration_bbprep.sql`, additive and idempotent); a TypeScript Edge Function (`supabase/functions/bbprep-spark-webhook`); Python + Playwright tests.

## Layout
```
site/        app
supabase/    migration_bbprep.sql and edge function
tests/       Playwright integration tests (reference; need your own Supabase project)
tools/       deploy.sh
docs/        OPERATIONS.md (original operations README)
```

## Run it yourself
1. Apply `supabase/migration_bbprep.sql` to a Supabase project with a `profiles` table (roles, schools).
2. Set your project URL, publishable key and Turnstile site key in `site/js/config.js`.
3. Deploy `site/` to Cloudflare Pages (`tools/deploy.sh`) or serve it locally.
4. For intake, deploy the edge function and insert the sha256 of your webhook token into `bbprep_ingest_secrets`.

## Provenance
Built by the school owner (6th degree black belt, 28 years teaching) with Grok Bot.
