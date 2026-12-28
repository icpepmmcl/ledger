set check_function_bodies = off;

create extension if not exists pgcrypto with schema extensions;

create extension if not exists "uuid-ossp" with schema extensions;

create table public.facebook_feed (
  id boolean not null,
  posts jsonb not null,
  synced_at timestamp with time zone
);

create table public.facebook_sync_state (
  id boolean not null,
  snapshot_id text,
  started_at timestamp with time zone
);

create table public.keep_alive (
  id integer not null,
  pinged_at timestamp with time zone not null
);

create table public.ledger_collection_edits (
  id bigint generated always as identity not null,
  collection_id uuid not null,
  description text not null,
  created_at timestamp with time zone not null,
  created_by uuid not null,
  created_by_position text not null
);

create table public.ledger_collection_members (
  id uuid not null,
  collection_id uuid not null,
  name text not null,
  goal numeric,
  "position" integer not null
);

create table public.ledger_collection_transactions (
  transaction_id uuid not null,
  collection_id uuid not null,
  member_id uuid
);

create table public.ledger_collections (
  id uuid not null,
  title text not null,
  target numeric,
  created_at timestamp with time zone not null,
  archived boolean not null,
  deleted_at timestamp with time zone,
  accepts_sponsors boolean not null
);

create table public.ledger_drive_object_ids (
  object_key text not null,
  drive_id text not null
);

create table public.ledger_note_edits (
  id bigint generated always as identity not null,
  transaction_id uuid not null,
  note_value text,
  amount numeric not null,
  reason text not null,
  created_at timestamp with time zone not null,
  created_by uuid not null,
  created_by_position text not null
);

create table public.ledger_officer_assignments (
  user_id uuid not null,
  position_id text not null
);

create table public.ledger_receipt_versions (
  edit_id bigint not null,
  transaction_id uuid not null,
  file_id text not null,
  file_name text not null,
  mime_type text not null
);

create table public.ledger_requests (
  id uuid not null,
  user_id uuid not null,
  action text not null,
  payload jsonb not null
);

create table public.ledger_transaction_edits (
  id bigint generated always as identity not null,
  transaction_id uuid not null,
  amount numeric not null,
  reason text not null,
  created_by uuid not null,
  created_by_position text not null,
  created_at timestamp with time zone not null,
  is_category_edit boolean not null,
  category_value text,
  is_title_edit boolean not null,
  title_value text,
  is_date_edit boolean not null,
  date_value date
);

create table public.ledger_transaction_flags (
  transaction_id uuid not null,
  note text not null,
  created_by uuid not null,
  created_by_position text not null,
  created_at timestamp with time zone not null
);

create table public.ledger_transaction_notes (
  transaction_id uuid not null,
  note text
);

create table public.ledger_transaction_receipts (
  transaction_id uuid not null,
  file_id text not null,
  file_name text not null,
  mime_type text not null
);

create table public.ledger_transactions (
  id uuid not null,
  sequence bigint generated always as identity not null,
  transaction_date date not null,
  type text not null,
  description text not null,
  category text,
  amount numeric not null,
  initial_amount numeric not null,
  source_wallet_id uuid not null,
  destination_wallet_id uuid,
  created_by uuid not null,
  created_by_position text not null,
  created_at timestamp with time zone not null,
  voided_at timestamp with time zone,
  voided_by uuid,
  voided_by_position text,
  void_reason text
);

create table public.ledger_wallets (
  id uuid not null,
  position_id text not null,
  wallet_type text not null,
  is_active boolean not null
);

create table public.officer_position_accounts (
  position_id text not null,
  user_id uuid
);

create table public.officer_positions (
  id text not null,
  name text not null,
  is_active boolean not null,
  sort_order integer not null
);

create table public.wallet_types (
  id text not null,
  name text not null,
  is_active boolean not null,
  sort_order integer not null
);

CREATE OR REPLACE FUNCTION public.create_officer_position_account_placeholder()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
begin
  insert into public.officer_position_accounts (position_id)
  values (new.id)
  on conflict (position_id) do nothing;

  return new;
end
$function$
;

