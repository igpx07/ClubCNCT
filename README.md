# Club CNCT

**One Platform. Every Club. Every Opportunity.** A BMSCE college-club discovery and management MVP built with React, TypeScript, Vite, Tailwind CSS, Supabase, React Router, Lucide and QRCode.

## What works

- Responsive public landing page, club discovery/search/filtering, club details and event pages.
- Supabase email/password signup, login, password reset, persistent sessions and protected workspace routes.
- Profile records created by an Auth trigger; public signup cannot grant manager or administrator access.
- Student dashboard, membership/application status and notification history.
- Platform admin club creation, verification, and club-specific manager assignment.
- Manager dashboard for recruitment windows, Google Form configuration, application reconciliation/approval, roster viewing and event publishing.
- Recruitment and application access enforced by PostgreSQL RLS and checked again in a security-definer function.
- Event pages with unique QR codes and PNG downloads. Members receive in-app notifications when a manager publishes an event.
- Optional Resend email delivery through a Supabase Edge Function. In-app updates work without it.

Google Forms submissions remain in Google Forms/Sheets. Club CNCT does not import responses automatically. A manager can match a response to an existing CNCT account by email and optionally store a response reference, then review the application here. Applicants need an account before membership can be attached to it.

## Install and run

Requirements: Node.js 20 or newer and a Supabase project.

```sh
npm install
Copy-Item .env.example .env.local
npm run dev
```

Set these values in `.env.local` before using authentication or live records:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
```

The anon/publishable key is designed for browser use with RLS enabled. Never put a service-role key, Resend key, or other secret in a `VITE_` variable. Without Supabase credentials, the public UI renders with honest empty states and authentication/workflows explain that setup is required; there is no fake sign-in or mock data masquerading as live records.

## Supabase setup

1. Create a Supabase project and enable Email provider in **Authentication → Providers**. For production, configure SMTP so verification and reset emails can be delivered.
2. In **SQL Editor**, run `supabase/migrations/202612050001_initial.sql`.
3. For optional demonstration listings, run `supabase/seed.sql`. These are fictional `Demo · …` records and are unverified by default. The sample event is a draft.
4. Add the project URL and anon/publishable key to `.env.local`, then restart Vite.
5. Create your own account from the signup page and verify its email if email confirmations are enabled.
6. In Supabase SQL Editor, promote the intended platform administrator using their Auth user UUID:

   ```sql
   update public.profiles
   set platform_role = 'admin'
   where id = 'AUTH_USER_UUID';
   ```

   Only a database owner/service administrator should run this step. Public signup cannot set privileged roles.
7. Sign in as the platform admin. Create/verify clubs and assign a manager by the UUID of an existing authenticated account. A manager can only access assigned clubs.
8. Replace demo information with club-approved descriptions, logo URLs and contacts. Verify a listing only when its information has been checked.

### Security model

The migration enables RLS on every application table. Public reads are limited to verified active clubs and published events. Profiles, applications, memberships and notifications are scoped to the owner, their manager, or the platform admin. Club manager assignments can only be written by platform admins. Membership approval runs through `review_application`, which verifies the manager assignment, records the decision, adds the membership on approval, and creates an in-app notification in one transaction. `set_recruitment_window` enforces assigned-club authorization, date ordering and a Google Forms URL. Recruitment dates are also checked in the database insert policy; manual closure overrides a scheduled window.

Do not disable RLS or put service-role credentials in the frontend. The browser app only receives the anon/publishable key.

## Email (optional)

The app does not claim delivery when an email provider is absent. In-app decision notifications are created by the database workflow. To enable email, deploy the included Edge Function and set its secrets using Supabase CLI:

```sh
supabase functions deploy application-decision-email
supabase secrets set RESEND_API_KEY=re_... EMAIL_FROM='Club CNCT <notifications@example.edu>'
```

The project URL, anon key and service role key are available to Edge Functions from Supabase's function environment; the service-role key must remain server-side. Configure a verified sender domain in Resend. On application decisions, the manager dashboard attempts the email function. If it is not deployed/configured, the in-app result remains authoritative and the UI reports that email is unavailable.

## Development and deployment

```sh
npm run dev       # local development server
npm run build     # type-check and production build
npm run preview   # preview the production build
```

Deploy the repository to Vercel as a Vite app. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the Vercel project environment. Add a rewrite so client-side routes resolve to `index.html` (the included `vercel.json` does this). In Supabase Auth URL Configuration, add the production site URL and password-reset redirect URL. Configure custom SMTP before relying on verification or password-reset mail.

## Limits and next steps

- Google Form response ingestion is intentionally manual; no Sheets API sync is implied.
- Event registrations are redirected to the manager-configured external URL; attendance and registration counts are not collected by this MVP.
- Managers can publish and cancel events from the manager dashboard; event edits and draft saving are natural next additions.
- Resend email delivery needs project-specific secrets and a verified sender domain.
- Replace the generated demo listings and illustrative content with approved BMSCE club information before production.
