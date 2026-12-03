-- Apply after memory-repository.sql in the same isolated acceptance environment.
begin;
create function public.lexi_memory_import(owner_id uuid,args jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,lexi_memory_private as $$
declare s jsonb:=args->'state'; entries jsonb:=args->'events'; e jsonb; intent jsonb:=args->'request';
  gid text:=s->>'groupId'; tid text:=s->>'targetId'; rev integer; request_id_value uuid; zone text;
  receipt lexi_memory_private.receipts; existing lexi_memory_private.states; stored_events jsonb; answer jsonb;
begin
 if owner_id is null or jsonb_typeof(args) is distinct from 'object' or octet_length(args::text)>100000
  or jsonb_typeof(s) is distinct from 'object' or jsonb_typeof(entries) is distinct from 'array'
  or jsonb_array_length(entries)>100 or s->>'account' is distinct from owner_id::text
  or s->>'algorithm' is distinct from 'ts-fsrs@5.4.2/FSRS-6' or coalesce(length(gid),0) not between 1 and 200
  or coalesce(length(tid),0) not between 1 and 200 or intent->>'action' is distinct from 'import-local'
  or coalesce(intent->>'digest','') !~ '^[a-f0-9]{64}$' or s->'deleted' is not null
 then raise exception 'Invalid legacy import' using errcode='22023';end if;
 rev:=(s->>'revision')::integer;
 request_id_value:=(args->>'requestId')::uuid;
 if rev is null or rev<1 or request_id_value is null then raise exception 'Invalid legacy state' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(owner_id::text||':'||gid||':'||tid,0));
 select * into receipt from lexi_memory_private.receipts where user_id=owner_id and request_id=request_id_value;
 if receipt.request_id is not null then
  if receipt.request<>intent then raise exception 'Import intent changed' using errcode='40001';end if;
  return receipt.result||jsonb_build_object('replayed',true);
 end if;
 select * into existing from lexi_memory_private.states where user_id=owner_id and group_id=gid and target_id=tid for update;
 if existing.revision is not null then
  select coalesce(jsonb_agg(event order by (event->>'revision')::integer),'[]') into stored_events
  from lexi_memory_private.events where user_id=owner_id and group_id=gid and target_id=tid;
  if existing.state<>s or stored_events<>entries then raise exception 'Cloud target already changed' using errcode='40001';end if;
  answer:=jsonb_build_object('state',s,'created',false);
 else
  insert into lexi_memory_private.preferences values(owner_id,s->>'timeZone') on conflict(user_id) do nothing;
  select time_zone into zone from lexi_memory_private.preferences where user_id=owner_id;
  if zone is distinct from s->>'timeZone' then raise exception 'Timezone conflict' using errcode='40001';end if;
  insert into lexi_memory_private.states values(owner_id,gid,tid,rev,s);
  for e in select value from jsonb_array_elements(entries) loop
   if e->>'account' is distinct from owner_id::text or e->>'groupId' is distinct from gid or e->>'targetId' is distinct from tid then raise exception 'Invalid legacy event' using errcode='22023';end if;
   insert into lexi_memory_private.events values(owner_id,gid,tid,(e->>'eventId')::uuid,e);
   insert into lexi_memory_private.receipts values(owner_id,(e->>'eventId')::uuid,jsonb_build_object('action','historical-rating'),jsonb_build_object('imported',true));
  end loop;
  answer:=jsonb_build_object('state',s,'created',true);
 end if;
 insert into lexi_memory_private.receipts values(owner_id,request_id_value,intent,answer);
 return answer;
end $$;
revoke all on function public.lexi_memory_import(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.lexi_memory_import(uuid,jsonb) to service_role;
commit;
