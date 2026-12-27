-- One queue for APIMart video models and the shared BuyToken text card.
-- Retain all existing prices, attempt timestamps, snapshots and function grants.
set local lock_timeout='5s';

create or replace function private.refresh_supplier_prices() returns void
language plpgsql security definer set search_path='' as $$
declare
  due_model text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('posterflow-supplier-prices',0)) then
    return;
  end if;

  -- Use the last attempt, including failures. An invalid response keeps the
  -- last verified price and must not consume every tick with another retry.
  select model into due_model
  from private.supplier_price_cards
  where checked_at is null or checked_at<=now()-interval '72 hours'
  order by checked_at asc nulls first, slot
  limit 1;

  if found then
    perform private.refresh_supplier_price(due_model);
  end if;
end;
$$;

-- A named pg_cron schedule updates the existing job in place on upgrade.
-- No network requests run during this migration.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('posterflow-supplier-prices','*/15 * * * *','select private.refresh_supplier_prices();');
  end if;
end;
$$;
