-- Copyright (c) 2026 Dr. Alexander Chukwuemeka Isiani. All rights reserved. GetCheckAm is proprietary; see LICENSE.
-- CheckAm 008: checking a pack by its NAFDAC number.
-- A NAFDAC number shows a product is registered. Fakers copy real numbers, so this check can catch
-- fakes (unknown number, number of another product, unknown batch, changed expiry) but never says Genuine.

alter table reports add column if not exists nafdac_no text;

-- "NAFDAC REG. NO.: A4-1234" -> "A41234": the same key however it was typed.
create or replace function nafdac_key(t text) returns text
language sql immutable as $$
  select nullif(regexp_replace(
           regexp_replace(upper(coalesce(t,'')), '^\s*NAFDAC\s*(REG(ISTRATION)?\.?\s*)?(NO\.?|NUMBER)?\s*[:.#-]?\s*', ''),
           '[^A-Z0-9]', '', 'g'), '');
$$;

create index if not exists mfr_products_nafdac_idx on mfr_products (nafdac_key(nafdac_no));
create index if not exists reports_nafdac_idx on reports (nafdac_key(nafdac_no));

create or replace function lookup_nafdac(p_no text, p_lot text default null, p_exp date default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  k text := nafdac_key(p_no);
  shown text := upper(trim(regexp_replace(coalesce(p_no,''), '^\s*NAFDAC\s*(REG(ISTRATION)?\.?\s*)?(NO\.?|NUMBER)?\s*[:.#-]?\s*', '', 'i')));
  prods json; n int; pid uuid; b mfr_batches; any_batches boolean; batch json := null; gt text[]; reps int; rstates text[];
begin
  if k is null or length(k) < 4 then return json_build_object('ok', false, 'reason', 'too_short'); end if;
  select count(*), (array_agg(p.id))[1], array_agg(p.gtin) filter (where p.gtin is not null),
         json_agg(json_build_object('name', p.name, 'strength', p.strength, 'form', p.dosage_form, 'pack', p.pack_size,
           'maker', m.legal_name, 'city', m.city, 'state', m.state, 'gtin', p.gtin, 'nafdac_no', p.nafdac_no,
           'has_batches', exists (select 1 from mfr_batches x where x.product_id = p.id)) order by p.name)
    into n, pid, gt, prods
    from mfr_products p join manufacturers m on m.id = p.manufacturer_id
    where m.status = 'approved' and p.review = 'ok' and nafdac_key(p.nafdac_no) = k;

  if n = 1 and coalesce(trim(p_lot),'') <> '' then
    select exists (select 1 from mfr_batches where product_id = pid) into any_batches;
    select * into b from mfr_batches where product_id = pid and upper(lot) = upper(trim(p_lot)) limit 1;
    batch := json_build_object('checked', true, 'found', b.id is not null, 'uploaded_any', any_batches,
      'lot', coalesce(b.lot, upper(trim(p_lot))), 'mfg', b.mfg_date, 'exp', b.exp_date,
      'exp_ok', case when b.id is null or p_exp is null then null else date_trunc('month', p_exp) = date_trunc('month', b.exp_date) end,
      'recalled', coalesce(b.recalled, false), 'recall_note', b.recall_note);
  end if;

  select count(*), array_remove(array_agg(distinct nullif(trim(r.state),'')), null) into reps, rstates
    from reports r
    where r.created_at > now() - interval '180 days'
      and (nafdac_key(r.nafdac_no) = k or (gt is not null and r.gtin = any(gt)));

  return json_build_object('ok', true, 'key', k, 'shown', shown,
    'format_ok', shown ~ '^[A-Z0-9]{1,3}\s*[-–]\s*[0-9]{3,6}\s*[A-Z]{0,2}$' or k ~ '^[A-Z]?[0-9]{5,9}[A-Z]{0,2}$',
    'products', coalesce(prods, '[]'::json), 'batch', batch,
    'reports', reps, 'report_states', coalesce(rstates, '{}'));
end $$;

-- Reports can carry the NAFDAC number (packs with no square code).
drop function if exists add_report_v2(text, text, text, date, text, text, text[], boolean, text, text, text, text, text);
create or replace function add_report_v2(p_gtin text, p_serial text, p_lot text, p_exp date, p_product text, p_maker text,
  p_issues text[], p_made_ill boolean, p_note text, p_seller text, p_city text, p_state text, p_device text, p_nafdac text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from reports where device_id = p_device and created_at > now() - interval '1 hour') >= 10 then
    return;
  end if;
  insert into reports(gtin, serial, lot, exp, product, maker, issues, made_ill, note, seller, city, state, device_id, nafdac_no)
  values (nullif(left(p_gtin,14),''), left(p_serial,40), left(p_lot,40), p_exp, left(p_product,80), left(p_maker,80),
          coalesce((select array_agg(distinct i) from unnest(coalesce(p_issues,'{}')) i
                    where i in ('print','spelling','seal','price','date','different','no_effect','ill')), '{}'),
          coalesce(p_made_ill,false) or 'ill' = any(coalesce(p_issues,'{}')),
          left(p_note,500), left(p_seller,100), left(p_city,60), left(p_state,40), left(p_device,64),
          nullif(upper(left(trim(p_nafdac),30)),''));
end $$;

-- Alerts: group reports with no product number by their NAFDAC number, and search by it.
create or replace function search_alerts(p_query text default '', p_state text default '', p_days int default 30,
  p_limit int default 20, p_offset int default 0)
returns json language sql stable security definer set search_path = public as $$
  with params as (
    select lower(trim(coalesce(p_query,''))) as q,
           regexp_replace(coalesce(p_query,''), '[^0-9]', '', 'g') as qd,
           nafdac_key(p_query) as qk,
           trim(coalesce(p_state,'')) as st,
           case when coalesce(p_days,0) > 0 then now() - make_interval(days => p_days) else '-infinity'::timestamptz end as since
  ),
  a as (
    select nullif(gtin,'') as gtin, coalesce(lot,'') as lot, product, maker, exp, issues, made_ill, city, state, created_at, 'report' as kind,
           nafdac_no, coalesce(nullif(gtin,''), 'N:' || coalesce(nafdac_key(nafdac_no),'')) as gk
      from reports, params where created_at > params.since and (coalesce(gtin,'') <> '' or coalesce(product,'') <> '' or coalesce(nafdac_no,'') <> '')
    union all
    select gtin, coalesce(lot,''), null, null, exp, '{}'::text[], false, city, state, created_at, 'scan', null, coalesce(gtin,'N:')
      from scans, params where level = 'bad' and created_at > params.since
  ),
  g as (
    select gk, lot, max(gtin) as gtin,
      (array_agg(nafdac_no order by created_at desc) filter (where coalesce(nafdac_no,'') <> ''))[1] as nafdac_no,
      (array_agg(product order by created_at desc) filter (where coalesce(product,'') <> ''))[1] as product,
      (array_agg(maker order by created_at desc) filter (where coalesce(maker,'') <> ''))[1] as maker,
      max(exp) as exp,
      count(*) filter (where kind = 'report') as reports,
      count(*) filter (where kind = 'scan') as flagged_scans,
      count(*) filter (where made_ill) as made_ill,
      array_remove(array_agg(distinct nullif(concat_ws(', ', nullif(trim(city),''), nullif(trim(state),'')), '')), null) as places,
      array_remove(array_agg(distinct nullif(trim(state),'')), null) as states,
      min(created_at) as first_seen, max(created_at) as last_seen
    from a group by gk, lot
  ),
  n as (
    select g.*,
      coalesce(g.product, (select r.product from reports r where g.gtin is not null and r.gtin = g.gtin and coalesce(r.product,'') <> '' order by r.created_at desc limit 1)) as pname,
      coalesce(g.maker, (select r.maker from reports r where g.gtin is not null and r.gtin = g.gtin and coalesce(r.maker,'') <> '' order by r.created_at desc limit 1)) as pmaker
    from g
  ),
  f as (
    select n.* from n, params p
    where (p.st = '' or p.st = any(n.states))
      and (p.q = ''
           or position(p.q in lower(coalesce(n.pname,''))) > 0
           or position(p.q in lower(coalesce(n.pmaker,''))) > 0
           or position(p.q in lower(n.lot)) > 0
           or (length(p.qd) >= 4 and position(p.qd in coalesce(n.gtin,'')) > 0)
           or (length(coalesce(p.qk,'')) >= 4 and position(p.qk in coalesce(nafdac_key(n.nafdac_no),'')) > 0))
  )
  select json_build_object(
    'total', (select count(*) from f),
    'items', coalesce((select json_agg(json_build_object(
        'gtin', x.gtin, 'nafdac_no', x.nafdac_no, 'lot', nullif(x.lot,''), 'product', x.pname, 'maker', x.pmaker, 'exp', x.exp,
        'reports', x.reports, 'flagged_scans', x.flagged_scans, 'made_ill', x.made_ill,
        'places', x.places, 'states', x.states, 'first_seen', x.first_seen, 'last_seen', x.last_seen,
        'issues', (select coalesce(json_agg(json_build_object('issue', i, 'n', c) order by c desc), '[]'::json)
                   from (select i, count(*) c from a a2, unnest(a2.issues) i
                         where a2.gk = x.gk and a2.lot = x.lot group by i) q)
      ) order by x.last_seen desc)
      from (select * from f order by last_seen desc
            limit least(greatest(coalesce(p_limit,20),1),50) offset greatest(coalesce(p_offset,0),0)) x), '[]'::json));
$$;

grant execute on function lookup_nafdac, add_report_v2, search_alerts, nafdac_key to anon, authenticated;

notify pgrst, 'reload schema';
select 'part 008 done: ' || nafdac_key('NAFDAC REG. NO.: A4-0001') as result;