CREATE OR REPLACE FUNCTION public.keep_alive()
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  ping timestamptz;
begin
  update public.keep_alive set pinged_at = now() where id = 1 returning pinged_at into ping;
  return ping;
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_apply(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor uuid := auth.uid();
  actor_position text;
  existing_request public.ledger_requests%rowtype;
  tx_id uuid;
  reason text;
  v_note text;
  v_previous text;
  v_amount numeric;
  result jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) is distinct from 'object' or not (p_payload ? 'note') then
    return public.ledger_apply_before_notes(p_request_id, p_action, p_payload);
  end if;

  if jsonb_typeof(p_payload->'note') is distinct from 'string' then
    raise exception 'Enter a valid note.';
  end if;
  v_note := btrim(p_payload->>'note');
  if length(v_note) > 500 then raise exception 'Enter a note up to 500 characters.'; end if;

  if p_action is distinct from 'edit_transaction' then
    -- The earlier layer checks access, creates the transaction and records the request.
    result := public.ledger_apply_before_notes(p_request_id, p_action, p_payload);
    if p_action = 'create_transaction' and v_note <> '' then
      insert into public.ledger_transaction_notes (transaction_id, note)
      values ((p_payload->>'transactionId')::uuid, v_note)
      on conflict (transaction_id) do nothing;
      return public.ledger_snapshot();
    end if;
    return result;
  end if;

  if actor is null or public.ledger_position(false) is null then
    raise exception 'An active officer assignment is required.' using errcode = '42501';
  end if;
  actor_position := public.ledger_position(true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'Invalid ledger request.';
  end if;

  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into existing_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if existing_request.user_id <> actor or existing_request.action <> p_action or existing_request.payload <> p_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return public.ledger_snapshot();
  end if;

  if jsonb_typeof(p_payload->'expectedNote') is distinct from 'string'
     or jsonb_typeof(p_payload->'transactionId') is distinct from 'string' then
    raise exception 'Refresh the transaction before changing its note.';
  end if;
  tx_id := (p_payload->>'transactionId')::uuid;
  reason := btrim(coalesce(p_payload->>'reason', ''));
  if reason = '' then raise exception 'Enter a reason for the edit.'; end if;

  select t.amount into v_amount
  from public.ledger_transactions t
  where t.id = tx_id and t.voided_at is null
  for update;
  if not found then raise exception 'The transaction was not found or is voided.'; end if;

  select n.note into v_previous from public.ledger_transaction_notes n where n.transaction_id = tx_id;
  if coalesce(v_previous, '') <> p_payload->>'expectedNote' then
    raise exception 'The transaction changed. Refresh it before editing.';
  end if;
  if coalesce(v_previous, '') = v_note then
    raise exception 'Enter a note different from the current note.';
  end if;

  insert into public.ledger_transaction_notes (transaction_id, note)
  values (tx_id, nullif(v_note, ''))
  on conflict (transaction_id) do update set note = excluded.note;
  insert into public.ledger_note_edits
    (transaction_id, note_value, amount, reason, created_by, created_by_position)
  values (tx_id, nullif(v_note, ''), v_amount, reason, actor, actor_position);

  insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
  return public.ledger_snapshot();
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_apply_before_amount_check(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor uuid := auth.uid();
  actor_position text;
  existing_request public.ledger_requests%rowtype;
  v_position_id text;
  position_name text;
  wallet_id uuid;
  destination_id uuid;
  tx_id uuid;
  tx_date date;
  tx_type text;
  v_wallet_type text;
  v_amount numeric;
  reason text;
  item jsonb;
  old_amount numeric;
  old_category text;
  new_category text;
begin
  if actor is null or public.ledger_position(false) is null then
    raise exception 'An active officer assignment is required.' using errcode = '42501';
  end if;
  actor_position := public.ledger_position(true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null or p_action is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid ledger request.';
  end if;
  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into existing_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if existing_request.user_id <> actor or existing_request.action <> p_action or existing_request.payload <> p_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return public.ledger_snapshot();
  end if;

  if p_action in ('create_account', 'add_wallet', 'create_transaction') then
    tx_date := (p_payload->>'date')::date;
    if tx_date is null or tx_date < date '2026-08-01' or tx_date > (now() at time zone 'Asia/Manila')::date then
      raise exception 'Select a date between August 1, 2026 and today.';
    end if;
  end if;

  if p_action in ('create_account', 'add_wallet') then
    select p.id, p.name into v_position_id, position_name from public.officer_positions p
    where p.name = p_payload->>'position' and p.is_active;
    if v_position_id is null then raise exception 'Select an active officer position.'; end if;
  end if;

  if p_action = 'create_account' then
    if jsonb_typeof(p_payload->'amounts') <> 'array' or jsonb_array_length(p_payload->'amounts') = 0 then
      raise exception 'Select valid wallets including Cash.';
    end if;
    if not exists (select 1 from jsonb_array_elements(p_payload->'amounts') a where a->>'type' = 'Cash')
       or (select count(*) <> count(distinct a->>'type') from jsonb_array_elements(p_payload->'amounts') a) then
      raise exception 'Select distinct wallets including Cash.';
    end if;
    if exists (
      select 1 from public.ledger_wallets w
      where w.position_id = v_position_id and public.ledger_wallet_balance(w.id) <> 0
    ) then raise exception 'An account with a non-zero balance already exists for this position.'; end if;
    if not exists (select 1 from jsonb_array_elements(p_payload->'amounts') a where (a->>'balance')::numeric > 0) then
      raise exception 'Enter an initial amount greater than zero for at least one wallet.';
    end if;
    update public.ledger_wallets w set is_active = false where w.position_id = v_position_id;
    for item in select * from jsonb_array_elements(p_payload->'amounts') loop
      v_wallet_type := item->>'type';
      v_amount := (item->>'balance')::numeric;
      if v_wallet_type is null or not exists (select 1 from public.wallet_types wt where wt.name = v_wallet_type and wt.is_active) then
        raise exception 'Select an active wallet type.';
      end if;
      if v_amount is null or v_amount < 0 or v_amount <> round(v_amount, 2) or v_amount > 90071992547409.91 then
        raise exception 'Enter a valid non-negative amount with at most two decimal places.';
      end if;
      if exists (select 1 from public.ledger_wallets w join public.officer_positions p on p.id = w.position_id
        where lower(p.name || ' ' || w.wallet_type) = lower(position_name || ' ' || v_wallet_type)
          and not (w.position_id = v_position_id and w.wallet_type = v_wallet_type)) then
        raise exception 'A wallet name conflicts with another account wallet.';
      end if;
      insert into public.ledger_wallets as w (position_id, wallet_type, is_active)
      values (v_position_id, v_wallet_type, true)
      on conflict (position_id, wallet_type) do update set is_active = true
      returning w.id into wallet_id;
      if v_amount > 0 then
        insert into public.ledger_transactions (transaction_date, type, description, amount, initial_amount, source_wallet_id, created_by, created_by_position)
        values (tx_date, 'income', 'Initial balance', v_amount, v_amount, wallet_id, actor, actor_position);
      end if;
    end loop;
  elsif p_action = 'add_wallet' then
    v_wallet_type := p_payload->>'type';
    v_amount := (p_payload->>'balance')::numeric;
    if v_wallet_type is null or not exists (select 1 from public.wallet_types wt where wt.name = v_wallet_type and wt.is_active) then
      raise exception 'Select an active wallet type.';
    end if;
    if v_amount is null or v_amount < 0 or v_amount <> round(v_amount, 2) or v_amount > 90071992547409.91 then
      raise exception 'Enter a valid non-negative amount with at most two decimal places.';
    end if;
    if not exists (
      select 1 from public.ledger_wallets w
      where w.position_id = v_position_id and public.ledger_wallet_balance(w.id) > 0
    ) then raise exception 'Select an existing account.'; end if;
    if exists (select 1 from public.ledger_wallets w where w.position_id = v_position_id and w.wallet_type = v_wallet_type and w.is_active) then
      raise exception 'This account already has that wallet.';
    end if;
    if exists (select 1 from public.ledger_wallets w join public.officer_positions p on p.id = w.position_id
      where lower(p.name || ' ' || w.wallet_type) = lower(position_name || ' ' || v_wallet_type)
        and not (w.position_id = v_position_id and w.wallet_type = v_wallet_type)) then
      raise exception 'A wallet name conflicts with another account wallet.';
    end if;
    insert into public.ledger_wallets as w (position_id, wallet_type, is_active)
    values (v_position_id, v_wallet_type, true)
    on conflict (position_id, wallet_type) do update set is_active = true
    returning w.id into wallet_id;
    if v_amount > 0 then
      insert into public.ledger_transactions (transaction_date, type, description, amount, initial_amount, source_wallet_id, created_by, created_by_position)
      values (tx_date, 'income', 'Initial balance', v_amount, v_amount, wallet_id, actor, actor_position);
    end if;
  elsif p_action = 'create_transaction' then
    tx_type := p_payload->>'type';
    wallet_id := (p_payload->>'walletId')::uuid;
    destination_id := nullif(p_payload->>'toWalletId', '')::uuid;
    v_amount := (p_payload->>'amount')::numeric;
    if tx_type is null or tx_type not in ('income', 'expense', 'transfer') then raise exception 'Select a valid transaction type.'; end if;
    if v_amount is null or v_amount <= 0 or v_amount <> round(v_amount, 2) or v_amount > 90071992547409.91 then
      raise exception 'Enter an amount greater than zero with at most two decimal places.';
    end if;
    if length(btrim(coalesce(p_payload->>'description', ''))) = 0 then raise exception 'Enter a title.'; end if;

    if not exists (
      select 1 from public.ledger_wallets w
      where w.id = wallet_id and w.is_active and exists (
        select 1 from public.ledger_wallets other
        where other.position_id = w.position_id and public.ledger_wallet_balance(other.id) > 0
      )
    ) then raise exception 'Select an existing account wallet.'; end if;
    if tx_type = 'transfer' and (destination_id is null or destination_id = wallet_id or not exists
      (select 1 from public.ledger_wallets w where w.id = destination_id and w.is_active and exists (
        select 1 from public.ledger_wallets other
        where other.position_id = w.position_id and public.ledger_wallet_balance(other.id) > 0
      ))) then
      raise exception 'Select two different account wallets for the transfer.';
    end if;
    if tx_type <> 'transfer' then destination_id := null; end if;
    insert into public.ledger_transactions (id, transaction_date, type, description, category, amount, initial_amount,
      source_wallet_id, destination_wallet_id, created_by, created_by_position)
    values (coalesce(nullif(p_payload->>'transactionId', '')::uuid, gen_random_uuid()), tx_date, tx_type, btrim(p_payload->>'description'),
      case when tx_type = 'transfer' then null else nullif(btrim(p_payload->>'category'), '') end, v_amount, v_amount,
      wallet_id, destination_id, actor, actor_position);
  elsif p_action = 'edit_transaction' then
    if p_payload ? 'category' then
      tx_id := (p_payload->>'transactionId')::uuid;
      reason := btrim(coalesce(p_payload->>'reason', ''));
      if reason = '' then raise exception 'Enter a reason for the edit.'; end if;
      if jsonb_typeof(p_payload->'category') not in ('string', 'null')
         or not (p_payload ? 'expectedCategory')
         or jsonb_typeof(p_payload->'expectedCategory') not in ('string', 'null') then
        raise exception 'Provide the new and previous category.';
      end if;
      select t.amount, t.category, t.type into old_amount, old_category, tx_type
      from public.ledger_transactions t
      where t.id = tx_id and t.voided_at is null
      for update;
      if not found then raise exception 'The transaction was not found or is voided.'; end if;
      if tx_type = 'transfer' then raise exception 'Transfers do not have categories.'; end if;
      if old_category is distinct from nullif(btrim(p_payload->>'expectedCategory'), '') then
        raise exception 'The transaction changed. Refresh it before editing.';
      end if;
      new_category := nullif(btrim(p_payload->>'category'), '');
      if old_category is not distinct from new_category then
        raise exception 'Enter a category different from the current category.';
      end if;
      update public.ledger_transactions t set category = new_category where t.id = tx_id;
      insert into public.ledger_transaction_edits
        (transaction_id, amount, reason, created_by, created_by_position, is_category_edit, category_value)
      values (tx_id, old_amount, reason, actor, actor_position, true, new_category);
    else
    tx_id := (p_payload->>'transactionId')::uuid;
    v_amount := (p_payload->>'amount')::numeric;
    reason := btrim(coalesce(p_payload->>'reason', ''));
    if reason = '' then raise exception 'Enter a reason for the edit.'; end if;
    if v_amount is null or v_amount <= 0 or v_amount <> round(v_amount, 2) or v_amount > 90071992547409.91 then
      raise exception 'Enter a total greater than zero with at most two decimal places.';
    end if;
    select t.amount into old_amount from public.ledger_transactions t where t.id = tx_id and t.voided_at is null;
    if not found then raise exception 'The transaction was not found or is voided.'; end if;
    if old_amount = v_amount then raise exception 'Enter a total different from the current amount.'; end if;
    update public.ledger_transactions t set amount = v_amount where t.id = tx_id;
    insert into public.ledger_transaction_edits (transaction_id, amount, reason, created_by, created_by_position)
    values (tx_id, v_amount, reason, actor, actor_position);
    update public.ledger_wallets w set is_active = true
    where not w.is_active and w.id in (
      select t.source_wallet_id from public.ledger_transactions t where t.id = tx_id
      union
      select t.destination_wallet_id from public.ledger_transactions t where t.id = tx_id
    ) and public.ledger_wallet_balance(w.id) > 0;
    end if;
  elsif p_action = 'void_transaction' then
    tx_id := (p_payload->>'transactionId')::uuid;
    reason := btrim(coalesce(p_payload->>'reason', ''));
    if reason = '' then raise exception 'Enter a reason for the void.'; end if;
    if jsonb_typeof(p_payload->'expectedAmount') is distinct from 'number'
       or jsonb_typeof(p_payload->'expectedEditCount') is distinct from 'number' then
      raise exception 'Refresh the transaction before voiding it.';
    end if;
    select t.amount into old_amount
    from public.ledger_transactions t
    where t.id = tx_id and t.voided_at is null
    for update;
    if not found then raise exception 'The transaction was not found or is already voided.'; end if;
    if old_amount <> (p_payload->>'expectedAmount')::numeric
       or (select count(*) from public.ledger_transaction_edits e where e.transaction_id = tx_id)
          <> (p_payload->>'expectedEditCount')::numeric then
      raise exception 'The transaction changed. Refresh it before voiding.';
    end if;
    update public.ledger_transactions
    set voided_at = now(), voided_by = actor, voided_by_position = actor_position, void_reason = reason
    where id = tx_id;
    update public.ledger_wallets w set is_active = true
    where not w.is_active and w.id in (
      select t.source_wallet_id from public.ledger_transactions t where t.id = tx_id
      union
      select t.destination_wallet_id from public.ledger_transactions t where t.id = tx_id
    ) and public.ledger_wallet_balance(w.id) > 0;
  else
    raise exception 'Unknown ledger action.';
  end if;

  if exists (
    select 1 from (
      select sum(case when t.source_wallet_id = w.id and t.type = 'income' then t.amount
                      when t.source_wallet_id = w.id then -t.amount else t.amount end)
        over (partition by w.id order by t.transaction_date, t.sequence) as balance
      from public.ledger_wallets w
      join public.ledger_transactions t on t.source_wallet_id = w.id or t.destination_wallet_id = w.id
      where t.voided_at is null
    ) history where history.balance < 0 or history.balance > 90071992547409.91
  ) then raise exception 'This change would make a wallet balance negative or too large in its transaction history.'; end if;

  insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
  return public.ledger_snapshot();
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_apply_before_date_edit(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor uuid := auth.uid();
  actor_position text;
  existing_request public.ledger_requests%rowtype;
  tx_id uuid;
  reason text;
  new_title text;
  old_title text;
  old_amount numeric;
begin
  -- Everything that is not a title edit goes to the existing logic unchanged.
  if p_action is distinct from 'edit_transaction' or p_payload is null
     or jsonb_typeof(p_payload) is distinct from 'object' or not (p_payload ? 'title') then
    return public.ledger_apply_before_title_edit(p_request_id, p_action, p_payload);
  end if;

  if actor is null or public.ledger_position(false) is null then
    raise exception 'An active officer assignment is required.' using errcode = '42501';
  end if;
  actor_position := public.ledger_position(true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'Invalid ledger request.';
  end if;

  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into existing_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if existing_request.user_id <> actor or existing_request.action <> p_action or existing_request.payload <> p_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return public.ledger_snapshot();
  end if;

  if jsonb_typeof(p_payload->'title') is distinct from 'string'
     or jsonb_typeof(p_payload->'expectedTitle') is distinct from 'string'
     or jsonb_typeof(p_payload->'transactionId') is distinct from 'string' then
    raise exception 'Refresh the transaction before editing its title.';
  end if;
  tx_id := (p_payload->>'transactionId')::uuid;
  reason := btrim(coalesce(p_payload->>'reason', ''));
  new_title := btrim(p_payload->>'title');
  if reason = '' then raise exception 'Enter a reason for the edit.'; end if;
  if new_title = '' or length(new_title) > 200 then
    raise exception 'Enter a title up to 200 characters.';
  end if;

  select t.description, t.amount into old_title, old_amount
  from public.ledger_transactions t
  where t.id = tx_id and t.voided_at is null
  for update;
  if not found then raise exception 'The transaction was not found or is voided.'; end if;
  if old_title <> p_payload->>'expectedTitle' then
    raise exception 'The transaction changed. Refresh it before editing.';
  end if;
  if old_title = new_title then
    raise exception 'Enter a title different from the current title.';
  end if;

  update public.ledger_transactions t set description = new_title where t.id = tx_id;
  insert into public.ledger_transaction_edits
    (transaction_id, amount, reason, created_by, created_by_position, is_title_edit, title_value)
  values (tx_id, old_amount, reason, actor, actor_position, true, new_title);

  insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
  return public.ledger_snapshot();
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_apply_before_notes(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor uuid := auth.uid();
  actor_position text;
  existing_request public.ledger_requests%rowtype;
  tx_id uuid;
  reason text;
  old_date date;
  old_amount numeric;
  new_date date;
begin
  -- Everything that is not a date edit goes to the existing logic unchanged.
  if p_action is distinct from 'edit_transaction' or p_payload is null
     or jsonb_typeof(p_payload) is distinct from 'object' or not (p_payload ? 'date') then
    return public.ledger_apply_before_date_edit(p_request_id, p_action, p_payload);
  end if;

  if actor is null or public.ledger_position(false) is null then
    raise exception 'An active officer assignment is required.' using errcode = '42501';
  end if;
  actor_position := public.ledger_position(true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'Invalid ledger request.';
  end if;

  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into existing_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if existing_request.user_id <> actor or existing_request.action <> p_action or existing_request.payload <> p_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return public.ledger_snapshot();
  end if;

  if jsonb_typeof(p_payload->'date') is distinct from 'string'
     or jsonb_typeof(p_payload->'expectedDate') is distinct from 'string'
     or jsonb_typeof(p_payload->'transactionId') is distinct from 'string' then
    raise exception 'Refresh the transaction before changing its date.';
  end if;
  if p_payload->>'date' !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Select a valid date.';
  end if;
  new_date := (p_payload->>'date')::date;
  tx_id := (p_payload->>'transactionId')::uuid;
  reason := btrim(coalesce(p_payload->>'reason', ''));
  if reason = '' then raise exception 'Enter a reason for the edit.'; end if;
  if new_date < date '2026-08-01' or new_date > (now() at time zone 'Asia/Manila')::date then
    raise exception 'Select a date between August 1, 2026 and today.';
  end if;

  select t.transaction_date, t.amount into old_date, old_amount
  from public.ledger_transactions t
  where t.id = tx_id and t.voided_at is null
  for update;
  if not found then raise exception 'The transaction was not found or is voided.'; end if;
  if old_date::text <> p_payload->>'expectedDate' then
    raise exception 'The transaction changed. Refresh it before editing.';
  end if;
  if old_date = new_date then
    raise exception 'Enter a date different from the current date.';
  end if;

  update public.ledger_transactions t set transaction_date = new_date where t.id = tx_id;
  insert into public.ledger_transaction_edits
    (transaction_id, amount, reason, created_by, created_by_position, is_date_edit, date_value)
  values (tx_id, old_amount, reason, actor, actor_position, true, new_date);

  -- A date change can move a transaction before funds were available, so re-check every wallet's history.
  if exists (
    select 1 from (
      select sum(case when t.source_wallet_id = w.id and t.type = 'income' then t.amount
                      when t.source_wallet_id = w.id then -t.amount else t.amount end)
        over (partition by w.id order by t.transaction_date, t.sequence) as balance
      from public.ledger_wallets w
      join public.ledger_transactions t on t.source_wallet_id = w.id or t.destination_wallet_id = w.id
      where t.voided_at is null
    ) history where history.balance < 0 or history.balance > 90071992547409.91
  ) then raise exception 'This change would make a wallet balance negative or too large in its transaction history.'; end if;

  insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
  return public.ledger_snapshot();
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_apply_before_title_edit(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  current_amount numeric;
  existing_request public.ledger_requests%rowtype;
begin
  if p_action = 'edit_transaction' and p_payload ? 'expectedAmount' and not (p_payload ? 'category') then
    -- Same lock the inner function takes; re-acquiring it in this session is allowed.
    perform pg_advisory_xact_lock(1945063428, 1513125700);
    select * into existing_request from public.ledger_requests r where r.id = p_request_id;
    if not found then
      if jsonb_typeof(p_payload->'expectedAmount') is distinct from 'number' then
        raise exception 'Refresh the transaction before editing it.';
      end if;
      select t.amount into current_amount
      from public.ledger_transactions t
      where t.id = (p_payload->>'transactionId')::uuid and t.voided_at is null
      for update;
      if found and current_amount <> (p_payload->>'expectedAmount')::numeric then
        raise exception 'The transaction changed. Refresh it before editing.' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return public.ledger_apply_before_amount_check(p_request_id, p_action, p_payload);
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_block_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
begin
  raise exception 'Ledger records are permanent: % on % is not allowed.', lower(tg_op), tg_table_name
    using errcode = '42501';
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_collection_apply(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_note text;
  result jsonb;
begin
  if p_action is distinct from 'create_collected_income' or p_payload is null
     or jsonb_typeof(p_payload) is distinct from 'object' or not (p_payload ? 'note') then
    return public.ledger_collection_apply_before_notes(p_request_id, p_action, p_payload);
  end if;

  if jsonb_typeof(p_payload->'note') is distinct from 'string' then
    raise exception 'Enter a valid note.';
  end if;
  v_note := btrim(p_payload->>'note');
  if length(v_note) > 500 then raise exception 'Enter a note up to 500 characters.'; end if;

  result := public.ledger_collection_apply_before_notes(p_request_id, p_action, p_payload);
  if v_note = '' then return result; end if;
  insert into public.ledger_transaction_notes (transaction_id, note)
  values ((p_payload->>'transactionId')::uuid, v_note)
  on conflict (transaction_id) do nothing;
  return public.ledger_snapshot();
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_collection_apply_before_lifecycle(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor uuid := auth.uid();
  actor_position text;
  existing_request public.ledger_requests%rowtype;
  c public.ledger_collections%rowtype;
  t public.ledger_transactions%rowtype;
  collection_id uuid;
  previous_id uuid;
  v_title text;
  v_target numeric;
  reason text;
  generated_request uuid;
begin
  if actor is null or public.ledger_position(false) is null then
    raise exception 'An active officer assignment is required.' using errcode = '42501';
  end if;
  actor_position := public.ledger_position(true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null or p_action is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid ledger request.';
  end if;
  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into existing_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if existing_request.user_id <> actor or existing_request.action <> p_action or existing_request.payload <> p_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return public.ledger_snapshot();
  end if;

  if p_action in ('create_collection', 'edit_collection') then
    v_title := btrim(coalesce(p_payload->>'title', ''));
    if not (p_payload ? 'target') or jsonb_typeof(p_payload->'target') not in ('number', 'null') then
      raise exception 'Provide a valid target or null.';
    end if;
    v_target := (p_payload->>'target')::numeric;
    if length(v_title) not between 1 and 200 or
       (v_target is not null and (v_target <= 0 or v_target <> round(v_target, 2)
        or v_target > 90071992547409.91)) then
      raise exception 'Enter a title and a valid target greater than zero, or leave the target empty.';
    end if;
    if p_action = 'create_collection' then
      insert into public.ledger_collections (title, target) values (v_title, v_target) returning id into collection_id;
      reason := 'Collection created';
    else
      collection_id := (p_payload->>'collectionId')::uuid;
      reason := btrim(coalesce(p_payload->>'reason', ''));
      if length(reason) not between 1 and 500 then raise exception 'Enter a reason for the edit.'; end if;
      if not (p_payload ? 'expectedTarget') or jsonb_typeof(p_payload->'expectedTarget') not in ('number', 'null') then
        raise exception 'Provide the previous target or null.';
      end if;
      select * into c from public.ledger_collections where id = collection_id for update;
      if not found then raise exception 'The collection could not be found.'; end if;
      if c.title is distinct from p_payload->>'expectedTitle' or c.target is distinct from (p_payload->>'expectedTarget')::numeric then
        raise exception 'The collection changed. Refresh it before editing.';
      end if;
      if c.title = v_title and c.target is not distinct from v_target then raise exception 'Change the title or target.'; end if;
      update public.ledger_collections set title = v_title, target = v_target where id = collection_id;
      reason := 'Edited collection: ' || reason;
    end if;
    insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
    values (collection_id, reason, actor, actor_position);
  elsif p_action = 'set_transaction_collection' then
    reason := btrim(coalesce(p_payload->>'reason', ''));
    if length(reason) not between 1 and 500 then raise exception 'Enter a reason for the change.'; end if;
    select * into t from public.ledger_transactions where id = (p_payload->>'transactionId')::uuid for update;
    if not found or t.type <> 'income' or t.voided_at is not null then raise exception 'Select an active income transaction.'; end if;
    select l.collection_id into previous_id from public.ledger_collection_transactions l where l.transaction_id = t.id;
    if coalesce(previous_id::text, '') <> coalesce(p_payload->>'expectedCollectionId', '') then
      raise exception 'The transaction changed. Refresh it before linking.';
    end if;
    collection_id := nullif(p_payload->>'collectionId', '')::uuid;
    if previous_id is not distinct from collection_id then raise exception 'Choose a different collection.'; end if;
    if collection_id is not null and not exists (select 1 from public.ledger_collections x where x.id = collection_id) then
      raise exception 'The collection could not be found.';
    end if;
    if previous_id is not null then
      insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
      values (previous_id, 'Unlinked ' || t.description || ': ' || reason, actor, actor_position);
      delete from public.ledger_collection_transactions where transaction_id = t.id;
    end if;
    if collection_id is not null then
      insert into public.ledger_collection_transactions (transaction_id, collection_id) values (t.id, collection_id);
      insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
      values (collection_id, 'Linked ' || t.description || ': ' || reason, actor, actor_position);
    end if;
  elsif p_action = 'create_collected_income' then
    collection_id := (p_payload->>'collectionId')::uuid;
    if p_payload->>'type' is distinct from 'income' or not exists
      (select 1 from public.ledger_collections x where x.id = collection_id) then
      raise exception 'Select an existing collection for the income.';
    end if;
    generated_request := gen_random_uuid();
    perform public.ledger_apply(generated_request, 'create_transaction', p_payload);
    select * into t from public.ledger_transactions
    where created_by = actor
      and (nullif(p_payload->>'transactionId', '') is null
           or id = nullif(p_payload->>'transactionId', '')::uuid)
    order by sequence desc limit 1;
    if not found or t.type <> 'income' then raise exception 'The new income could not be linked.'; end if;
    insert into public.ledger_collection_transactions (transaction_id, collection_id) values (t.id, collection_id);
    insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
    values (collection_id, 'Linked ' || t.description, actor, actor_position);
  else
    raise exception 'Unknown collection action.';
  end if;
  insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
  return public.ledger_snapshot();
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_collection_apply_before_members(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor uuid := auth.uid();
  actor_position text;
  existing_request public.ledger_requests%rowtype;
  c public.ledger_collections%rowtype;
  v_id uuid;
  v_archived boolean;
  reason text;
begin
  if actor is null or public.ledger_position(false) is null then
    raise exception 'An active officer assignment is required.' using errcode = '42501';
  end if;
  actor_position := public.ledger_position(true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null or p_action is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid ledger request.';
  end if;
  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into existing_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if existing_request.user_id <> actor or existing_request.action <> p_action or existing_request.payload <> p_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return public.ledger_snapshot();
  end if;

  if p_action in ('set_collection_archived', 'delete_collection') then
    reason := btrim(coalesce(p_payload->>'reason', ''));
    if length(reason) not between 1 and 500 then raise exception 'Enter a reason for the change.'; end if;
    if jsonb_typeof(p_payload->'expectedArchived') is distinct from 'boolean' or
       not (p_payload ? 'expectedTarget') or jsonb_typeof(p_payload->'expectedTarget') not in ('number', 'null') then
      raise exception 'The previous collection state is required.';
    end if;
    v_id := (p_payload->>'collectionId')::uuid;
    select * into c from public.ledger_collections where id = v_id and deleted_at is null for update;
    if not found then raise exception 'The collection could not be found.'; end if;
    if c.title is distinct from p_payload->>'expectedTitle' or
       c.target is distinct from (p_payload->>'expectedTarget')::numeric or
       c.archived is distinct from (p_payload->>'expectedArchived')::boolean then
      raise exception 'The collection changed. Refresh it before editing.';
    end if;
    if p_action = 'delete_collection' then
      if exists (select 1 from public.ledger_collection_transactions where collection_id = v_id) then
        raise exception 'Unlink all transactions before deleting the collection.';
      end if;
      update public.ledger_collections set deleted_at = now() where id = v_id;
      reason := 'Deleted collection: ' || reason;
    else
      if jsonb_typeof(p_payload->'archived') is distinct from 'boolean' then
        raise exception 'Choose an archive state.';
      end if;
      v_archived := (p_payload->>'archived')::boolean;
      if c.archived = v_archived then raise exception 'Choose a different archive state.'; end if;
      update public.ledger_collections set archived = v_archived where id = v_id;
      reason := case when v_archived then 'Archived collection: ' else 'Restored collection: ' end || reason;
    end if;
    insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
    values (v_id, reason, actor, actor_position);
    insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
    return public.ledger_snapshot();
  end if;

  if p_action = 'edit_collection' and not exists (
    select 1 from public.ledger_collections where id = (p_payload->>'collectionId')::uuid and deleted_at is null
  ) then
    raise exception 'The collection could not be found.';
  end if;
  if p_action in ('set_transaction_collection', 'create_collected_income') and
     nullif(p_payload->>'collectionId', '') is not null and not exists (
       select 1 from public.ledger_collections
       where id = (p_payload->>'collectionId')::uuid and deleted_at is null and not archived
     ) then
    raise exception 'Select an active collection.';
  end if;
  return public.ledger_collection_apply_before_lifecycle(p_request_id, p_action, p_payload);
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_collection_apply_before_notes(p_request_id uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor uuid := auth.uid();
  actor_position text;
  existing_request public.ledger_requests%rowtype;
  c public.ledger_collections%rowtype;
  t public.ledger_transactions%rowtype;
  v_collection_id uuid;
  v_previous_id uuid;
  v_member_id uuid;
  v_previous_member_id uuid;
  v_title text;
  v_target numeric;
  v_sponsors boolean;
  v_members jsonb;
  v_current jsonb := '[]'::jsonb;
  v_count integer;
  item record;
  reason text;
  v_member_name text;
  v_type text;
begin
  if actor is null or public.ledger_position(false) is null then
    raise exception 'An active officer assignment is required.' using errcode = '42501';
  end if;
  actor_position := public.ledger_position(true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null or p_action is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid ledger request.';
  end if;
  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into existing_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if existing_request.user_id <> actor or existing_request.action <> p_action or existing_request.payload <> p_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return public.ledger_snapshot();
  end if;

  if p_action in ('create_collection', 'edit_collection') then
    v_title := btrim(coalesce(p_payload->>'title', ''));
    if not (p_payload ? 'target') or jsonb_typeof(p_payload->'target') not in ('number', 'null') then
      raise exception 'Provide a valid target or null.';
    end if;

    if p_action = 'edit_collection' then
      v_collection_id := (p_payload->>'collectionId')::uuid;
      reason := btrim(coalesce(p_payload->>'reason', ''));
      if length(reason) not between 1 and 500 then raise exception 'Enter a reason for the edit.'; end if;
      if not (p_payload ? 'expectedTarget') or jsonb_typeof(p_payload->'expectedTarget') not in ('number', 'null') then
        raise exception 'Provide the previous target or null.';
      end if;
      select * into c from public.ledger_collections where id = v_collection_id and deleted_at is null for update;
      if not found then raise exception 'The collection could not be found.'; end if;
      v_current := public.ledger_collection_member_list(v_collection_id);
      if c.title is distinct from p_payload->>'expectedTitle'
         or c.target is distinct from (p_payload->>'expectedTarget')::numeric
         or (p_payload ? 'expectedMembers' and v_current is distinct from p_payload->'expectedMembers')
         or (p_payload ? 'expectedAcceptsSponsors' and to_jsonb(c.accepts_sponsors) is distinct from p_payload->'expectedAcceptsSponsors') then
        raise exception 'The collection changed. Refresh it before editing.';
      end if;
    end if;

    v_members := coalesce(p_payload->'members', v_current);
    if jsonb_typeof(v_members) <> 'array' then raise exception 'Provide a list of people.'; end if;
    v_count := jsonb_array_length(v_members);
    if v_count > 500 then raise exception 'A collection can have at most 500 people.'; end if;
    if exists (
      select 1 from jsonb_array_elements(v_members) m
      where jsonb_typeof(m) <> 'object'
        or jsonb_typeof(m->'name') is distinct from 'string'
        or length(btrim(m->>'name')) not between 1 and 100
        or coalesce(jsonb_typeof(m->'goal'), '') not in ('number', 'null')
    ) then raise exception 'Enter a name for every person.'; end if;
    if exists (
      select 1 from jsonb_array_elements(v_members) m
      where (m->>'goal')::numeric <= 0 or (m->>'goal')::numeric <> round((m->>'goal')::numeric, 2)
    ) then raise exception 'Enter an amount above zero, with at most two decimal places, for every person.'; end if;
    if exists (select 1 from jsonb_array_elements(v_members) m where m->>'goal' is null)
       and exists (select 1 from jsonb_array_elements(v_members) m where m->>'goal' is not null) then
      raise exception 'Give everyone an amount, or leave all amounts empty.';
    end if;
    if (select count(*) <> count(distinct lower(btrim(m->>'name'))) from jsonb_array_elements(v_members) m) then
      raise exception 'A person is listed more than once.';
    end if;
    if (select count(m->>'id') <> count(distinct m->>'id') from jsonb_array_elements(v_members) m) or exists (
      select 1 from jsonb_array_elements(v_members) m
      where m->>'id' is not null and not exists (
        select 1 from public.ledger_collection_members x
        where x.collection_id = v_collection_id and x.id::text = m->>'id')
    ) then raise exception 'The collection changed. Refresh it before editing.'; end if;

    if p_payload ? 'acceptsSponsors' and jsonb_typeof(p_payload->'acceptsSponsors') <> 'boolean' then
      raise exception 'Choose whether sponsors are allowed.';
    end if;
    v_sponsors := v_count > 0 and coalesce((p_payload->>'acceptsSponsors')::boolean, c.accepts_sponsors, false);
    -- The goal is the sum of the amounts; without amounts it is the one typed, or none.
    select sum((m->>'goal')::numeric) into v_target from jsonb_array_elements(v_members) m;
    if v_target is null then
      v_target := (p_payload->>'target')::numeric;
    end if;
    if length(v_title) not between 1 and 200 or
       (v_target is not null and (v_target <= 0 or v_target <> round(v_target, 2) or v_target > 90071992547409.91)) then
      raise exception 'Enter a title and a valid target greater than zero, or leave the target empty.';
    end if;

    if p_action = 'create_collection' then
      insert into public.ledger_collections (title, target, accepts_sponsors)
      values (v_title, v_target, v_sponsors) returning id into v_collection_id;
      reason := 'Collection created';
    else
      if exists (
        select 1 from public.ledger_collection_transactions l
        where l.collection_id = v_collection_id and l.member_id is not null
          and not exists (select 1 from jsonb_array_elements(v_members) m where m->>'id' = l.member_id::text)
      ) then raise exception 'People with linked transactions cannot be removed.'; end if;
      update public.ledger_collections set title = v_title, target = v_target, accepts_sponsors = v_sponsors
      where id = v_collection_id;
      reason := 'Edited collection: ' || reason;
    end if;

    delete from public.ledger_collection_members x
    where x.collection_id = v_collection_id
      and not exists (select 1 from jsonb_array_elements(v_members) m where m->>'id' = x.id::text);
    for item in select value, ordinality from jsonb_array_elements(v_members) with ordinality loop
      if item.value->>'id' is null then
        insert into public.ledger_collection_members (collection_id, name, goal, position)
        values (v_collection_id, btrim(item.value->>'name'), (item.value->>'goal')::numeric, item.ordinality);
      else
        update public.ledger_collection_members
        set name = btrim(item.value->>'name'), goal = (item.value->>'goal')::numeric, position = item.ordinality
        where id = (item.value->>'id')::uuid;
      end if;
    end loop;

    if p_action = 'edit_collection' and c.title = v_title and c.target is not distinct from v_target
       and c.accepts_sponsors = v_sponsors and v_current = public.ledger_collection_member_list(v_collection_id) then
      raise exception 'Change the title, goal, or people.';
    end if;
    insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
    values (v_collection_id, reason, actor, actor_position);

  elsif p_action = 'set_transaction_collection' then
    reason := btrim(coalesce(p_payload->>'reason', ''));
    if length(reason) not between 1 and 500 then raise exception 'Enter a reason for the change.'; end if;
    select * into t from public.ledger_transactions where id = (p_payload->>'transactionId')::uuid for update;
    if not found or t.type not in ('income', 'expense') or t.voided_at is not null then
      raise exception 'Select an active income or expense transaction.';
    end if;
    select l.collection_id, l.member_id into v_previous_id, v_previous_member_id
    from public.ledger_collection_transactions l where l.transaction_id = t.id;
    if coalesce(v_previous_id::text, '') <> coalesce(p_payload->>'expectedCollectionId', '')
       or coalesce(v_previous_member_id::text, '') <> coalesce(p_payload->>'expectedMemberId', '') then
      raise exception 'The transaction changed. Refresh it before linking.';
    end if;
    v_collection_id := nullif(p_payload->>'collectionId', '')::uuid;
    if v_collection_id is not null then
      select * into c from public.ledger_collections
      where id = v_collection_id and deleted_at is null and not archived;
      if not found then raise exception 'Select an active collection.'; end if;
      -- An expense only names a person when money is returned to them.
        v_member_id := nullif(p_payload->>'memberId', '')::uuid;
        v_member_name := btrim(coalesce(p_payload->>'memberName', ''));
        if v_member_name <> '' then
          v_member_id := public.ledger_collection_named_member(v_collection_id, v_member_name);
        end if;
        if v_member_id is null then
          if t.type = 'income' and not c.accepts_sponsors and exists (
            select 1 from public.ledger_collection_members where collection_id = v_collection_id and goal is not null
          ) then
            raise exception 'Select a person for this collection.';
          end if;
        elsif not exists (select 1 from public.ledger_collection_members where collection_id = v_collection_id and id = v_member_id) then
          raise exception 'Select a person in this collection.';
        end if;
    end if;
    if v_previous_id is not distinct from v_collection_id and v_previous_member_id is not distinct from v_member_id then
      raise exception 'Choose a different collection or person.';
    end if;
    delete from public.ledger_collection_transactions where transaction_id = t.id;
    if v_previous_id is not null and v_previous_id is distinct from v_collection_id then
      insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
      values (v_previous_id, 'Unlinked ' || t.description || ': ' || reason, actor, actor_position);
    end if;
    if v_collection_id is not null then
      insert into public.ledger_collection_transactions (transaction_id, collection_id, member_id)
      values (t.id, v_collection_id, v_member_id);
      insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
      values (v_collection_id, 'Linked ' || t.description || ': ' || reason, actor, actor_position);
    end if;

  elsif p_action = 'create_collected_income' then
    v_collection_id := (p_payload->>'collectionId')::uuid;
    select * into c from public.ledger_collections
    where id = v_collection_id and deleted_at is null and not archived;
    if not found then raise exception 'Select an active collection.'; end if;
    v_type := p_payload->>'type';
    v_member_id := nullif(p_payload->>'memberId', '')::uuid;
    v_member_name := btrim(coalesce(p_payload->>'memberName', ''));
    if v_member_name <> '' then
      v_member_id := public.ledger_collection_named_member(v_collection_id, v_member_name);
    end if;
    if v_member_id is null then
      if v_type is distinct from 'expense' and not c.accepts_sponsors and exists (
        select 1 from public.ledger_collection_members where collection_id = v_collection_id and goal is not null
      ) then
        raise exception 'Select a person for this collection.';
      end if;
    elsif not exists (select 1 from public.ledger_collection_members where collection_id = v_collection_id and id = v_member_id) then
      raise exception 'Select a person in this collection.';
    end if;
    if v_type = 'expense' then
      -- The earlier layers only take income, so an expense is created and linked here.
      perform public.ledger_apply(gen_random_uuid(), 'create_transaction', p_payload);
      select * into t from public.ledger_transactions
      where created_by = actor
        and (nullif(p_payload->>'transactionId', '') is null
             or id = nullif(p_payload->>'transactionId', '')::uuid)
      order by sequence desc limit 1;
      if not found or t.type <> 'expense' then raise exception 'The new expense could not be linked.'; end if;
      insert into public.ledger_collection_transactions (transaction_id, collection_id, member_id)
      values (t.id, v_collection_id, v_member_id);
      insert into public.ledger_collection_edits (collection_id, description, created_by, created_by_position)
      values (v_collection_id, 'Linked ' || t.description, actor, actor_position);
      insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
      return public.ledger_snapshot();
    end if;
    -- The earlier layer creates the income, links it, and records the request.
    perform public.ledger_collection_apply_before_members(p_request_id, p_action, p_payload);
    if v_member_id is not null then
      update public.ledger_collection_transactions set member_id = v_member_id
      where transaction_id = coalesce(
        nullif(p_payload->>'transactionId', '')::uuid,
        (select id from public.ledger_transactions where created_by = actor order by sequence desc limit 1));
    end if;
    return public.ledger_snapshot();

  else
    -- Archive, restore, delete, and anything unknown are unchanged.
    return public.ledger_collection_apply_before_members(p_request_id, p_action, p_payload);
  end if;

  insert into public.ledger_requests (id, user_id, action, payload) values (p_request_id, actor, p_action, p_payload);
  return public.ledger_snapshot();
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_collection_member_list(p_collection_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'goal', m.goal) order by m.position, m.id), '[]'::jsonb)
  from public.ledger_collection_members m
  where m.collection_id = p_collection_id
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_collection_named_member(p_collection_id uuid, p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_id uuid;
begin
  select id into v_id from public.ledger_collection_members
  where collection_id = p_collection_id and lower(btrim(name)) = lower(btrim(p_name));
  if found then return v_id; end if;
  if exists (select 1 from public.ledger_collection_members where collection_id = p_collection_id and goal is not null) then
    raise exception 'Select a person in this collection.';
  end if;
  if length(btrim(p_name)) not between 1 and 100 then raise exception 'Enter a name up to 100 characters.'; end if;
  if (select count(*) from public.ledger_collection_members where collection_id = p_collection_id) >= 500 then
    raise exception 'A collection can have at most 500 people.';
  end if;
  insert into public.ledger_collection_members (collection_id, name, goal, position)
  values (p_collection_id, btrim(p_name), null,
    (select coalesce(max(position), 0) + 1 from public.ledger_collection_members where collection_id = p_collection_id))
  returning id into v_id;
  return v_id;
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_commit_receipt(p_request_id uuid, p_actor uuid, p_transaction_id uuid, p_file_id text, p_file_name text, p_mime_type text, p_signature text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  actor_position text;
  old_request public.ledger_requests%rowtype;
  current_amount numeric;
  edit_id bigint;
  had_receipt boolean;
  request_payload jsonb;
  reason text := btrim(coalesce(p_reason, ''));
begin
  actor_position := public.ledger_position_for_user(p_actor, true);
  if actor_position is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if p_request_id is null or p_transaction_id is null or p_file_id !~ '^[A-Za-z0-9_-]+$'
    or p_file_name is null or length(p_file_name) = 0 or length(p_file_name) > 255
    or p_mime_type not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
    or p_signature is null or length(p_signature) = 0 or length(reason) > 500 then
    raise exception 'Invalid receipt request.';
  end if;
  request_payload := jsonb_build_object('transactionId', p_transaction_id, 'fileId', p_file_id,
    'fileName', p_file_name, 'mimeType', p_mime_type, 'signature', p_signature, 'reason', reason);
  perform pg_advisory_xact_lock(1945063428, 1513125700);
  select * into old_request from public.ledger_requests r where r.id = p_request_id;
  if found then
    if old_request.user_id <> p_actor or old_request.action <> 'set_receipt' or old_request.payload <> request_payload then
      raise exception 'The request identifier is already in use.';
    end if;
    return;
  end if;
  select t.amount into current_amount from public.ledger_transactions t
  where t.id = p_transaction_id and t.voided_at is null for update;
  if not found then raise exception 'The transaction was not found or is voided.'; end if;
  select exists(select 1 from public.ledger_transaction_receipts r where r.transaction_id = p_transaction_id)
    into had_receipt;
  if had_receipt and reason = '' then raise exception 'Enter a reason for changing the receipt.'; end if;
  insert into public.ledger_transaction_edits (transaction_id, amount, reason, created_by, created_by_position)
  values (p_transaction_id, current_amount, case when had_receipt then 'Receipt changed: ' || reason else 'Receipt added' end,
    p_actor, actor_position)
  returning id into edit_id;
  insert into public.ledger_receipt_versions (edit_id, transaction_id, file_id, file_name, mime_type)
  values (edit_id, p_transaction_id, p_file_id, p_file_name, p_mime_type);
  insert into public.ledger_transaction_receipts (transaction_id, file_id, file_name, mime_type)
  values (p_transaction_id, p_file_id, p_file_name, p_mime_type)
  on conflict (transaction_id) do update set
    file_id = excluded.file_id, file_name = excluded.file_name, mime_type = excluded.mime_type;
  insert into public.ledger_requests (id, user_id, action, payload)
  values (p_request_id, p_actor, 'set_receipt', request_payload);
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_flags()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
begin
  if public.ledger_position(false) is null then
    raise exception 'You do not have access to the ledger.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('transactionId', transaction_id, 'note', note))
    from public.ledger_transaction_flags), '[]'::jsonb);
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_notify_realtime_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
begin
perform realtime.send('{}'::jsonb, 'changed', 'ledger-updates', true);
return null;
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_position(p_write boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select public.ledger_position_for_user(auth.uid(), p_write)
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_position_for_user(p_user uuid, p_write boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select p.name
  from public.ledger_officer_assignments a
  join public.officer_positions p on p.id = a.position_id
  where a.user_id = p_user
    and p.is_active
    and (
      not p_write
      or p.id in ('treasurer', 'treasurer-secretariat', 'auditor')
    )
  order by p.sort_order, p.name
  limit 1
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_protect_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_receipt_context(p_transaction_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  transaction_date date;
  has_receipt boolean;
  replay boolean;
begin
  if auth.uid() is null or public.ledger_position(true) is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  select t.transaction_date into transaction_date
  from public.ledger_transactions t
  where t.id = p_transaction_id and t.voided_at is null;
  if not found then
    raise exception 'The transaction was not found or is voided.';
  end if;
  select exists(select 1 from public.ledger_transaction_receipts r where r.transaction_id = p_transaction_id)
    into has_receipt;
  select exists(
    select 1 from public.ledger_requests r
    where r.id = p_request_id and r.user_id = auth.uid() and r.action = 'set_receipt'
      and r.payload->>'transactionId' = p_transaction_id::text
  ) into replay;
  return jsonb_build_object('date', transaction_date, 'hasReceipt', has_receipt, 'replay', replay);
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_receipt_file(p_transaction_id uuid, p_edit_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in to view receipts.' using errcode = '42501';
  end if;
  if p_edit_id is null then
    select jsonb_build_object('fileId', r.file_id, 'fileName', r.file_name, 'mimeType', r.mime_type)
      into result
    from public.ledger_transaction_receipts r
    where r.transaction_id = p_transaction_id;
  else
    if p_edit_id !~ '^[1-9][0-9]{0,18}$' then raise exception 'Invalid receipt version.'; end if;
    select jsonb_build_object('fileId', r.file_id, 'fileName', r.file_name, 'mimeType', r.mime_type)
      into result
    from public.ledger_receipt_versions r
    where r.transaction_id = p_transaction_id and r.edit_id::text = p_edit_id;
  end if;
  if result is null then
    raise exception 'The receipt was not found.';
  end if;
  return result;
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_reserve_drive_id(p_key text, p_drive_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  result text;
begin
  if p_key is null or length(p_key) > 500 or p_drive_id is null or p_drive_id !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'Invalid Drive object reservation.';
  end if;
  insert into public.ledger_drive_object_ids (object_key, drive_id)
  values (p_key, p_drive_id)
  on conflict (object_key) do nothing;
  select drive_id into strict result from public.ledger_drive_object_ids where object_key = p_key;
  return result;
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_set_flag(p_transaction_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  officer text := public.ledger_position(true);
  wanted text := btrim(p_note);
begin
  if officer is null then
    raise exception 'Your officer position cannot change the ledger.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.ledger_transactions where id = p_transaction_id) then
    raise exception 'The transaction was not found.';
  end if;
  if wanted is null then
    delete from public.ledger_transaction_flags where transaction_id = p_transaction_id;
  elsif length(wanted) not between 1 and 200 then
    raise exception 'Explain the flag in 200 characters or fewer.';
  else
    insert into public.ledger_transaction_flags (transaction_id, note, created_by, created_by_position)
    values (p_transaction_id, wanted, auth.uid(), officer)
    on conflict (transaction_id) do update set note = excluded.note, created_by = excluded.created_by,
      created_by_position = excluded.created_by_position, created_at = now();
  end if;
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  result jsonb;
begin
  -- The earlier layer checks that the caller may read the ledger.
  result := public.ledger_snapshot_before_notes();
  return result || jsonb_build_object(
    'notesEnabled', true,
    'collectionOpenAmountsEnabled', true,
    'collectionExpensesEnabled', true,
    'collectionReturnsEnabled', true,
    'transactions', coalesce((
      select jsonb_agg(
        tx.value
        || case when n.note is null then '{}'::jsonb else jsonb_build_object('note', n.note) end
        || case when not exists (select 1 from public.ledger_note_edits e where e.transaction_id = (tx.value->>'id')::uuid)
             then '{}'::jsonb
             else jsonb_build_object('editHistory', (
               select jsonb_agg(h.entry order by h.at, h.pos)
               from (
                 select old.value as entry, (old.value->>'createdAt')::timestamptz as at, old.ordinality as pos
                 from jsonb_array_elements(tx.value->'editHistory') with ordinality as old(value, ordinality)
                 union all
                 select jsonb_build_object(
                     'kind', 'note', 'noteValue', e.note_value, 'description', e.reason, 'amount', e.amount,
                     'createdAt', e.created_at, 'createdBy', e.created_by, 'createdByPosition', e.created_by_position),
                   e.created_at, 1000000 + e.id
                 from public.ledger_note_edits e
                 where e.transaction_id = (tx.value->>'id')::uuid
               ) h
             ))
           end
        order by tx.ordinality)
      from jsonb_array_elements(result->'transactions') with ordinality as tx(value, ordinality)
      left join public.ledger_transaction_notes n on n.transaction_id = (tx.value->>'id')::uuid
    ), '[]'::jsonb)
  );
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_snapshot_before_collection_lifecycle()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  result jsonb;
begin
  result := public.ledger_snapshot_before_collections();
  return result || jsonb_build_object(
    'officerPosition', public.ledger_position(false),
    'collectionsEnabled', true,
    'collectionGoalsOptional', true,
    'collections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'target', c.target,
        'editHistory', coalesce((
          select jsonb_agg(jsonb_build_object(
            'description', e.description, 'createdAt', e.created_at,
            'createdByPosition', e.created_by_position
          ) order by e.id)
          from public.ledger_collection_edits e where e.collection_id = c.id
        ), '[]'::jsonb)
      ) order by c.created_at, c.id)
      from public.ledger_collections c
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(case when link.collection_id is null then tx.value
        else tx.value || jsonb_build_object('collectionId', link.collection_id) end order by tx.ordinality)
      from jsonb_array_elements(result->'transactions') with ordinality as tx(value, ordinality)
      left join public.ledger_collection_transactions link on link.transaction_id = (tx.value->>'id')::uuid
    ), '[]'::jsonb)
  );
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_snapshot_before_collections()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in to view the detailed ledger.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'canWrite', public.ledger_position(true) is not null,
    'voidEnabled', true,
    'receiptsEnabled', true,
    'titleEditsEnabled', true,
    'dateEditsEnabled', true,
    'wallets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', w.id, 'name', p.name || ' ' || w.wallet_type, 'position', p.name,
        'type', w.wallet_type, 'inactive', not w.is_active,
        'balance', public.ledger_wallet_balance(w.id)
      ) order by p.sort_order, p.name, w.wallet_type)
      from public.ledger_wallets w join public.officer_positions p on p.id = w.position_id
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', t.id, 'date', t.transaction_date, 'type', t.type,
        'description', t.description, 'category', t.category,
        'amount', t.amount, 'initialAmount', t.initial_amount,
        'walletId', case when t.type <> 'transfer' then t.source_wallet_id end,
        'wallet', case when t.type <> 'transfer' then sp.name || ' ' || sw.wallet_type end,
        'fromWalletId', case when t.type = 'transfer' then t.source_wallet_id end,
        'fromWallet', case when t.type = 'transfer' then sp.name || ' ' || sw.wallet_type end,
        'toWalletId', t.destination_wallet_id,
        'toWallet', case when t.type = 'transfer' then dp.name || ' ' || dw.wallet_type end,
        'createdBy', t.created_by, 'createdByPosition', t.created_by_position, 'createdAt', t.created_at,
        'hasReceipt', exists(select 1 from public.ledger_transaction_receipts r where r.transaction_id = t.id),
        'void', case when t.voided_at is not null then jsonb_build_object(
          'reason', t.void_reason, 'createdBy', t.voided_by,
          'createdByPosition', t.voided_by_position, 'createdAt', t.voided_at
        ) end,
        'editHistory', coalesce((
          select jsonb_agg(jsonb_build_object(
            'description', e.reason, 'amount', e.amount, 'createdAt', e.created_at,
            'createdBy', e.created_by, 'createdByPosition', e.created_by_position,
            'category', case when e.is_category_edit then e.category_value else null end,
            'titleValue', case when e.is_title_edit then e.title_value else null end,
            'dateValue', case when e.is_date_edit then e.date_value::text else null end,
            'kind', case when e.is_date_edit then 'date'
              when e.is_title_edit then 'title'
              when e.is_category_edit then 'category'
              when exists(select 1 from public.ledger_receipt_versions rv where rv.edit_id = e.id)
              then 'receipt' else 'amount' end,
            'receiptVersionId', (select rv.edit_id::text from public.ledger_receipt_versions rv where rv.edit_id = e.id)
          ) order by e.id)
          from public.ledger_transaction_edits e where e.transaction_id = t.id
        ), '[]'::jsonb)
      )) order by t.sequence)
      from public.ledger_transactions t
      join public.ledger_wallets sw on sw.id = t.source_wallet_id
      join public.officer_positions sp on sp.id = sw.position_id
      left join public.ledger_wallets dw on dw.id = t.destination_wallet_id
      left join public.officer_positions dp on dp.id = dw.position_id
    ), '[]'::jsonb)
  ) into result;
  return result;
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_snapshot_before_members()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  result jsonb;
begin
  result := public.ledger_snapshot_before_collection_lifecycle();

  return result || jsonb_build_object(
    'officerPosition', case
      when exists (
        select 1
        from public.officer_position_accounts a
        where a.user_id = auth.uid()
      ) then (
        select p.name
        from public.officer_position_accounts a
        join public.officer_positions p on p.id = a.position_id
        where a.user_id = auth.uid()
          and p.is_active
      )
      else result->>'officerPosition'
    end,
    'collectionLifecycleEnabled', true,
    'transactionReceiptCreationEnabled', true,
    'categoryEditsEnabled', true,
    'collections', coalesce((
      select jsonb_agg(
        item.value || jsonb_build_object('archived', c.archived)
        order by item.ordinality
      )
      from jsonb_array_elements(result->'collections')
        with ordinality as item(value, ordinality)
      join public.ledger_collections c
        on c.id = (item.value->>'id')::uuid
      where c.deleted_at is null
    ), '[]'::jsonb)
  );
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_snapshot_before_notes()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  result jsonb;
begin
  result := public.ledger_snapshot_before_members();
  return result || jsonb_build_object(
    'collectionMembersEnabled', true,
    'collections', coalesce((
      select jsonb_agg(item.value || jsonb_build_object(
          'members', public.ledger_collection_member_list(c.id),
          'acceptsSponsors', c.accepts_sponsors
        ) order by item.ordinality)
      from jsonb_array_elements(result->'collections') with ordinality as item(value, ordinality)
      join public.ledger_collections c on c.id = (item.value->>'id')::uuid
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(case when link.member_id is null then tx.value
        else tx.value || jsonb_build_object('collectionMemberId', link.member_id) end order by tx.ordinality)
      from jsonb_array_elements(result->'transactions') with ordinality as tx(value, ordinality)
      left join public.ledger_collection_transactions link on link.transaction_id = (tx.value->>'id')::uuid
    ), '[]'::jsonb)
  );
end
$function$
;

CREATE OR REPLACE FUNCTION public.ledger_wallet_balance(p_wallet_id uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select coalesce(sum(case when t.source_wallet_id = p_wallet_id and t.type = 'income' then t.amount
                           when t.source_wallet_id = p_wallet_id then -t.amount
                           else t.amount end), 0)
  from public.ledger_transactions t
  where (t.source_wallet_id = p_wallet_id or t.destination_wallet_id = p_wallet_id)
    and t.voided_at is null
$function$
;

CREATE OR REPLACE FUNCTION public.protect_catalog_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE' then
    if tg_table_name = 'wallet_types' and old.id = 'cash' then
      raise exception 'The Cash wallet type cannot be deleted';
    end if;
    return old;
  end if;
  if new.id <> old.id then
    raise exception 'Catalog IDs cannot be changed';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.public_ledger()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select jsonb_build_object(
    -- One total per wallet type. Sent as a single entry, so the current page can read it too.
    'accounts', jsonb_build_array(jsonb_build_object('wallets', coalesce((
      select jsonb_agg(jsonb_build_object('type', total.wallet_type, 'balance', total.balance) order by total.wallet_type)
      from (
        select w.wallet_type, sum(w.balance) as balance
        from (
          select position_id, wallet_type, is_active, public.ledger_wallet_balance(id) as balance
          from public.ledger_wallets
        ) w
        where (w.is_active or w.balance <> 0)
          and w.position_id in (
            select position_id from public.ledger_wallets where public.ledger_wallet_balance(id) <> 0
          )
        group by w.wallet_type
      ) total
    ), '[]'::jsonb))),
    'collections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', c.title,
        'target', c.target,
        'total', coalesce((
          select sum(t.amount)
          from public.ledger_collection_transactions link
          join public.ledger_transactions t on t.id = link.transaction_id
          where link.collection_id = c.id and t.voided_at is null and t.type = 'income'
        ), 0),
        'spent', coalesce((
          select sum(t.amount)
          from public.ledger_collection_transactions link
          join public.ledger_transactions t on t.id = link.transaction_id
          where link.collection_id = c.id and t.voided_at is null and t.type = 'expense'
        ), 0),
        'returned', coalesce((
          select sum(t.amount)
          from public.ledger_collection_transactions link
          join public.ledger_transactions t on t.id = link.transaction_id
          where link.collection_id = c.id and t.voided_at is null and t.type = 'expense' and link.member_id is not null
        ), 0)
      ) order by c.created_at, c.id)
      from public.ledger_collections c
      where c.deleted_at is null and not c.archived
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'date', t.transaction_date,
        'type', t.type,
        'amount', t.amount,
        'title', t.description,
        'category', case when lower(t.category) = 'initial balance' then null else t.category end,
        'collection', c.title,
        'voided', t.voided_at is not null
      ) order by t.sequence)
      from public.ledger_transactions t
      left join public.ledger_collection_transactions link on link.transaction_id = t.id
      left join public.ledger_collections c on c.id = link.collection_id and c.deleted_at is null
    ), '[]'::jsonb)
  )
$function$
;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;

alter table public.facebook_feed alter column id set default true;

alter table public.facebook_feed alter column posts set default '[]'::jsonb;

alter table public.facebook_sync_state alter column id set default true;

alter table public.keep_alive alter column id set default 1;

alter table public.keep_alive alter column pinged_at set default now();

alter table public.ledger_collection_edits alter column created_at set default now();

alter table public.ledger_collection_members alter column id set default gen_random_uuid();

alter table public.ledger_collections alter column accepts_sponsors set default false;

alter table public.ledger_collections alter column archived set default false;

alter table public.ledger_collections alter column created_at set default now();

alter table public.ledger_collections alter column id set default gen_random_uuid();

alter table public.ledger_note_edits alter column created_at set default now();

alter table public.ledger_transaction_edits alter column created_at set default now();

alter table public.ledger_transaction_edits alter column is_category_edit set default false;

alter table public.ledger_transaction_edits alter column is_date_edit set default false;

alter table public.ledger_transaction_edits alter column is_title_edit set default false;

alter table public.ledger_transaction_flags alter column created_at set default now();

alter table public.ledger_transactions alter column created_at set default now();

alter table public.ledger_transactions alter column id set default gen_random_uuid();

alter table public.ledger_wallets alter column id set default gen_random_uuid();

alter table public.ledger_wallets alter column is_active set default true;

alter table public.officer_positions alter column id set default (gen_random_uuid())::text;

alter table public.officer_positions alter column is_active set default true;

alter table public.officer_positions alter column sort_order set default 100;

alter table public.wallet_types alter column id set default (gen_random_uuid())::text;

alter table public.wallet_types alter column is_active set default true;

alter table public.wallet_types alter column sort_order set default 100;

alter table public.facebook_feed add constraint facebook_feed_id_check CHECK (id);

alter table public.facebook_feed add constraint facebook_feed_pkey PRIMARY KEY (id);

alter table public.facebook_feed add constraint facebook_feed_posts_check CHECK ((jsonb_typeof(posts) = 'array'::text));

alter table public.facebook_sync_state add constraint facebook_sync_state_id_check CHECK (id);

alter table public.facebook_sync_state add constraint facebook_sync_state_pkey PRIMARY KEY (id);

alter table public.keep_alive add constraint keep_alive_id_check CHECK ((id = 1));

alter table public.keep_alive add constraint keep_alive_pkey PRIMARY KEY (id);

alter table public.ledger_collection_edits add constraint ledger_collection_edits_pkey PRIMARY KEY (id);

alter table public.ledger_collection_members add constraint ledger_collection_members_collection_id_id_key UNIQUE (collection_id, id);

alter table public.ledger_collection_members add constraint ledger_collection_members_goal_check CHECK (((goal > (0)::numeric) AND (goal = round(goal, 2)) AND (goal <= 90071992547409.91)));

alter table public.ledger_collection_members add constraint ledger_collection_members_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 100)));

