# ICpEP-MMCL Ledger

A small, mobile-friendly sign-in app for ICpEP-MMCL, built with TypeScript, Vite, and Supabase Auth.

The current app keeps the email/password sign-in screen. After authentication it shows a minimal “Hello World” page with a log-out button. Public sign-up and the finance dashboard are not included.

## Supabase setup

1. Create a Supabase project.
2. In **Authentication → Sign In / Providers → Email**, make sure Email is enabled.
3. In **Authentication → Settings**, turn off **Allow new users to sign up**. Create accounts yourself in **Authentication → Users → Add user**.
4. In **Authentication → Rate Limits**, review the limits for **Sign-ups and sign-ins** and **Token endpoint requests**. Supabase enforces these limits, including on password sign-in requests. Public sign-up is disabled in this app, so no sign-up form is exposed. See the [Supabase Auth rate limits guide](https://supabase.com/docs/guides/auth/rate-limits) for current defaults and how to adjust them.
5. Copy the project URL and its public publishable key (or legacy anon/public key) into the local environment file as described below.

No database migration is needed for the current sign-in and Hello World flow. The finance schema and related UI have been removed from this minimal version.

## Run locally

Use Node.js 22.12 or newer.

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

Set these values in `.env`:

```text
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-publishable-or-anon-key
```

Restart the Vite server after changing `.env`. Only use a public publishable/anon key in the frontend. Never use a Supabase secret or `service_role` key in `.env`, source code, or GitHub Actions. The public key is expected to be visible in the built app.

## Deploy to GitHub Pages

1. In repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.
2. Add repository Actions secrets named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Use the project URL and public publishable/anon key.
3. Push to `main` or run **Deploy to GitHub Pages** from the Actions tab. Vite's base path is `/ledger/`, matching `https://icpepmmcl.github.io/ledger/`.

The app is installable as a PWA. Its install icons are resized from `public/assets/logo.jpg`; the favicon uses the white cut-mono mark on a transparent background. Its service worker does not cache requests or user data.

The login screen reuses the landing site's Bona Nova SC and Instrument Serif fonts. Their Open Font License notices are in [`src/assets/fonts/`](./src/assets/fonts/).
