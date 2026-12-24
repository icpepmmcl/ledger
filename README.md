# ICpEP-MMCL Ledger

A financial ledger prototype for ICpEP-MMCL officers. It provides officer sign-in and a dashboard for managing accounts and transactions.

## Development phases

### Phase 1: Core ledger (current)

- Officer sign-in and a detailed ledger for signed-in officers. Only officers assigned as editors by an administrator can make changes.
- Position accounts with Cash and other configured wallet types, opening balances, and selectable opening dates.
- Wallet balances by account and a grand total, derived from recorded transactions.
- Income, expenses, and transfers with dates and descriptions; income and expenses also have categories.
- Positive transaction amount corrections and voids with reasons, audit history, and recorded officer attribution, when supported by the configured backend.
- Transaction search and filters by account, type, and date, plus month navigation and date ranges.
- Supabase persistence and server-side validation, including protection against negative historical balances.
- Database access rules (Row Level Security) and authorized server functions to protect ledger data.
- Realtime updates between open dashboards, with refreshes deferred while a form or menu is open.

### Phase 2: Collections and proof (planned)

- Collections that track their purpose, amount, due date, and who has paid. Collections will build on the existing transaction types.
- Receipt uploads to Google Drive, available with the detailed ledger.
- A public ledger view without private details, also available to officers.
- Simple reports by month or term, with export.

## Run locally

1. Install Node.js 22.12 or newer.
2. In a terminal, open the repository folder and install dependencies:

   ```powershell
   npm install
   ```

3. Start the development server:

   ```powershell
   npm run dev
   ```

4. Open the local address printed in the terminal. Development and localhost use a clearly labeled in-memory mock ledger, without signing in or connecting to Supabase. Mock changes disappear on reload; **Reset mock** also reloads the sample data.

The mock exercises the app's basic workflows but does not replace testing database functions, authorization, or realtime behavior against a separate Supabase project. Vite development always uses mock data, even when accessed from another device. A production build served on localhost also uses mock data.

## Setup

For a deployed production site, you need access to a Supabase project and a provisioned officer account. Copy `.env.example` to `.env`, set the variables below, and restart the server or rebuild after changing them. Local mock mode does not require these settings.

- Enable email/password sign-in in Supabase Auth. The app has no sign-up form; disable public sign-ups and anonymous sign-ins in Supabase, and create officer users as an administrator.
- The app trims and lowercases the entered username, then appends `.invalid` to form the email sent to Supabase Auth. Create and confirm the user with that resulting email and a password. This synthetic address cannot receive confirmation or password-reset emails.
- The project must provide active officer positions and wallet types. The signed-in role needs permission to read them under the database's access policies. An active wallet named `Cash` is required.
- The database schema is not included in this repository and must be provisioned separately. Before deploying, an administrator must set up the ledger backend, including the snapshot and mutation functions used by the app, and configure its access policies.
- An administrator manages a trusted mapping from officer users to roles outside the app. A missing role must not prevent a signed-in officer from reading the detailed ledger; it must not grant editing access.
- Configure the backend to let every signed-in officer read detailed records. Only users in the administrator-managed editor assignment list may create accounts and wallets, record, edit, or void transactions. The backend must enforce these permissions independently of the interface.
- Configure a private Supabase Realtime Broadcast channel named `ledger-updates`, with a `changed` event emitted after successful ledger writes. Allow authenticated officers to receive this channel through Realtime authorization. The event must not contain ledger data; the app reloads the protected snapshot. The database trigger and policy are managed separately from this repository.

Set these variable names in `.env`:

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase public publishable or anon key |

The browser can see these values. Never put a Supabase secret or `service_role` key in the frontend or this repository.

## How it works

The app starts in `src/main.ts` and uses Supabase Auth for officer sign-in. After sign-in, it loads the catalogs and the detailed ledger from Supabase. The backend supplies the officer's editing permission, which controls whether write actions are shown.

