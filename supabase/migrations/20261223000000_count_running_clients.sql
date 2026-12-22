-- How many Roblox windows each installation has open, sent with its heartbeat.
alter table public.app_presence add column running integer not null default 0
  check (running between 0 and 500);

-- Installations seen since the cutoff, and the Roblox windows open across all of them.
create function public.app_live_totals(cutoff timestamptz)
returns table (online bigint, running bigint)
language sql stable set search_path = ''
as $$
  select count(*), coalesce(sum(p.running), 0)::bigint
  from public.app_presence p
  where p.auth_user_id is not null and p.last_seen >= cutoff;
$$;

revoke execute on function public.app_live_totals(timestamptz) from public, anon, authenticated;
grant execute on function public.app_live_totals(timestamptz) to service_role;