alter table public.ledger_collection_members add constraint ledger_collection_members_pkey PRIMARY KEY (id);

alter table public.ledger_collection_transactions add constraint ledger_collection_transactions_pkey PRIMARY KEY (transaction_id);

alter table public.ledger_collections add constraint ledger_collections_pkey PRIMARY KEY (id);

alter table public.ledger_collections add constraint ledger_collections_target_check CHECK (((target > (0)::numeric) AND (target = round(target, 2)) AND (target <= 90071992547409.91)));

alter table public.ledger_collections add constraint ledger_collections_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 200)));

alter table public.ledger_drive_object_ids add constraint ledger_drive_object_ids_drive_id_key UNIQUE (drive_id);

alter table public.ledger_drive_object_ids add constraint ledger_drive_object_ids_pkey PRIMARY KEY (object_key);

alter table public.ledger_note_edits add constraint ledger_note_edits_pkey PRIMARY KEY (id);

alter table public.ledger_note_edits add constraint ledger_note_edits_reason_length_check CHECK ((length(reason) <= 500));

alter table public.ledger_officer_assignments add constraint ledger_officer_assignments_pkey PRIMARY KEY (user_id, position_id);

alter table public.ledger_receipt_versions add constraint ledger_receipt_versions_pkey PRIMARY KEY (edit_id);

