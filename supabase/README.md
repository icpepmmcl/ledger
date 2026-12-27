# Backend copy

What Supabase needs to run the ledger, kept here so it can be rebuilt. The app does not read this folder, and changing a file here does not change Supabase.

| File | What it is |
| --- | --- |
| `schema.sql` | Database structure: tables, functions, triggers, access policies and permissions |
| `functions/ledger-receipts/` | Receipt service, which stores and opens receipts in Google Drive |
| `export-schema.sql` | Read-only query that writes `schema.sql` from the live database |

## Rebuild

Only needed if the Supabase project is lost. This restores the structure, not the records, so keep the monthly copies described in [HANDOVER.md](../HANDOVER.md).

1. Create a new Supabase project. Turn off public sign-ups and anonymous sign-ins.
2. Run `schema.sql` in the SQL Editor.
3. Add rows to `wallet_types` (one must have the ID `cash` and the name `Cash`) and `officer_positions`. Only the position IDs `treasurer`, `treasurer-secretariat` and `auditor` can edit the ledger.
4. Add a row to `keep_alive` with the ID `1`.
5. Create the officer logins, then link each one in `ledger_officer_assignments` and `officer_position_accounts`.
6. Deploy `ledger-receipts` as an Edge Function with JWT verification on, and set the secrets listed under **Google Drive receipts** in the [README](../README.md#google-drive-receipts).
7. On GitHub, update the `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` secrets, then run the deploy workflow.

## Update the copy

Do this after any change to the database or the receipt service.

1. In Supabase, open **SQL Editor**, paste all of `export-schema.sql`, and run it.
2. Download the result as CSV. Its one cell is the database structure; save it as `schema.sql` in this folder.
3. Open **Edge Functions**, then `ledger-receipts`, and download its code into `functions/ledger-receipts/`.
4. Before committing, check that there are no passwords, keys, email addresses or names. This repository is public.

The structure contains no transactions, officers or logins, and none of the rows in `officer_positions` and `wallet_types`.