The intended public ledger is readable without signing in and will also be available to officers. Receipts belong to the detailed ledger and are intended for signed-in officers only. Neither the public ledger nor receipt uploads have been implemented yet.

Accounts, wallets, transactions, and edit history are stored in Supabase. Database functions authorize writes and apply each change atomically. Wallet balances are derived from transactions; a change is rejected if it would make a balance negative at any point in date and recorded order. Transactions and edits record the authenticated user and their officer position.

Voiding is for entries recorded by mistake, not actual refunds. A void keeps the transaction and its edit history visible, records the reason and officer account, and removes its effect from balances. It cannot be edited or undone. The server rejects stale submissions and voids that would create a negative historical balance. Actual refunds are recorded as separate transactions.

A newly provisioned ledger cannot recover records held only in an earlier browser session. Preserve any temporary data before reloading or deploying. If a network failure leaves a save unconfirmed, retry the same form unchanged in the same session; after reloading, verify the ledger before entering it again.

Ledger dates use the Asia/Manila timezone. Month navigation reaches the earliest recorded transaction. Date inputs are limited to August 1, 2026 through today; existing older records remain visible through month navigation. Date-range filters are also limited to recorded dates within that interval and show only days with transactions.

The dashboard refreshes after a ledger-change notification and after reconnecting. Updates wait until an open form or menu is closed, so unsaved input is not discarded. If live updates disconnect or a refresh fails, the app shows a warning; failed refreshes are retried.

## Folder guide

- `src/` - TypeScript app, dashboard, styles, and transaction logic.
- `public/` - images, app icons, manifest, and service worker.
- `test/` - tests for authentication helpers, catalogs, accounts, and transactions.
- `.github/workflows/deploy.yml` - test, build, and GitHub Pages deployment workflow.
- `.env.example` - required environment variable names.
- `vite.config.ts` - Vite configuration, including the `/ledger/` base path.

## Common tasks

### Change a position or wallet type

An authorized Supabase administrator can manage the lists in the project's Table Editor. The app shows active entries ordered by `sort_order`, then name. Keep `Cash` active. Names must be nonempty, trimmed, unique ignoring case, and must not contain `|`.

Catalog changes appear when the dashboard starts again. Reload to see updated positions or wallet types.

### Use the ledger

Create an account with at least one nonzero starting wallet balance. Select the opening balance date for its initial amounts; it defaults to today or the date chosen in the transaction list. Use the account's three-dot menu to add wallets and choose their opening balance dates. A zero initial amount does not create an opening transaction. Use the action menu to add income, expenses, or transfers. To correct a transaction, open its edit action and enter a new total and a reason.

Use **Void** on an incorrectly recorded transaction and enter a reason. The confirmation shows its current amount; the void cannot be undone. If the transaction changed while the form was open, close it, allow the ledger to refresh, and review it again before retrying.

The app enables voiding only when the backend snapshot advertises support. Before rollout, back up the database, test the separately managed migration on a separate project, deploy the updated app, and have every officer close older tabs and reopen it before voids are used. Older app versions cannot correctly display voided records.

### Test, build, and deploy

```powershell
npm test
npm run build
```

The GitHub Actions workflow runs tests and builds before deploying to GitHub Pages on a push to `main` or a manual run. Set Pages to use GitHub Actions and configure the two environment variable names above as repository Actions secrets. The workflow builds for the `/ledger/` path.

## Known limits and common problems

- The public ledger and receipt uploads are still in development; detailed records are intended only for signed-in officers.
- If sign-in is unavailable, check the environment variables and restart the server. If sign-in fails, check the provisioned account and Supabase Auth settings.
- If the ledger cannot load, check the connection, backend setup, catalog data, and database access policies. Select **Try again** after fixing the issue. If editing controls are missing for an authorized officer, check the editor assignment.
- A position account is hidden when all its wallet balances are zero. Expenses and transfers cannot exceed the source wallet balance.
- Catalog changes are not pushed into an already open dashboard session.