alter table public.ledger_requests add constraint ledger_requests_pkey PRIMARY KEY (id);

alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_amount_check CHECK (((amount >= (0)::numeric) AND (amount = round(amount, 2)) AND (amount <= 90071992547409.91)));

alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_pkey PRIMARY KEY (id);

alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_positive_amount_check CHECK ((amount > (0)::numeric));

alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_reason_check CHECK ((length(btrim(reason)) > 0));

alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_reason_length_check CHECK ((length(reason) <= 550));

alter table public.ledger_transaction_flags add constraint ledger_transaction_flags_note_check CHECK (((length(note) >= 1) AND (length(note) <= 200)));

alter table public.ledger_transaction_flags add constraint ledger_transaction_flags_pkey PRIMARY KEY (transaction_id);

alter table public.ledger_transaction_notes add constraint ledger_transaction_notes_note_check CHECK (((note IS NULL) OR ((length(note) >= 1) AND (length(note) <= 500))));

alter table public.ledger_transaction_notes add constraint ledger_transaction_notes_pkey PRIMARY KEY (transaction_id);

alter table public.ledger_transaction_receipts add constraint ledger_transaction_receipts_pkey PRIMARY KEY (transaction_id);

alter table public.ledger_transactions add constraint ledger_transactions_amount_check CHECK (((amount >= (0)::numeric) AND (amount = round(amount, 2)) AND (amount <= 90071992547409.91)));

