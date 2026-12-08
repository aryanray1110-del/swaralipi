# Swaralipi — music class timetable

A phone-first timetable for a music teacher: weekly calendar, individual and batch classes, a voice assistant that understands Bengali, Hindi and English (mixed too), free-time finder, attendance, and a polished shareable timetable (picture, PDF, WhatsApp, view-only link).

## What works, and what needs keys

| Feature | Works out of the box | Needs |
|---|---|---|
| Weekly / daily calendar, add-edit-delete, multi-day classes, batches | ✅ | Supabase (free) for saving online |
| Overlap warnings, one-off reschedule, cancel a single day, pause, holidays | ✅ | — |
| Free-time view, earliest/latest free, any date | ✅ | — |
| Students, batches, attendance, weekly hours, search, undo, backup file | ✅ | — |
| Picture (PNG) and PDF export, WhatsApp share, copy as text | ✅ | — |
| View-only link for parents (revocable, no login, private notes hidden) | ✅ | Supabase |
| Voice and typed commands → preview → confirm | ✅ | One AI key on the server: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` |
| High-quality transcription of mixed Bangla/Hindi/English speech | ✅ | `OPENAI_API_KEY` (uses `gpt-4o-transcribe`). Without it, the phone's built-in speech recognition is used, with a language picker. |
| Install on the phone's home screen (PWA), opens offline | ✅ | HTTPS (Vercel gives this) |

API keys are used **only** in `/api/*` server functions. The browser never sees them, and the AI endpoints refuse anyone who isn't the signed-in owner.

## How the assistant works

1. Speech is transcribed (`/api/transcribe`) or typed.
2. `/api/parse` sends the instruction plus a short summary of the timetable to the language model, which returns a JSON plan (add / change / move once / cancel once / delete / add or remove students / pause / resume / holiday, or a free-time question).
3. The browser validates every field, matches names (tolerating small transcription slips), applies the plan to a *copy*, checks clashes, and shows a plain-language preview.
4. Nothing is saved until she taps **Yes, save**. Every save has **Undo**.
5. If something is missing ("Add Tanya"), the assistant asks one follow-up question and remembers the first part.
6. Free-time questions are answered by the app's own calculation, not by the model.

## Deploy (about 20 minutes, free tiers are enough)

### 1. Supabase (database + login)
1. Create a project at supabase.com (region: Mumbai).
2. **SQL Editor → New query**, paste `supabase/schema.sql`, **Run**.
3. **Authentication → Users → Add user → Create new user**: your mother's email and a password (tick *Auto confirm*).
4. **Authentication → Sign In / Providers → Email**: turn **off** "Allow new users to sign up", so nobody else can create an account.
5. **Project Settings → API**: copy the *Project URL* and the *anon public* key.

### 2. Vercel (website + API)
1. Put this folder in a GitHub repository (or run `npx vercel` from it).
2. vercel.com → **Add New → Project** → import the repo. Framework preset: **Other**. Build and output settings come from `vercel.json`.
3. **Settings → Environment Variables**, add (see `.env.example`):
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY` (from step 1.5)
   - `OWNER_EMAILS` = your mother's email
   - `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY` / `GEMINI_API_KEY`)
   - `OPENAI_API_KEY` as well, for the best Bengali/Hindi transcription
4. **Deploy.** You get a permanent address like `swaralipi.vercel.app`. Under **Settings → Domains** you can rename it or attach your own domain (e.g. `classes.yourname.in`).

### 3. On your mother's phone
Open the address in Chrome → sign in once → menu ⋮ → **Add to Home screen**. It now opens like an app and stays signed in.

To share with parents: **Share → Create link** gives `…/t/<random-code>`. **New link** retires the old one; **Turn off** disables it.

## Run locally

```bash
npm install
npm test            # engine + API tests
npm run build       # → public/ (website) and dist-artifact/ (single-file demo)
npx vercel dev      # site + /api on http://localhost:3000 (uses your .env)
```

## Project layout

```
src/core.js          scheduling engine: recurrence, exceptions, holidays, pauses, overlaps, free slots, stats,
                     public snapshot (strips notes/phones/locations/attendance). Asia/Kolkata throughout.
src/ai.js            assistant prompt, plan validation, name matching, preview, free-time answers
src/app.js           the interface (backend-agnostic)
src/export.js        timetable poster (canvas → PNG/PDF) and WhatsApp text
src/entry-web.js     Supabase + /api backend, sign-in, public link view, microphone handling
src/entry-artifact.js backend for the hosted Claude demo
api/                 Vercel serverless functions: config, parse, transcribe
supabase/schema.sql  table, row-level security, public-link function
test/                node:test suites
```

## Notes and limits
- Data model: one JSON document per teacher (fast, simple, easy to back up from **Settings → Save a backup file**).
- Reminders are shown in the app ("Next: Beginners at 4 PM, in 40 min"). Phone push notifications are not included; they need a push service and are a reasonable next step.
- Model names are configurable by env var (`ANTHROPIC_MODEL`, `OPENAI_MODEL`, `GEMINI_MODEL`, `OPENAI_STT_MODEL`) in case a provider renames them.
