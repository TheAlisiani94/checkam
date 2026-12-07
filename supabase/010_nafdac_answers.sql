-- Copyright (c) 2026 Dr. Alexander Chukwuemeka Isiani. All rights reserved. GetCheckAm is proprietary; see LICENSE.
-- CheckAm 010: remember what buyers found on NAFDAC's own site.
-- NAFDAC's Verify Products page is protected by reCAPTCHA, so CheckAm can't read it. When a buyer checks it
-- and taps what it showed, the answer is kept (one per phone per number) and shown to the next buyer,
-- clearly labelled as reported by CheckAm users.

create table if not exists nafdac_answers (
  key text not null,
  device_id text not null,
  answer text not null check (answer in ('notfound','different','renewal','same')),
  state text,
  created_at timestamptz not null default now(),
  primary key (key, device_id)
);
alter table nafdac_answers enable row level security;  -- only through the functions below

create or replace function record_nafdac_answer(p_no text, p_answer text, p_device text, p_state text default null)
returns void language plpgsql security definer set search_path = public as $$
declare k text := nafdac_key(p_no);
begin
  if k is null or length(k) < 4 or coalesce(p_device,'') = '' or p_answer not in ('notfound','different','renewal','same') then return; end if;
  if (select count(*) from nafdac_answers where device_id = p_device and created_at > now() - interval '1 hour') >= 20 then return; end if;
  insert into nafdac_answers(key, device_id, answer, state) values (k, left(p_device, 64), p_answer, left(p_state, 40))
    on conflict (key, device_id) do update set answer = excluded.answer, state = excluded.state, created_at = now();
end $$;

create or replace function nafdac_answers_summary(p_no text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'total', coalesce(sum(n), 0),
    'counts', coalesce(json_object_agg(answer, n) filter (where answer is not null), '{}'::json),
    'latest', max(last_at))
  from (select answer, count(*) n, max(created_at) last_at
          from nafdac_answers where key = nafdac_key(p_no) and created_at > now() - interval '180 days'
          group by answer) s;
$$;

grant execute on function record_nafdac_answer, nafdac_answers_summary to anon, authenticated;

notify pgrst, 'reload schema';
select 'part 010 done: ' || (nafdac_answers_summary('04-2453'))::text as result;