alter table public.ledger_transactions add constraint ledger_transactions_check CHECK ((((type = 'transfer'::text) AND (destination_wallet_id IS NOT NULL) AND (destination_wallet_id <> source_wallet_id) AND (category IS NULL)) OR ((type <> 'transfer'::text) AND (destination_wallet_id IS NULL))));

alter table public.ledger_transactions add constraint ledger_transactions_description_check CHECK ((length(btrim(description)) > 0));

alter table public.ledger_transactions add constraint ledger_transactions_initial_amount_check CHECK (((initial_amount > (0)::numeric) AND (initial_amount = round(initial_amount, 2)) AND (initial_amount <= 90071992547409.91)));

alter table public.ledger_transactions add constraint ledger_transactions_pkey PRIMARY KEY (id);

alter table public.ledger_transactions add constraint ledger_transactions_positive_amount_check CHECK ((amount > (0)::numeric));

alter table public.ledger_transactions add constraint ledger_transactions_sequence_key UNIQUE (sequence);

alter table public.ledger_transactions add constraint ledger_transactions_text_length_check CHECK (((length(description) <= 200) AND (length(category) <= 100) AND (length(void_reason) <= 500)));

alter table public.ledger_transactions add constraint ledger_transactions_type_check CHECK ((type = ANY (ARRAY['income'::text, 'expense'::text, 'transfer'::text])));

