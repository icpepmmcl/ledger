-- Extra protection for the ledger's records. It adds rules only: no record is changed or deleted.
-- Run it once in the Supabase SQL Editor, after saving a backup, then update schema.sql (see README.md in this folder).
-- It runs as one unit, so if any step fails nothing is applied. Running it again is safe.

begin;

-- 1. History can be added to, but never rewritten. This also stops accidental edits in the Table Editor.
create or replace function public.ledger_block_change()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog', 'pg_temp'
as $function$
begin
  raise exception 'Ledger records are permanent: % on % is not allowed.', lower(tg_op), tg_table_name
    using errcode = '42501';
end
$function$;

revoke all on function public.ledger_block_change() from public, anon, authenticated, service_role;

do $$
declare
  t text;
begin
  -- Histories and processed requests: neither edits nor deletions.
  foreach t in array array['ledger_transaction_edits', 'ledger_note_edits', 'ledger_collection_edits',
    'ledger_receipt_versions', 'ledger_requests'] loop
    execute format('drop trigger if exists ledger_permanent on public.%I', t);
    execute format('create trigger ledger_permanent before update or delete on public.%I
      for each row execute function public.ledger_block_change()', t);
  end loop;

  -- Records the app may update, but never deletes. Deleted collections are only marked as deleted.
  foreach t in array array['ledger_transactions', 'ledger_transaction_notes', 'ledger_transaction_receipts',
    'ledger_wallets', 'ledger_collections', 'ledger_drive_object_ids'] loop
    execute format('drop trigger if exists ledger_permanent on public.%I', t);
    execute format('create trigger ledger_permanent before delete on public.%I
      for each row execute function public.ledger_block_change()', t);
  end loop;

  -- Emptying a whole table skips the row rules above, so it is blocked separately.
  foreach t in array array['ledger_transactions', 'ledger_transaction_edits', 'ledger_transaction_notes',
    'ledger_transaction_receipts', 'ledger_note_edits', 'ledger_receipt_versions', 'ledger_requests', 'ledger_wallets',
    'ledger_collections', 'ledger_collection_edits', 'ledger_collection_members', 'ledger_collection_transactions',
    'ledger_drive_object_ids'] loop
    execute format('drop trigger if exists ledger_no_truncate on public.%I', t);
    execute format('create trigger ledger_no_truncate before truncate on public.%I
      for each statement execute function public.ledger_block_change()', t);
  end loop;
end
$$;

-- 2. The facts of a transaction stay as first recorded, and a void is final.
create or replace function public.ledger_protect_transaction()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog', 'pg_temp'
as $function$
begin
  if old.voided_at is not null then
    raise exception 'A voided transaction cannot be changed.' using errcode = '42501';
  end if;
  if (new.id, new.sequence, new.type, new.initial_amount, new.source_wallet_id, new.destination_wallet_id,
      new.created_by, new.created_by_position, new.created_at)
     is distinct from
     (old.id, old.sequence, old.type, old.initial_amount, old.source_wallet_id, old.destination_wallet_id,
      old.created_by, old.created_by_position, old.created_at) then
    raise exception 'The original details of a transaction cannot be changed.' using errcode = '42501';
  end if;
  return new;
end
$function$;

revoke all on function public.ledger_protect_transaction() from public, anon, authenticated, service_role;

drop trigger if exists ledger_protect_transaction on public.ledger_transactions;
create trigger ledger_protect_transaction before update on public.ledger_transactions
  for each row execute function public.ledger_protect_transaction();

-- 3. Length limits, matching the app's forms. This step fails, and nothing is applied, if a record is already longer.
alter table public.ledger_transactions drop constraint if exists ledger_transactions_text_length_check;
alter table public.ledger_transactions add constraint ledger_transactions_text_length_check
  check (length(description) <= 200 and length(category) <= 100 and length(void_reason) <= 500);

-- Receipt changes put a short prefix before the officer's reason.
alter table public.ledger_transaction_edits drop constraint if exists ledger_transaction_edits_reason_length_check;
alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_reason_length_check
  check (length(reason) <= 550);

alter table public.ledger_note_edits drop constraint if exists ledger_note_edits_reason_length_check;
alter table public.ledger_note_edits add constraint ledger_note_edits_reason_length_check
  check (length(reason) <= 500);

-- 4. Permissions nobody needs. The app only uses the functions, which keep working.
revoke truncate, trigger, references, maintain on table public.facebook_feed, public.keep_alive from anon, authenticated;
do $$
declare
  t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'ledger\_%' loop
    execute format('revoke truncate, trigger, references, maintain on table public.%I from anon, authenticated, service_role', t);
  end loop;
end
$$;

-- 5. Lookups that currently read a whole table.
create index if not exists ledger_collection_edits_collection on public.ledger_collection_edits (collection_id, id);
create index if not exists ledger_collection_transactions_collection on public.ledger_collection_transactions (collection_id, member_id);
create index if not exists ledger_receipt_versions_transaction on public.ledger_receipt_versions (transaction_id);

commit;

-- To undo the record rules (sections 1 and 2) if they ever get in the way of a genuine repair, drop the triggers
-- ledger_permanent, ledger_no_truncate and ledger_protect_transaction from the table concerned, repair it, then run this file again.
