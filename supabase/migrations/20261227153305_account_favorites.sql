-- Account markers only. Local projects, messages, characters and keys are
-- never copied here. System voices and community stars keep their own RPCs.
create table private.account_favorites (
    user_id uuid not null references public.profiles(id) on delete cascade,
    scope text not null check (scope in ('models-platform','models-own_key','tavern','works','chat')),
    item_id text not null check (item_id ~ '^[a-zA-Z0-9_.:-]{1,100}$'),
    ordinal bigint generated always as identity,
    primary key (user_id, scope, item_id)
);
alter table private.account_favorites enable row level security;
revoke all on private.account_favorites from public, anon, authenticated, service_role;
grant select, insert, delete on private.account_favorites to service_role;

create function public.sync_account_favorites(
    p_user_id uuid, p_scope text, p_add text[], p_remove text[]
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
    uuid_pattern constant text := '[a-fA-F0-9]{8}-([a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}';
    id_pattern text;
    ids jsonb;
begin
    if not exists (
        select 1 from public.profiles
        where id=p_user_id and status='active' and deleted_at is null
    ) then
        return jsonb_build_object('code','ACCOUNT_UNAVAILABLE');
    end if;
    id_pattern := case
        -- The backend additionally checks the current built-in model catalog.
        when p_scope in ('models-platform','models-own_key') then '^[a-zA-Z0-9_.-]+$'
        when p_scope='tavern' then '^[a-zA-Z0-9_-]+$'
        when p_scope='chat' then '^' || uuid_pattern || '$'
        when p_scope='works' then '^(file:(image|audio|video):' || uuid_pattern || ':[1-9][0-9]*'
            || '|(history:(image|music|video)|audio|3d|game|canvas):' || uuid_pattern
            || '|ppt:(guest-original-)?' || uuid_pattern || ')$'
    end;
    if id_pattern is null or p_add is null or p_remove is null
       or cardinality(p_add)+cardinality(p_remove)>300
       or array_ndims(p_add)>1 or array_ndims(p_remove)>1 or p_add && p_remove
       or exists (select 1 from unnest(p_add || p_remove) as t(id)
                  where id is null or length(id)>100 or id !~* id_pattern) then
        return jsonb_build_object('code','FAVORITES_INVALID');
    end if;

    if cardinality(p_add)>0 or cardinality(p_remove)>0 then
        -- Merge independent device edits under one account/scope lock.
        -- Check the resulting set before removing anything, including at capacity.
        perform pg_advisory_xact_lock(hashtextextended('favorites:' || p_user_id::text || ':' || p_scope, 0));
        if cardinality(p_add)>0 and (select count(*) from (
            select item_id from private.account_favorites
            where user_id=p_user_id and scope=p_scope and item_id<>all(p_remove)
            union select unnest(p_add)
        ) merged)>2000 then
            return jsonb_build_object('code','FAVORITES_LIMIT');
        end if;
        delete from private.account_favorites
            where user_id=p_user_id and scope=p_scope and item_id=any(p_remove);
        -- The first model in a local favorite list is the most recent one.
        insert into private.account_favorites(user_id,scope,item_id)
            select p_user_id,p_scope,id from unnest(p_add) with ordinality as t(id,pos)
            order by pos desc
            on conflict (user_id,scope,item_id) do nothing;
    end if;

    select jsonb_agg(item_id order by ordinal desc) into ids
        from private.account_favorites where user_id=p_user_id and scope=p_scope;
    return jsonb_build_object('ids',coalesce(ids,'[]'::jsonb));
end;
$$;
revoke all on function public.sync_account_favorites(uuid,text,text[],text[])
    from public, anon, authenticated;
grant execute on function public.sync_account_favorites(uuid,text,text[],text[])
    to service_role;
