# ICpEP-MMCL Ledger

A financial ledger for ICpEP-MMCL officers, built with TypeScript, Vite, and Supabase. It tracks accounts, wallet balances, transactions, and receipts.

**Taking over the ledger?** Start with the [handover guide](HANDOVER.md). It needs no coding knowledge.

## Features

- Record income, expenses, and transfers across position accounts and wallets.
- View transaction history, search and filter records, and copy a transaction ID.
- Correct amounts or void mistakes with a reason and an audit trail.
- Upload and view Google Drive receipts; replacements retain the previous version. Phones and tablets can also take the receipt photo with the camera.
- Add an optional note (up to 500 characters) when recording a transaction, and edit it later with a reason; changes appear in history.
- Group income in collections, track progress toward goals (overall and per person), and preview the potential grand total.
- Keep open dashboards updated through Supabase Realtime.
- Lock editing while the device is offline, and refresh when the connection returns.
- View the dashboard as it was on a past date.
- Save a one-page financial status report, or download a CSV backup of the records.
- Let officers change their own password.

All signed-in officers can view the detailed ledger and receipts. Only authorized editors can make changes. Visitors who are not signed in see a view-only ledger: the grand total, wallet balances, collections and transactions, without member names, officer positions or receipts. It reads from the `public_ledger()` database function, which must exist in Supabase.

## Development

### Phase 1: Core ledger (December 19-24, 2026)

Moved the records into one shared, permanent ledger.

- Officer sign-in with usernames, and automatic deployment to GitHub Pages.
- Dashboard with position accounts, wallets, balances and transaction history.
- Income, expenses and transfers, stored in Supabase and updated live on every open device.
- Amount edits and voids, each with a reason and a permanent history.
- Receipts stored in the organization's Google Drive, with earlier versions kept.
- Collections with goals and a projected total.
- A mock ledger for trying changes without touching real records.

### Phase 2: Daily use and handover (December 25-27, 2026)

Made the ledger faster to use, open to members, and easier to pass on.

- **Collections:** per-person tracking, sponsors, open amounts, archiving, linked expenses, money returned, and collected, spent and net totals.
- **Corrections:** title, date, category and note edits, all kept in history. A refused change names the wallet and date that would run short.
- **Receipts:** required for new transactions, camera upload on phones, and a preview with details, previous and next, and rotate.
- **Everyday use:** compact rows, repeat last action, a view of any past date, full-balance transfers, a better phone layout, and an offline lock.
- **Transparency:** a public view-only page without names or receipts.
- **Handover:** CSV backup, password changes in the app, a job that keeps the database awake, a handover guide, and a copy of the backend in this repository.

### Phase 3: Reporting and yearly closing (in progress)

Yearly closing is not available in the app yet.

- **Reporting:** available now. See **Records** under Features in detail.
- **Close the year:** at officer turnover, confirm the balances, save a snapshot and lock the year. Mistakes found later are corrected with a new transaction in the current year.

## Getting started

Requires Node.js 22.12 or newer.

```powershell
npm install
npm run dev
```

Open the address printed in the terminal. The development server always uses an **in-memory mock ledger**, even when accessed from another device. Sign in with any username and password; do not use real credentials. Mock changes and files are lost on reload and never reach Supabase or Google Drive. **Mock Transactions**, in the + menu, adds a batch of random records that includes every kind of entry, with receipts and collections. A production build served on localhost also uses the mock.

```powershell
npm test       # Run tests
npm run build  # Type-check and build
```

Mock testing does not verify the real database, permissions, Drive integration, or realtime behavior.

## Using the ledger