alter table public.ledger_transactions add constraint ledger_transactions_void_metadata_check CHECK ((((voided_at IS NULL) AND (voided_by IS NULL) AND (voided_by_position IS NULL) AND (void_reason IS NULL)) OR ((voided_at IS NOT NULL) AND (voided_by IS NOT NULL) AND (voided_by_position IS NOT NULL) AND (length(btrim(voided_by_position)) > 0) AND (void_reason IS NOT NULL) AND (length(btrim(void_reason)) > 0))));

alter table public.ledger_wallets add constraint ledger_wallets_pkey PRIMARY KEY (id);

alter table public.ledger_wallets add constraint ledger_wallets_position_id_wallet_type_key UNIQUE (position_id, wallet_type);

alter table public.officer_position_accounts add constraint officer_position_accounts_pkey PRIMARY KEY (position_id);

alter table public.officer_position_accounts add constraint officer_position_accounts_user_id_key UNIQUE (user_id);

alter table public.officer_positions add constraint officer_positions_name_check CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 100)) AND (POSITION(('|'::text) IN (name)) = 0)));

alter table public.officer_positions add constraint officer_positions_pkey PRIMARY KEY (id);

alter table public.wallet_types add constraint wallet_types_cash_required CHECK ((((id = 'cash'::text) AND (name = 'Cash'::text) AND is_active) OR ((id <> 'cash'::text) AND (lower(name) <> 'cash'::text))));

