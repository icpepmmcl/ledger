# Handover guide

For the officers taking over the ICpEP-MMCL Ledger. You do not need to know how to code.

The ledger is at <https://icpepmmcl.github.io/ledger/>. It is meant to keep running without code changes.

> This page is public. Never write passwords, keys or personal details here.

## What to pass on

Hand over the logins to these three organization accounts, in person or through a password manager.

| Account | What it does | If you lose it |
| --- | --- | --- |
| **GitHub** (`icpepmmcl`) | Holds the app and publishes the website | The site stays up, but nobody can change it |
| **Supabase** | Holds the records, officer logins and permissions | Nobody can add officers or reset passwords |
| **Google** | Stores the receipt photos in Drive | Receipts may stop opening or uploading |

For each account, check that the recovery email and phone belong to the organization or a current officer, and move any two-step verification to the new officer's phone.

## Every turnover

**Outgoing officers**

1. Finish recording transactions and receipts.
2. Compare each wallet's balance with the real cash and account balances.
3. Save a copy of the records, as described in [Every month](#every-month).
4. Hand over the three accounts and the officer logins.

**Incoming officers**

1. Sign in to the ledger with your position's login and select **Change password** at the top. This signs out everyone else using that login.
2. Change the passwords of the GitHub, Supabase and Google accounts. If receipts stop working afterwards, see [Receipts do not open or upload](#receipts-do-not-open-or-upload).
3. Check who can edit. In Supabase, open **Table Editor**, then `ledger_officer_assignments`. Only the Treasurer, Treasurer Secretariat and Auditor positions can change records; everyone else can only view. Keep the same login for each position; do not delete it and make a new one.
4. Check the keep-awake job (next section).
5. Record a real transaction with its receipt, then open the receipt to confirm everything works.

## Every month

1. **Save a copy of the records.** In Supabase, open **Table Editor**, then `ledger_transactions`, and export it as CSV. Do the same for `ledger_wallets`, `ledger_collections`, `ledger_collection_members` and `ledger_collection_transactions`. Put the files in the organization's private Drive. They contain people's names, so do not share them publicly. You can open these copies in a spreadsheet, but they do not restore the ledger by themselves.
2. **Check the keep-awake job.** On GitHub, open the ledger repository, then **Actions**, then **Keep database awake**. The latest run should have a green check and be from the last few days.
   - If you see a notice that the workflow is disabled, select **Enable workflow**.
   - Then select **Run workflow** to run it once.

The job matters because Supabase pauses a free project that nobody uses for about a week.

## When something goes wrong

### The ledger does not load

1. Check your internet connection and try another device.
2. Sign in to Supabase. If the project says it is **paused**, select **Restore** or **Resume** and wait a few minutes. Do this soon: a project left paused for too long can no longer be restored from the dashboard.
3. Check the keep-awake job above, so it does not pause again.

### Someone forgot their password

Logins use made-up addresses ending in `.invalid`, so reset emails cannot arrive. The Supabase administrator sets a temporary password instead:

1. In Supabase, open **Authentication**, then **Users**, and copy the login's full address, including `.invalid`.
2. Open **SQL Editor** and run this with the two values replaced. Keep the quotation marks.

   ```sql
   update auth.users
   set encrypted_password = extensions.crypt('TEMPORARY-PASSWORD', extensions.gen_salt('bf'))
   where email = 'LOGIN-ADDRESS.invalid'
   returning email;
   ```

3. It should show exactly one address. If it shows none, the address was mistyped and nothing changed.
4. Ask the officer to sign in and use **Change password** right away. Then delete the query from the SQL Editor, because it contains the temporary password.

### Receipts do not open or upload

The ledger's permission to use Google Drive has probably expired or been removed. The records themselves are safe.

1. Check that the organization's Google account still works and the receipts folder is still in its Drive.
2. The permission has to be granted again, which takes someone comfortable with a computer. Follow **Google Drive receipts** in the [README](README.md#google-drive-receipts), step 3, then replace `GOOGLE_REFRESH_TOKEN` in Supabase under **Edge Functions**, then **Secrets**.

### "This would leave a wallet at −₱…"

The change would mean a wallet spent money before it had any. Check the date and amount, or record the missing income first. Nothing was saved.

### "Save not confirmed" or "Retry"

Press save again without changing the form. If you already closed it, look for the transaction in the ledger before entering it again, so it is not recorded twice.

### A transaction is wrong

Use **Edit**, or **Void** if it should not exist. Both ask for a reason and stay in the history. Never change records directly in Supabase.

## What not to touch

- **Supabase:** do not edit or delete rows in tables whose names start with `ledger_`, except officer assignments. Do not delete logins, positions or wallet types; mark positions and wallet types inactive instead.
- **Supabase, other tables:** `facebook_feed` and `facebook_sync_state` are not used by the ledger. Check what uses them before removing them.
- **Google Drive:** do not move, rename or delete the receipts folder or anything in it.
- **GitHub:** do not delete the repository, make it private, or remove its secrets. The website depends on them.

## If someone wants to change the app

Give them the [README](README.md). They can try everything safely on their own computer, because the development version uses fake records. Every change sent to the `main` branch goes live automatically if its tests pass.

If nobody can maintain the app any more, save a copy of the records and continue in Google Sheets. Nothing is lost by moving on.