- Create an account with at least one nonzero opening balance. Use its menu to add wallets; `Cash` must be available.
- Use the action menu to record income, expenses, or transfers, then attach a required receipt. A date section's + opens the same menu with that date selected. Income and expense categories are optional on supported backends. Balances are derived from transactions, and the backend rejects changes that would make a historical balance negative.
- Edit an amount or category with a reason; the change is recorded in history. To correct a mistaken entry, use **Void** and provide a reason. Voids retain history, remove the balance effect, and cannot be undone. Record actual refunds as separate transactions.
- To add or replace a receipt, open **Edit** and select **Receipt**. Replacements require a reason. Use **View receipt** on the card or in its history to preview it; the preview shows the transaction's details, steps to the **Previous** or **Next** receipt (also with the arrow keys), and has **Rotate** and **Download** buttons. Rotating only turns the preview; the saved file is unchanged. Receipts already opened are kept in memory until the page is closed or you sign out; nothing is saved on the device.
- Use the copy icon before **Recorded by** to copy a transaction's ID. Production IDs are UUIDs; mock IDs are for testing only.
- Create collections with a title and an optional goal. Link income when recording it, or open the transaction actions and choose **Add to collection** or **Change collection**. Swipe left on mobile, or hover and select **Edit** on desktop to open the actions. Collection totals exclude voided income; linked transactions remain in the main ledger and are counted once. Editing a collection or changing a link requires a reason.
- A collection can optionally track people by name (no account needed). In the **People** step, paste one name per line with an amount for each, then adjust individuals; the goal becomes their total. Income linked to such a collection must name a person, chosen from a searchable list. **Allow sponsors** also accepts income that counts toward the overall goal without marking anyone as paid. A person with linked transactions, including voided ones, can be renamed but not removed.
- **Repeat last action**, the round arrow button at the lower left, or **Record again** in any transaction's actions, opens a new one with the same title, amount, date, category, wallet and collection. The person, note and receipt start empty, and it goes straight to the receipt step, which shows a summary to check before saving. If something is still needed, such as the person in a collection with set amounts, it stops there first.
- Leave the amounts empty to only record what each person pays. The card lists what was paid, puts equal amounts on one row (with or without names), and shows no "paid of" figures. When recording or linking a payment, the person is optional and can be a new name, which joins the collection. In one collection, either everyone has an amount or nobody does.
- Expenses can be linked to any collection, when recording them or from the transaction actions. The card and the public page show **Collected**, **Spent** and **Net** (collected less spent). Linking does not change wallet balances or the collected total. An expense can also name a person, as **Returned to**, for money given back to someone who paid too much: it comes off what that person paid and off the goal. Expenses without a name leave both alone.
- Archive a collection explicitly from its menu; it shows **Complete** if its goal was reached and **Archived** otherwise. Archived collections remain visible with their history, cannot receive new links until restored, and do not affect projections. A collection can be deleted only when it has no linked transactions, including voided entries; deletion hides the collection while preserving its audit history.
- Transactions show as one-line rows; click or tap a row to expand it, which closes the one that was open (keyboard focus also opens a row). Back-to-back payments to the same collection are grouped under one header showing the collection, payment count, and total.
- Income can exceed a goal. The collection shows the excess, while the actual income remains in the ledger and balance. Use the grand-total card's controls to view the projected total when at least one active collection has a goal. It adds remaining goals to the current grand total, excludes archived collections and collections without goals, and assumes no other balance changes. It is an estimate, not a balance.

- **Past date**, beside **Collapse all**, opens the whole dashboard as it was at the end of a chosen day: balances, collections and transactions. It goes by transaction date and includes later corrections and voids. A collection appears from its first transaction and keeps its current goal and status. This view cannot be edited; **Back to today** closes it. A backup still covers the whole ledger.
- **Flag transaction**, in a transaction's actions, records an explanation for the report. Every officer sees it; the public page does not. A flag can be changed or removed, and is not part of the transaction's history. It needs the flags migration in `supabase/migrations/` to have been applied; until then the option is hidden. Transfers cannot be flagged.
- **Records**, beside **Past date**, does two things for the dates you choose. **Save report** makes a financial status, as an image or a PDF. The image is a single picture that grows taller to fit every line; the PDF uses square pages. The PDF also attaches every receipt in the period, two to a page, so share it with care: what was held before the first date, money out and in by event (one line per collection, otherwise per title), unfinished collections, and each wallet's balance, with a QR code to the public ledger. Voided transactions are left out, and in the PDF long periods continue on more pages. **Money on hand** takes the counted amount of each wallet; where it differs from the ledger, the report shows by how much. Counted amounts are not saved. Flagged transactions are printed in italics with *, ** and so on, and their explanations are listed under the table. **Download CSV** saves a spreadsheet of every transaction, with voided ones included and marked. It contains people's names. It is a readable copy and cannot restore the database by itself.
- **Change password**, beside your position at the top, needs the current password and signs out every other device using that login. It sends no email. A forgotten password must be reset by the Supabase administrator; see the [handover guide](HANDOVER.md).