alter table public.wallet_types add constraint wallet_types_name_check CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 100)) AND (POSITION(('|'::text) IN (name)) = 0)));

alter table public.wallet_types add constraint wallet_types_pkey PRIMARY KEY (id);

alter table public.ledger_collection_edits add constraint ledger_collection_edits_collection_id_fkey FOREIGN KEY (collection_id) REFERENCES ledger_collections(id);

alter table public.ledger_collection_members add constraint ledger_collection_members_collection_id_fkey FOREIGN KEY (collection_id) REFERENCES ledger_collections(id);

alter table public.ledger_collection_transactions add constraint ledger_collection_transactions_collection_id_fkey FOREIGN KEY (collection_id) REFERENCES ledger_collections(id);

alter table public.ledger_collection_transactions add constraint ledger_collection_transactions_member_fkey FOREIGN KEY (collection_id, member_id) REFERENCES ledger_collection_members(collection_id, id);

alter table public.ledger_collection_transactions add constraint ledger_collection_transactions_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id);

alter table public.ledger_note_edits add constraint ledger_note_edits_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id) ON DELETE CASCADE;

alter table public.ledger_officer_assignments add constraint ledger_officer_assignments_position_id_fkey FOREIGN KEY (position_id) REFERENCES officer_positions(id);

alter table public.ledger_officer_assignments add constraint ledger_officer_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public.ledger_receipt_versions add constraint ledger_receipt_versions_edit_id_fkey FOREIGN KEY (edit_id) REFERENCES ledger_transaction_edits(id);

alter table public.ledger_receipt_versions add constraint ledger_receipt_versions_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id);

alter table public.ledger_requests add constraint ledger_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);

alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

alter table public.ledger_transaction_edits add constraint ledger_transaction_edits_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id);

alter table public.ledger_transaction_flags add constraint ledger_transaction_flags_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id);

alter table public.ledger_transaction_notes add constraint ledger_transaction_notes_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id) ON DELETE CASCADE;

alter table public.ledger_transaction_receipts add constraint ledger_transaction_receipts_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id);

alter table public.ledger_transactions add constraint ledger_transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

alter table public.ledger_transactions add constraint ledger_transactions_destination_wallet_id_fkey FOREIGN KEY (destination_wallet_id) REFERENCES ledger_wallets(id);

alter table public.ledger_transactions add constraint ledger_transactions_source_wallet_id_fkey FOREIGN KEY (source_wallet_id) REFERENCES ledger_wallets(id);

alter table public.ledger_transactions add constraint ledger_transactions_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES auth.users(id);

alter table public.ledger_wallets add constraint ledger_wallets_position_id_fkey FOREIGN KEY (position_id) REFERENCES officer_positions(id);

alter table public.officer_position_accounts add constraint officer_position_accounts_position_id_fkey FOREIGN KEY (position_id) REFERENCES officer_positions(id);

alter table public.officer_position_accounts add constraint officer_position_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX ledger_collection_edits_collection ON public.ledger_collection_edits USING btree (collection_id, id);

CREATE INDEX ledger_collection_transactions_collection ON public.ledger_collection_transactions USING btree (collection_id, member_id);

CREATE INDEX ledger_note_edits_transaction_id_idx ON public.ledger_note_edits USING btree (transaction_id);

CREATE INDEX ledger_receipt_versions_transaction ON public.ledger_receipt_versions USING btree (transaction_id);

CREATE INDEX ledger_transaction_edits_transaction ON public.ledger_transaction_edits USING btree (transaction_id, id);

CREATE INDEX ledger_transactions_destination_order ON public.ledger_transactions USING btree (destination_wallet_id, transaction_date, sequence) WHERE (destination_wallet_id IS NOT NULL);

CREATE INDEX ledger_transactions_source_order ON public.ledger_transactions USING btree (source_wallet_id, transaction_date, sequence);

CREATE UNIQUE INDEX officer_positions_name_key ON public.officer_positions USING btree (lower(name));

