# ICpEP-MMCL Ledger

A mobile-friendly authentication portal for the ICpEP-MMCL Ledger, built with TypeScript, Vite, and Supabase Auth.

The app provides a username/password sign-in screen and an in-memory finance dashboard with a log-out action. Public sign-up and persistent finance data are not included.

## Supabase setup

1. Create a Supabase project.
2. In **Authentication → Sign In / Providers → Email**, make sure Email is enabled.
3. In **Authentication → Settings**, turn off **Allow new users to sign up**. Provision accounts yourself in **Authentication → Users → Add user**, using the normalized username with `.invalid` appended as the email (for example, `user@icpepmmcl.invalid` for `user@icpepmmcl`). Set the password and confirm the account through the administrator workflow; the synthetic address cannot receive confirmation or password-reset emails.
4. In **Authentication → Rate Limits**, review the limits for **Sign-ups and sign-ins** and **Token endpoint requests**. Supabase enforces these limits, including on password sign-in requests. Public sign-up is disabled in this app, so no sign-up form is exposed. See the [Supabase Auth rate limits guide](https://supabase.com/docs/guides/auth/rate-limits) for current defaults and how to adjust them.
5. Copy the project URL and its public publishable key (or legacy anon/public key) into the local environment file as described below.

Existing email-based accounts must be migrated or reprovisioned to use the same synthetic address before their users can sign in with a username. The browser sends the synthetic address to Supabase, so it is visible in network requests and Supabase Auth; it is not a security boundary or a real email address. Test account provisioning and sign-in against the target Supabase project before deployment.

No database migration is needed for the current authentication flow. The finance database schema and persistence have not yet been implemented.

Accounts and transactions created in the dashboard, including wallet balance changes and new categories, are temporary and disappear on refresh or sign-out. Positions with zero balances are hidden from the account cards and can be added again with a non-zero initial amount. Creating an account records an income transaction for each non-zero starting wallet balance. Choose a transaction type from the action menu, then enter its details and select wallets in separate steps. Selecting an empty calendar date opens the action menu for that date. Income and expenses use an existing category or create one by entering a new name. Transfers can move money between different Cash or GCash wallets on visible accounts, including wallets within the same account. A wallet selected for one side of a transfer is hidden from the other picker. Its monthly calendar runs from August 2026 through today; date-range filtering searches across months and temporarily hides month navigation.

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

## Development and testing

Run `npm test` for the domain and search tests, and `npm run build` for TypeScript checking and a production build.

- `src/main.ts` initializes the app and service worker; `src/ledger-app.ts` coordinates authentication and dashboard lifecycle.
- `src/dashboard.ts` owns the temporary dashboard state and UI. The picker, authentication views, loading transitions, and notifications are separate UI modules.
- `src/accounts.ts`, `src/transactions.ts`, and the `src/transaction-*` modules contain account, transaction, calendar, history, and search logic. These currently operate on in-memory values; integrating Supabase finance storage will require a schema, authorization policies, and a persistence layer.

## Deploy to GitHub Pages

1. In repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.
2. Add repository Actions secrets named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Use the project URL and public publishable/anon key.
3. Push to `main` or run **Deploy to GitHub Pages** from the Actions tab. Vite's base path is `/ledger/`, matching `https://icpepmmcl.github.io/ledger/`.

The app is installable as a PWA. Its install icons are resized from `public/assets/logo.jpg`; the favicon uses the white cut-mono mark on a transparent background. Its service worker does not cache requests or user data.

The login screen reuses the landing site's Bona Nova SC and Instrument Serif fonts. Their Open Font License notices are in [`src/assets/fonts/`](./src/assets/fonts/).