Receipts accept JPEG, PNG, or WebP files up to 10 MB. Uploads use the transaction ID as their filename, with an extension matching the file type. Replacements can share a filename; their retained versions are separate files. Files are served through the signed-in ledger, without public Drive sharing.

Upload progress measures the transfer to the receipt service. After it reaches 100%, saving continues until the service confirms the receipt.

Dates use the Asia/Manila timezone. New entries are limited to August 1, 2026 through today; older existing records remain visible through month navigation.

## Production setup

The [`supabase/`](supabase/README.md) folder holds a copy of the database structure, policies, functions, and receipt service. Supabase runs its own copy, so changing these files does not change the live backend. The copy contains no records or secrets. Back up the database and test changes against a separate project before applying them to production.

### Supabase

1. Enable email/password authentication. Disable public sign-ups and anonymous sign-ins; an administrator provisions officers.
2. The app trims and lowercases each username and appends `.invalid` to form its Supabase Auth email. Create and confirm that email and password in Supabase. These synthetic addresses cannot receive confirmation or password-reset emails.
3. Provision the ledger schema, snapshot and mutation functions, row-level security, shared position-account links, active officer positions, and wallet types. Keep an active wallet type named `Cash`.
4. Configure read access for signed-in officers and editor authorization for approved roles. The separately managed receipt authorization currently uses active Treasurer, Treasurer Secretariat, and Auditor assignments. A missing assignment must not grant editing access or prevent ledger read access.
5. Configure a private Realtime Broadcast channel named `ledger-updates`. Successful writes emit a `changed` event without ledger data; authenticated officers must be allowed to receive it. The app then reloads its protected snapshot.
6. Deploy the separately managed collections backend and its snapshot capability before using collections in production. Until then, the app hides collections. The current officer position falls back to a generic label if its link or snapshot support is unavailable. Optional goals and collection archiving/deletion each require separately managed backend upgrades; until their capabilities are available, goals remain required and lifecycle actions are hidden.
7. Apply the separately managed collection people database changes. The app hides people and sponsor options until the snapshot reports that capability.
8. Deploy the separately managed transaction receipt creation and category edit changes and their snapshot capabilities. Transaction creation is unavailable until receipt creation is supported; optional categories and category editing require the category capability.
9. To enable notes, have the ledger backend store the optional `note` (at most 500 characters) sent with `create_transaction` and `create_collected_income`, return it on each transaction in `ledger_snapshot()`, and report `notesEnabled: true`. Note edits arrive through `edit_transaction` with `note` (empty removes it), `expectedNote` and `reason`, and must add a history entry with `kind: "note"` and `noteValue` (`null` when removed). Keep notes out of `public_ledger()`. Until then, the app hides the note field.
10. To allow people without set amounts, let a collection person's `goal` be `null` (the collection target is then the one typed, or none), accept `memberName` on `create_collected_income` and `set_transaction_collection` to add that person when they are not listed, and report `collectionOpenAmountsEnabled: true`.
11. To allow linked expenses, accept a collection on `create_collected_income` and `set_transaction_collection` for expense transactions, report `collectionExpensesEnabled: true`, and have `public_ledger()` return each collection's `total` from income only, plus `spent` from expenses.
12. To allow returns, keep a person on linked expenses, report `collectionReturnsEnabled: true`, and have `public_ledger()` return each collection's `returned` total (linked expenses that name a person).

Copy `.env.example` to `.env` for a production build:

| Variable | Description |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase public publishable or anon key |

These values are visible in the browser. Never put a Supabase secret or `service_role` key in a `VITE_` variable or commit credentials.

### Google Drive receipts

Officers sign in through Supabase. The separately configured Google account belongs to the organization and is used by the receipt service to access Drive; officers do not sign in with Google.

