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

Apply [`supabase/migrations/20261223000000_ledger_catalogs.sql`](./supabase/migrations/20261223000000_ledger_catalogs.sql) once in the project's SQL Editor (or through Supabase migrations). It creates and seeds `officer_positions` and `wallet_types`. Signed-in users can read active entries; ordinary app users cannot edit them. Manage the tables through an authorized Supabase administrator:

- Add rows with a unique `name`; leave `id` blank for an automatically generated stable ID. Use `sort_order` to control display order and `is_active` to hide an entry from new selections.
- Do not delete entries or change their IDs; deactivate unused entries instead. The Cash entry is required and cannot be renamed, deactivated, or deleted. Names must be unique ignoring case, have no leading/trailing spaces or `|`, and be at most 100 characters.
- The app fetches the lists when the dashboard starts. Changes appear the next time it starts, without rebuilding. If loading fails, use **Try again** after checking the project and migration.
- To verify, sign in, add an active test position or wallet type in the Table Editor, then start a new dashboard session and check the picker. Remove test entries by deactivating them.

The current in-memory ledger stores names for the duration of a session, not catalog IDs. Refreshing or signing out **erases all accounts and transactions**, so do not use real financial data for this test. Persistent finance storage must use the stable catalog IDs and preserve historical labels where needed.

Accounts and transactions created in the dashboard, including wallet balance changes and new categories, are temporary and disappear on refresh or sign-out. Positions with zero balances are hidden from the account cards and can be added again with a non-zero initial amount. Each account starts with a Cash wallet; GCash, Maya, GoTyme, Maribank, BDO, VYBE and DiskarTech can be added when creating it. Creating an account records an income transaction for each non-zero starting wallet balance. Choose a transaction type from the action menu, then enter its details and select wallets in separate steps. Selecting an empty calendar date opens the action menu for that date. Income and expenses use an existing category or create one by entering a new name. Transfers can move money between different wallets on visible accounts, including wallets within the same account. A wallet selected for one side of a transfer is hidden from the other picker. Its monthly calendar runs from August 2026 through today; date-range filtering searches across months and temporarily hides month navigation.

Transaction history for zero-balance accounts remains visible when all visible accounts are selected. Income and expense actions are available when an account card is visible; transfers require at least two wallets on visible accounts. Expenses and transfers cannot exceed the source wallet balance.

## Ledger flow and future storage

The core transaction types are income, expense, and transfer; future features such as collections should wrap these types. Create a position account with Cash and optional wallets, or add wallets later using Manage wallets in its card's three-dot menu. Non-zero starting balances create initial income entries. Income adds to a wallet, expense subtracts from it, and transfer moves money between two wallets. Open a transaction's edit action to enter a new total and a required reason. The card shows the current total and its history shows the original amount and each signed change; setting the total to zero preserves the entry. Unchanged totals are rejected. Corrections update affected wallet balances and are rejected if either wallet would become negative.

The current ledger and edit history exist only in browser memory and are not a tamper-proof audit trail; refreshing or signing out clears them. Supabase currently stores authentication and the two catalogs, not financial data. Future persistence must make the database authoritative: enforce authorization and wallet uniqueness, use idempotent submission, atomically validate and update balances and transaction records, and retain server-recorded correction history with actor and timestamp. Client-side checks are for usability, not security.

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
- `src/catalog.ts` fetches active officer positions and wallet types from Supabase. `src/accounts.ts`, `src/transactions.ts`, and the `src/transaction-*` modules contain account, transaction, calendar, history, and search logic. These currently operate on in-memory values; integrating Supabase finance storage will require a schema, authorization policies, and a persistence layer.

## Deploy to GitHub Pages

1. In repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.
2. Add repository Actions secrets named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Use the project URL and public publishable/anon key.
3. Push to `main` or run **Deploy to GitHub Pages** from the Actions tab. Vite's base path is `/ledger/`, matching `https://icpepmmcl.github.io/ledger/`.

The app is installable as a PWA. Its install icons are resized from `public/assets/logo.jpg`; the favicon uses the white cut-mono mark on a transparent background. Its service worker does not cache requests or user data.

The login screen reuses the landing site's Bona Nova SC and Instrument Serif fonts. Their Open Font License notices are in [`src/assets/fonts/`](./src/assets/fonts/).
