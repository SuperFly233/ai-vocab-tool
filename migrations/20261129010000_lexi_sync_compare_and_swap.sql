begin;

create function public.lexi_sync_write(expected jsonb, changes jsonb)
returns table(key text, updated_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner uuid := auth.uid();
  keys constant text[] := array[
    'ai_vocab_tool_history', 'ai_vocab_tool_history_tombstones',
    'ai_vocab_tool_settings', 'ai_vocab_tool_theme',
    'ai_vocab_tool_layout', 'ai_vocab_tool_logs'
  ];
  prior_flag text;
begin
  if owner is null then
    raise sqlstate '42501' using message = 'Sign-in required';
  end if;
  if jsonb_typeof(expected) is distinct from 'object'
      or jsonb_typeof(changes) is distinct from 'object' then
    raise sqlstate '22023' using message = 'Invalid sync batch';
  end if;
  if not (expected ?& keys)
      or exists (select from jsonb_each(expected) as v
        where not (v.key = any(keys)) or jsonb_typeof(v.value) not in ('null', 'string'))
      or exists (select from jsonb_each(changes) as v
        where not (v.key = any(keys)) or jsonb_typeof(v.value) <> 'string') then
    raise sqlstate '22023' using message = 'Invalid sync keys or revisions';
  end if;

  -- Also serializes first-time inserts, for which there is no row to lock.
  perform pg_advisory_xact_lock(hashtextextended('lexi-sync:' || owner::text, 0));
  if exists (
    select from unnest(keys) as k(name)
    left join public.study_store s on s.user_id = owner and s.key = k.name
    where s.updated_at is distinct from (expected ->> k.name)::timestamptz
  ) then
    raise sqlstate 'PT409' using message = 'Lexi sync versions changed';
  end if;

  prior_flag := current_setting('app.lexi_checked_sync', true);
  perform set_config('app.lexi_checked_sync', 'on', true);
  return query
    insert into public.study_store as s (user_id, key, value, updated_at)
    select owner, v.key, jsonb_build_object('raw', v.value), clock_timestamp()
      from jsonb_each_text(changes) as v
    on conflict on constraint study_store_pkey
    do update set value = excluded.value
    returning s.key, s.updated_at;
  perform set_config('app.lexi_checked_sync', coalesce(prior_flag, ''), true);
end;
$$;

revoke all on function public.lexi_sync_write(jsonb, jsonb) from public, anon;
grant execute on function public.lexi_sync_write(jsonb, jsonb) to authenticated;

create function public.lexi_guard_sync_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  keys constant text[] := array[
    'ai_vocab_tool_history', 'ai_vocab_tool_history_tombstones',
    'ai_vocab_tool_settings', 'ai_vocab_tool_theme',
    'ai_vocab_tool_layout', 'ai_vocab_tool_logs'
  ];
begin
  if (tg_op <> 'DELETE' and new.key = any(keys))
      or (tg_op <> 'INSERT' and old.key = any(keys)) then
    if current_user in ('authenticated', 'anon')
        and current_setting('app.lexi_checked_sync', true) is distinct from 'on' then
      raise sqlstate 'PT428' using message = 'Lexi update required for cloud writes';
    end if;
    if tg_op = 'UPDATE' then
      new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- Runs after the existing study_store_set_updated_at trigger on updates.
create trigger z_lexi_guard_sync_write
before insert or update or delete on public.study_store
for each row execute function public.lexi_guard_sync_write();

commit;
