-- System voices only. The Flask route validates IDs against seed_tts.VOICES.
create table private.seed_tts_voice_favorites (
    user_id uuid not null references public.profiles(id) on delete cascade,
    voice_id text not null check (voice_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    primary key (user_id, voice_id)
);
alter table private.seed_tts_voice_favorites enable row level security;
revoke all on private.seed_tts_voice_favorites from public, anon, authenticated, service_role;
grant select, insert, delete on private.seed_tts_voice_favorites to service_role;

create function public.sync_seed_tts_voice_favorites(
    p_user_id uuid, p_add text[], p_remove text[]
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
    ids jsonb;
begin
    if not exists (
        select 1 from public.profiles
        where id = p_user_id and status = 'active' and deleted_at is null
    ) then
        return jsonb_build_object('code', 'ACCOUNT_UNAVAILABLE');
    end if;
    if p_add && p_remove then
        raise exception 'Conflicting voice favorite changes' using errcode = '22023';
    end if;
    if cardinality(p_add) > 0 or cardinality(p_remove) > 0 then
        -- Serialize just this user's deltas, never replace their other devices' favorites.
        perform pg_advisory_xact_lock(hashtextextended('seed-tts-favorites:' || p_user_id::text, 0));
        delete from private.seed_tts_voice_favorites
            where user_id = p_user_id and voice_id = any(p_remove);
        insert into private.seed_tts_voice_favorites (user_id, voice_id)
            select p_user_id, unnest(p_add)
            on conflict (user_id, voice_id) do nothing;
    end if;
    select jsonb_agg(voice_id order by voice_id) into ids
        from private.seed_tts_voice_favorites where user_id = p_user_id;
    return jsonb_build_object('voice_ids', coalesce(ids, '[]'::jsonb));
end;
$$;
revoke all on function public.sync_seed_tts_voice_favorites(uuid, text[], text[])
    from public, anon, authenticated;
grant execute on function public.sync_seed_tts_voice_favorites(uuid, text[], text[])
    to service_role;
