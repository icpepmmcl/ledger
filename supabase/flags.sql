-- Transaction flags: an officer's explanation that the printed report shows as a footnote.
-- Run once in the Supabase SQL Editor. It adds a table and two functions and changes no record. Running it again is safe.

begin;

create table if not exists public.ledger_transaction_flags (
  transaction_id uuid primary key references public.ledger_transactions(id),
  note text not null check (length(note) between 1 and 200),
  created_by uuid not null,
  created_by_position text not null,
  created_at timestamp with time zone not null default now()
);

-- No direct access: officers go through the functions below.
alter table public.ledger_transaction_flags enable row level security;
revoke all on table public.ledger_transaction_flags from public, anon, authenticated, service_role;

create or replace function public.ledger_flags()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'pg_temp'
as $function$
begin
  if public.ledger_position(false) is null then
    raise exception 'You do not have access to the ledger.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('transactionId', transaction_id, 'note', note))
    from public.ledger_transaction_flags), '[]'::jsonb);
end
$function$;

-- A null note removes the flag.
create or replace function public.ledger_set_flag(p_transaction_id uuid, p_note text)
 returns void
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'pg_temp'
as $function$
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
$function$;

revoke all on function public.ledger_flags() from public, anon;
revoke all on function public.ledger_set_flag(uuid, text) from public, anon;
grant execute on function public.ledger_flags() to authenticated;
grant execute on function public.ledger_set_flag(uuid, text) to authenticated;

-- Tells open dashboards to refresh.
drop trigger if exists ledger_notify_realtime_change on public.ledger_transaction_flags;
create trigger ledger_notify_realtime_change after insert or update or delete on public.ledger_transaction_flags
  for each statement execute function public.ledger_notify_realtime_change();

commit;

-- Makes the new functions available to the app straight away.
notify pgrst, 'reload schema';