CREATE UNIQUE INDEX wallet_types_name_key ON public.wallet_types USING btree (lower(name));

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_collection_edits FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE OR UPDATE ON public.ledger_collection_edits FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_collection_members FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_collection_transactions FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_collections FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE ON public.ledger_collections FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_drive_object_ids FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE ON public.ledger_drive_object_ids FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_note_edits FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE OR UPDATE ON public.ledger_note_edits FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_receipt_versions FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE OR UPDATE ON public.ledger_receipt_versions FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_requests FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_notify_realtime_change AFTER INSERT ON public.ledger_requests FOR EACH STATEMENT EXECUTE FUNCTION ledger_notify_realtime_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE OR UPDATE ON public.ledger_requests FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_transaction_edits FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE OR UPDATE ON public.ledger_transaction_edits FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_notify_realtime_change AFTER INSERT OR DELETE OR UPDATE ON public.ledger_transaction_flags FOR EACH STATEMENT EXECUTE FUNCTION ledger_notify_realtime_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_transaction_notes FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE ON public.ledger_transaction_notes FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_transaction_receipts FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE ON public.ledger_transaction_receipts FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_transactions FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE ON public.ledger_transactions FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_protect_transaction BEFORE UPDATE ON public.ledger_transactions FOR EACH ROW EXECUTE FUNCTION ledger_protect_transaction();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_wallets FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER ledger_permanent BEFORE DELETE ON public.ledger_wallets FOR EACH ROW EXECUTE FUNCTION ledger_block_change();

CREATE TRIGGER create_officer_position_account_placeholder AFTER INSERT ON public.officer_positions FOR EACH ROW EXECUTE FUNCTION create_officer_position_account_placeholder();

CREATE TRIGGER protect_officer_position_id BEFORE UPDATE ON public.officer_positions FOR EACH ROW EXECUTE FUNCTION protect_catalog_identity();

CREATE TRIGGER protect_wallet_type_identity BEFORE DELETE OR UPDATE ON public.wallet_types FOR EACH ROW EXECUTE FUNCTION protect_catalog_identity();

alter table public.facebook_feed enable row level security;

alter table public.facebook_sync_state enable row level security;

alter table public.keep_alive enable row level security;

alter table public.ledger_collection_edits enable row level security;

alter table public.ledger_collection_members enable row level security;

alter table public.ledger_collection_transactions enable row level security;

alter table public.ledger_collections enable row level security;

alter table public.ledger_drive_object_ids enable row level security;

alter table public.ledger_note_edits enable row level security;

alter table public.ledger_officer_assignments enable row level security;

alter table public.ledger_receipt_versions enable row level security;

alter table public.ledger_requests enable row level security;

alter table public.ledger_transaction_edits enable row level security;

alter table public.ledger_transaction_flags enable row level security;

alter table public.ledger_transaction_notes enable row level security;

alter table public.ledger_transaction_receipts enable row level security;

alter table public.ledger_transactions enable row level security;

alter table public.ledger_wallets enable row level security;

alter table public.officer_position_accounts enable row level security;

alter table public.officer_positions enable row level security;

alter table public.wallet_types enable row level security;

create policy "Public can read Facebook posts" on public.facebook_feed as PERMISSIVE for SELECT to anon, authenticated
  using (true);

create policy "Signed-in users can read active officer positions" on public.officer_positions as PERMISSIVE for SELECT to authenticated
  using (is_active);

create policy "Signed-in users can read active wallet types" on public.wallet_types as PERMISSIVE for SELECT to authenticated
  using (is_active);

create policy "Officers receive ledger updates" on realtime.messages as PERMISSIVE for SELECT to authenticated
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (( SELECT realtime.topic() AS topic) = 'ledger-updates'::text) AND (extension = 'broadcast'::text)));

revoke all on function public.create_officer_position_account_placeholder() from public, anon, authenticated, service_role;

revoke all on table public.facebook_feed from public, anon, authenticated, service_role;

revoke all on table public.facebook_sync_state from public, anon, authenticated, service_role;

revoke all on table public.keep_alive from public, anon, authenticated, service_role;

revoke all on function public.keep_alive() from public, anon, authenticated, service_role;

revoke all on function public.ledger_apply(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_apply_before_amount_check(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_apply_before_date_edit(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_apply_before_notes(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_apply_before_title_edit(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_block_change() from public, anon, authenticated, service_role;

revoke all on function public.ledger_collection_apply(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_collection_apply_before_lifecycle(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_collection_apply_before_members(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on function public.ledger_collection_apply_before_notes(p_request_id uuid, p_action text, p_payload jsonb) from public, anon, authenticated, service_role;

revoke all on table public.ledger_collection_edits from public, anon, authenticated, service_role;

revoke all on sequence public.ledger_collection_edits_id_seq from public, anon, authenticated, service_role;

revoke all on function public.ledger_collection_member_list(p_collection_id uuid) from public, anon, authenticated, service_role;

revoke all on table public.ledger_collection_members from public, anon, authenticated, service_role;

revoke all on function public.ledger_collection_named_member(p_collection_id uuid, p_name text) from public, anon, authenticated, service_role;

revoke all on table public.ledger_collection_transactions from public, anon, authenticated, service_role;

revoke all on table public.ledger_collections from public, anon, authenticated, service_role;

revoke all on function public.ledger_commit_receipt(p_request_id uuid, p_actor uuid, p_transaction_id uuid, p_file_id text, p_file_name text, p_mime_type text, p_signature text, p_reason text) from public, anon, authenticated, service_role;

revoke all on table public.ledger_drive_object_ids from public, anon, authenticated, service_role;

revoke all on function public.ledger_flags() from public, anon, authenticated, service_role;

revoke all on table public.ledger_note_edits from public, anon, authenticated, service_role;

revoke all on sequence public.ledger_note_edits_id_seq from public, anon, authenticated, service_role;

revoke all on function public.ledger_notify_realtime_change() from public, anon, authenticated, service_role;

revoke all on table public.ledger_officer_assignments from public, anon, authenticated, service_role;

revoke all on function public.ledger_position(p_write boolean) from public, anon, authenticated, service_role;

revoke all on function public.ledger_position_for_user(p_user uuid, p_write boolean) from public, anon, authenticated, service_role;

revoke all on function public.ledger_protect_transaction() from public, anon, authenticated, service_role;

revoke all on function public.ledger_receipt_context(p_transaction_id uuid, p_request_id uuid) from public, anon, authenticated, service_role;

revoke all on function public.ledger_receipt_file(p_transaction_id uuid, p_edit_id text) from public, anon, authenticated, service_role;

revoke all on table public.ledger_receipt_versions from public, anon, authenticated, service_role;

revoke all on table public.ledger_requests from public, anon, authenticated, service_role;

revoke all on function public.ledger_reserve_drive_id(p_key text, p_drive_id text) from public, anon, authenticated, service_role;

revoke all on function public.ledger_set_flag(p_transaction_id uuid, p_note text) from public, anon, authenticated, service_role;

revoke all on function public.ledger_snapshot() from public, anon, authenticated, service_role;

revoke all on function public.ledger_snapshot_before_collection_lifecycle() from public, anon, authenticated, service_role;

revoke all on function public.ledger_snapshot_before_collections() from public, anon, authenticated, service_role;

revoke all on function public.ledger_snapshot_before_members() from public, anon, authenticated, service_role;

revoke all on function public.ledger_snapshot_before_notes() from public, anon, authenticated, service_role;

revoke all on table public.ledger_transaction_edits from public, anon, authenticated, service_role;

revoke all on sequence public.ledger_transaction_edits_id_seq from public, anon, authenticated, service_role;

revoke all on table public.ledger_transaction_flags from public, anon, authenticated, service_role;

revoke all on table public.ledger_transaction_notes from public, anon, authenticated, service_role;

revoke all on table public.ledger_transaction_receipts from public, anon, authenticated, service_role;

revoke all on table public.ledger_transactions from public, anon, authenticated, service_role;

revoke all on sequence public.ledger_transactions_sequence_seq from public, anon, authenticated, service_role;

revoke all on function public.ledger_wallet_balance(p_wallet_id uuid) from public, anon, authenticated, service_role;

revoke all on table public.ledger_wallets from public, anon, authenticated, service_role;

revoke all on table public.officer_position_accounts from public, anon, authenticated, service_role;

revoke all on table public.officer_positions from public, anon, authenticated, service_role;

revoke all on function public.protect_catalog_identity() from public, anon, authenticated, service_role;

revoke all on function public.public_ledger() from public, anon, authenticated, service_role;

revoke all on function public.rls_auto_enable() from public, anon, authenticated, service_role;

revoke all on table public.wallet_types from public, anon, authenticated, service_role;

grant select on table public.facebook_feed to anon;

grant select on table public.facebook_feed to authenticated;

grant insert on table public.facebook_feed to service_role;

grant maintain on table public.facebook_feed to service_role;

grant references on table public.facebook_feed to service_role;

grant select on table public.facebook_feed to service_role;

grant trigger on table public.facebook_feed to service_role;

grant truncate on table public.facebook_feed to service_role;

grant update on table public.facebook_feed to service_role;

grant insert on table public.facebook_sync_state to service_role;

grant maintain on table public.facebook_sync_state to service_role;

grant references on table public.facebook_sync_state to service_role;

grant select on table public.facebook_sync_state to service_role;

grant trigger on table public.facebook_sync_state to service_role;

grant truncate on table public.facebook_sync_state to service_role;

grant update on table public.facebook_sync_state to service_role;

grant execute on function public.keep_alive() to anon;

grant execute on function public.keep_alive() to authenticated;

grant maintain on table public.keep_alive to service_role;

grant references on table public.keep_alive to service_role;

grant trigger on table public.keep_alive to service_role;

grant truncate on table public.keep_alive to service_role;

grant execute on function public.ledger_apply(p_request_id uuid, p_action text, p_payload jsonb) to authenticated;

grant execute on function public.ledger_collection_apply(p_request_id uuid, p_action text, p_payload jsonb) to authenticated;

grant execute on function public.ledger_commit_receipt(p_request_id uuid, p_actor uuid, p_transaction_id uuid, p_file_id text, p_file_name text, p_mime_type text, p_signature text, p_reason text) to service_role;

grant execute on function public.ledger_flags() to authenticated;

grant execute on function public.ledger_receipt_context(p_transaction_id uuid, p_request_id uuid) to authenticated;

grant execute on function public.ledger_receipt_file(p_transaction_id uuid, p_edit_id text) to authenticated;

grant execute on function public.ledger_reserve_drive_id(p_key text, p_drive_id text) to service_role;

grant execute on function public.ledger_set_flag(p_transaction_id uuid, p_note text) to authenticated;

grant execute on function public.ledger_snapshot() to authenticated;

grant maintain on table public.officer_position_accounts to service_role;

grant references on table public.officer_position_accounts to service_role;

grant trigger on table public.officer_position_accounts to service_role;

grant truncate on table public.officer_position_accounts to service_role;

grant select on table public.officer_positions to authenticated;

grant maintain on table public.officer_positions to service_role;

grant references on table public.officer_positions to service_role;

grant trigger on table public.officer_positions to service_role;

grant truncate on table public.officer_positions to service_role;

grant execute on function public.protect_catalog_identity() to public;

grant execute on function public.public_ledger() to anon;

grant execute on function public.public_ledger() to authenticated;

grant execute on function public.rls_auto_enable() to public;

grant select on table public.wallet_types to authenticated;

grant maintain on table public.wallet_types to service_role;

grant references on table public.wallet_types to service_role;

grant trigger on table public.wallet_types to service_role;

grant truncate on table public.wallet_types to service_role;