1. Create a Ledger folder in the organization's Google Drive and note its folder ID. The service creates `Receipts/<year>/<month>` inside it using the transaction date.
2. Enable the Google Drive API, configure the OAuth consent screen, and create a **Desktop app** OAuth client. Keep its downloaded JSON outside this repository.
3. Authorize the organization account to obtain a refresh token: run `npm run google-auth -- "path/to/client_secret.json"` and open the printed link. The current integration uses the broad Google `drive` scope. Restrict access to the Google account, Supabase project, and secrets, and review Google's OAuth publishing and verification requirements. External apps in testing can receive expiring refresh tokens.
4. Set Edge Function secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_DRIVE_LEDGER_FOLDER_ID`, and `LEDGER_ALLOWED_ORIGIN` in Supabase. The function also uses Supabase-provided `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Never expose these secrets to the frontend or commit them.
5. Apply the separately managed editor authorization and receipt database changes, then deploy the `ledger-receipts` Edge Function with JWT verification enabled. Deploy the app after the backend is ready.
6. Test upload, replacement, history, viewing, editor and non-editor access, retries, and realtime updates in a separate project and Drive folder before production.

The separately managed Edge Function must enforce the same JPEG, PNG, and WebP upload allowlist. Deploying only the frontend does not prevent unsupported uploads to an older function.

The service checks file signatures and size, but does not fully validate or scan file contents. A matching image signature does not guarantee a safe file.

Drive and PostgreSQL cannot commit together. A transaction can be saved before its receipt, and an interrupted upload can leave an unlinked Drive file. Retry the same form unchanged. If you close it or reload, inspect the ledger and add the receipt to the existing transaction rather than creating it again. Administrators should reconcile unlinked files before deleting them.

### Deploy

The GitHub Actions workflow runs tests and builds before deploying to GitHub Pages on a push to `main` or a manual run. Set Pages to use GitHub Actions and configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as repository Actions secrets. The app is built for the `/ledger/` path.

## Administration

### Positions and wallet types

An authorized Supabase administrator can manage these catalogs in the project's Table Editor. Names must be trimmed, nonempty, unique ignoring case, and must not contain `|`. Keep `Cash` active. The app orders active entries by `sort_order`, then name; reload the dashboard to see catalog changes.

For a new officer position:

1. Add the position to `officer_positions`. With the separately configured synchronization trigger, a matching row is created in `officer_position_accounts`.
2. In Supabase Authentication, create and confirm the position's login if it does not already exist. Copy its user ID.
3. In `officer_position_accounts`, set the matching row's `user_id` to that Authentication user ID. This link identifies the position; ledger editing permissions remain separate in `ledger_officer_assignments` and the backend authorization rules.

For handovers, keep the same login and change its password in the app rather than deleting it. A recreated login has a new user ID and must be linked again; review its ledger editing access as well. To retire a position, mark it inactive rather than deleting it.

To add or update a wallet type, edit `wallet_types` in the Table Editor. Activate it to make it available in the app.

## Troubleshooting

- **Cannot sign in:** Check the production environment variables, provisioned account, and Supabase Auth settings. Rebuild after changing environment variables.
- **Ledger does not load or edit controls are missing:** Check backend setup, connectivity, catalog data, access policies, and editor assignments.
- **Receipt unavailable:** Check the receipt backend, Edge Function secrets, Google authorization, and Drive folder access.
- **Save not confirmed:** Retry the same form unchanged in the same session. After reloading, inspect the ledger before entering it again.
- **Updates delayed:** Refreshes wait while a form or menu is open to protect unsaved input. The app warns about disconnected or failed refreshes and retries failed refreshes.

## Project structure

- `src/` - app, styles, and ledger logic.
- `public/` - assets, app manifest, and service worker.
- `test/` - automated tests.
- `.github/workflows/deploy.yml` - GitHub Pages deployment.
- `.github/workflows/check.yml` - tests and build for pull requests.
- `.github/workflows/keep-alive.yml` - keeps the free Supabase project from pausing.
- `HANDOVER.md` - guide for the next officers.
- `SECURITY.md` - how to report a security problem.
- `supabase/` - copy of the database structure and receipt service.
- `.env.example` - frontend configuration names.

## License

[MIT](LICENSE)
