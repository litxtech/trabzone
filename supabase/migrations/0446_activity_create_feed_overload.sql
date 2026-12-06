-- Pin the seven-argument feed_create_post overload without replacing any
-- deployment-specific activity_create guards (including supporter access).
do $migration$
declare
  definition text := pg_get_functiondef(
    'public.activity_create(jsonb,text,jsonb,text,text,double precision,double precision,boolean,integer,uuid,boolean)'::regprocedure
  );
  old_call text := 'coalesce(p_visibility, ''public''), v_label) ->> ''id''';
  new_call text := 'coalesce(p_visibility, ''public''), v_label, null::uuid[], null::jsonb, false) ->> ''id''';
begin
  if strpos(definition, new_call) > 0 then
    return;
  end if;
  if strpos(definition, old_call) = 0 then
    raise exception 'Unexpected activity_create definition; review feed_create_post call';
  end if;
  execute replace(definition, old_call, new_call);
end;
$migration$;
