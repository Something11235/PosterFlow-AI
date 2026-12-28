insert into auth.users(id,email,email_confirmed_at) values ('55555555-5555-4555-8555-555555555555','fixture@example.invalid',now());
  insert into public.profiles(id,username,status) values('55555555-5555-4555-8555-555555555555','fixture_555','active') on conflict(id) do update set status='active';
  insert into public.credit_accounts(user_id,balance) values ('55555555-5555-4555-8555-555555555555',100) on conflict(user_id) do update set balance=100;
  select public.begin_music_job_with_history('user-55555555-5555-4555-8555-555555555555','55555555-5555-4555-8555-555555555555','55555555-5555-4555-8555-555555555551','platform','suno','v6',repeat('e',64),'description and lyrics','{"model":"suno","prompt":"description and lyrics"}');
