-- Only new jobs get the smaller step. Legacy profiles keep half-credit rounding.
set local lock_timeout = '5s';

create or replace function private.seed_audio_credits(p_usd numeric,p_profile jsonb)
returns numeric language sql immutable strict set search_path='' as $$
  select ceil(p_usd*(p_profile->>'usd_cny')::numeric*(p_profile->>'markup')::numeric
              / ((p_profile->>'credit_cny')::numeric * step)) * step
  from (select coalesce((p_profile->>'credit_step')::numeric,0.5) step) s
$$;

-- Preserve the installed reservation, pause, account and idempotency checks.
do $migration$
declare
  audio text := pg_get_functiondef('private.begin_seed_audio_job(text,uuid,uuid,text,text,text,text,bigint,text,numeric)'::regprocedure);
  speech text := pg_get_functiondef('private.begin_seed_tts_job(text,uuid,uuid,text,integer,numeric)'::regprocedure);
  old_audio text := $a$'version',2,'usd_per_minute'$a$;
  old_speech text := $s$'version',1,'cny_per_10000'$s$;
  old_formula text := 'ceil(cost_cny*markup*2/credit_cny)/2';
begin
  if position(old_audio in audio)=0 or position(old_speech in speech)=0
    or position(old_formula in speech)=0 then
    raise exception 'Unexpected audio price functions';
  end if;
  execute replace(audio,old_audio,$a$'version',3,'credit_step',0.05,'usd_per_minute'$a$);
  execute replace(replace(speech,old_speech,$s$'version',2,'credit_step',0.05,'cny_per_10000'$s$),
                  old_formula,'ceil(cost_cny*markup*20/credit_cny)/20');
end;
$migration$;
