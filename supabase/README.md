# Backend copy

What Supabase needs to run the ledger. The app does not read this folder, but Supabase's GitHub integration does: **a push to `main` can change the live database and receipt service.**

| File | What it is |
| --- | --- |
| `config.toml` | What the integration deploys besides migrations |
| `migrations/` | Database changes, applied to the live database when pushed |
| `schema.sql` | Copy of the whole database structure, for rebuilding: tables, functions, triggers, access policies and permissions |
| `functions/ledger-receipts/` | Receipt service, which stores and opens receipts in Google Drive |
| `export-schema.sql` | Read-only query that writes `schema.sql` from the live database |

## Changing the backend

- **Database:** add a new file to `migrations/`, named `YYYYMMDDHHMMSS_what_it_does.sql`, with a later time than the others. Never edit, rename or delete one that has been applied, and do not put `schema.sql` there. Then follow **Update the copy**.
- **Receipt service:** edit it here. A change made in the Supabase dashboard is overwritten by the next deployment.

In Supabase, under **Project Settings**, then **Integrations**, the GitHub connection needs working directory `.`, production branch `main` and **Deploy to production** turned on.

## Rebuild

Only needed if the Supabase project is lost. This restores the structure, not the records, so keep the monthly copies described in [HANDOVER.md](../HANDOVER.md).

1. Create a new Supabase project. Turn off public sign-ups and anonymous sign-ins.
2. Run `schema.sql` in the SQL Editor.
3. Add rows to `wallet_types` (one must have the ID `cash` and the name `Cash`) and `officer_positions`. Only the position IDs `treasurer`, `treasurer-secretariat` and `auditor` can edit the ledger.
4. Add a row to `keep_alive` with the ID `1`.
5. Create the officer logins, then link each one in `ledger_officer_assignments` and `officer_position_accounts`.
6. Deploy `ledger-receipts` as an Edge Function with JWT verification on, and set the secrets listed under **Google Drive receipts** in the [README](../README.md#google-drive-receipts).
7. On GitHub, update the `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` secrets, then run the deploy workflow.

## Protected records

The database keeps the history permanent, even for someone using the Table Editor by mistake: records cannot be deleted, histories cannot be rewritten, and a void is final. These rules are part of `schema.sql`.

Mistakes are corrected in the app, with an edit or a void. If a record is ever damaged and has to be repaired in the database, save a backup, drop the triggers `ledger_permanent`, `ledger_no_truncate` and `ledger_protect_transaction` from the table concerned, repair it, then create them again from `schema.sql`.

## Update the copy

Do this after any change to the database.

1. In Supabase, open **SQL Editor**, paste all of `export-schema.sql`, and run it.
2. Download the result as CSV and open it in a text editor, not a spreadsheet, which would cut it short. Delete the heading line and the quotation marks around the whole text, replace every `""` with `"`, then save it as `schema.sql` in this folder.
3. Before committing, check that there are no passwords, keys, email addresses or names. This repository is public.

The structure contains no transactions, officers or logins, and none of the rows in `officer_positions` and `wallet_types`.
