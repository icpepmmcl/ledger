# ICpEP-MMCL Ledger

A financial ledger prototype for ICpEP-MMCL officers. It provides officer sign-in and a dashboard for managing accounts and transactions.

## Main features

- Sign in with an officer username and password.
- Create position accounts with Cash and other available wallets.
- Record income, expenses, and transfers between wallets.
- Edit a transaction amount with a reason and view its edit history.
- Search and filter transactions by account and date.
- Load officer positions and wallet types from Supabase.

## Run locally

1. Install Node.js 22.12 or newer.
2. In a terminal, open the repository folder and install dependencies:

   ```powershell
   npm install
   ```

3. Copy the environment template:

   ```powershell
   Copy-Item .env.example .env
   ```

4. Open `.env` and set the variables described in [Setup](#setup).
5. Start the development server:

   ```powershell
   npm run dev
   ```

6. Open the local address printed in the terminal. Select **Sign in** and use a provisioned officer account.

Restart the server after changing `.env`.

## Setup

You need access to a Supabase project and a provisioned officer account.

- Enable email/password sign-in in Supabase Auth. The app has no sign-up form; disable public sign-ups in Supabase and create officer users as an administrator.
- The app trims and lowercases the entered username, then appends `.invalid` to form the email sent to Supabase Auth. Create and confirm the user with that resulting email and a password. This synthetic address cannot receive confirmation or password-reset emails.
- The project must provide active officer positions and wallet types. The signed-in role needs permission to read them under the database's access policies. An active wallet named `Cash` is required.
- Database setup is maintained outside this repository. Ask the project administrator for access and setup details.

Set these variable names in `.env`:

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase public publishable or anon key |

The browser can see these values. Never put a Supabase secret or `service_role` key in the frontend or this repository.

## How it works

The app starts in `src/main.ts` and uses Supabase Auth for sign-in. After sign-in, `src/ledger-app.ts` loads the active position and wallet lists through `src/catalog.ts` and opens the dashboard.

The dashboard keeps accounts, balances, transactions, categories, and edit history in browser memory. Transaction functions validate changes and update that temporary state. Supabase does not store the financial records.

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

Changes appear when the dashboard starts again. Refreshing or signing out clears the temporary ledger, so do not do this with data you need to keep.

### Use the ledger

Create an account with at least one nonzero starting wallet balance. Use the account's three-dot menu to add wallets. Use the action menu to add income, expenses, or transfers. To correct a transaction, open its edit action and enter a new total and a reason.

### Test, build, and deploy

```powershell
npm test
npm run build
```

The GitHub Actions workflow runs tests and builds before deploying to GitHub Pages on a push to `main` or a manual run. Set Pages to use GitHub Actions and configure the two environment variable names above as repository Actions secrets. The workflow builds for the `/ledger/` path.

## Known limits and common problems

- **Data is temporary.** Refreshing or signing out erases accounts, balances, transactions, categories, and edit history. Do not use the prototype for financial records you need to keep.
- Client-side balance checks and edit history are not tamper-proof. **Planned:** persistent financial records with server-side validation and authorization.
- The public ledger is still in development.
- If sign-in is unavailable, check the environment variables and restart the server. If sign-in fails, check the provisioned account and Supabase Auth settings.
- If the ledger cannot load, check the connection, catalog data, and database access policies. Select **Try again** after fixing the issue.
- A position account is hidden when all its wallet balances are zero. Expenses and transfers cannot exceed the source wallet balance.
- Catalog changes are not pushed into an already open dashboard session.
