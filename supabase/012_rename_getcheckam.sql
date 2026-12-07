-- Copyright (c) 2026 Dr. Alexander Chukwuemeka Isiani. All rights reserved. GetCheckAm is proprietary; see LICENSE.
-- GetCheckAm 012: the app is now called GetCheckAm. Renames the name inside
-- every live function's text (emails and messages); nothing else changes.
do $$
declare r record; d text;
begin
  for r in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) ~ 'CheckAm'
  loop
    d := pg_get_functiondef(r.oid);
    d := regexp_replace(d, '(?<![A-Za-z])CheckAm(?![A-Za-z])', 'GetCheckAm', 'g');
    execute d;
  end loop;
end $$;
select 'part 012 done: ' || count(*) as result from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f' and pg_get_functiondef(p.oid) ~ '(?<![A-Za-z])CheckAm';
