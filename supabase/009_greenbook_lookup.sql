-- Copyright (c) 2026 Dr. Alexander Chukwuemeka Isiani. All rights reserved. GetCheckAm is proprietary; see LICENSE.
-- CheckAm 009: look NAFDAC numbers up in NAFDAC's public Greenbook automatically.
-- The Greenbook lists medicines, vaccines, medical devices, veterinary, herbal products and disinfectants
-- that are Active or in Ongoing Renewal. Food, drinks, cosmetics and water are not in it, and NAFDAC's other
-- check (NAPAMS) is behind a CAPTCHA, so those numbers still go to NAFDAC's own site.
-- Results are cached (3 days when found, 12 hours when not) to keep the load on NAFDAC's site light.

create extension if not exists http with schema extensions;

create table if not exists nafdac_registry (
  key text primary key,
  found boolean not null,
  data jsonb,
  fetched_at timestamptz not null default now()
);
alter table nafdac_registry enable row level security;  -- read only through lookup_nafdac

drop function if exists greenbook_fetch(text);
create or replace function greenbook_fetch(p_key text, p_shown text default null) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  c nafdac_registry;
  cols text[] := array['product_name','ingredient.ingredient_name','product_category.name','product_category_id','ingredient.synonym',
                       'NAFDAC','form.name','route.name','strength','applicant.name','approval_date','status'];
  -- Search by the number as printed when it has a dash; otherwise by its last 4 digits, then match exactly.
  term text := case when coalesce(p_shown,'') ~ '^[A-Z0-9]{1,4}\s*-\s*[0-9]+[A-Z]*$' then regexp_replace(p_shown, '\s', '', 'g') else right(regexp_replace(p_key, '[^0-9]', '', 'g'), 4) end;
  q text := 'draw=1&start=0&length=100&search%5Bvalue%5D=&search%5Bregex%5D=false';
  i int; resp http_response; j jsonb; rows jsonb;
begin
  select * into c from nafdac_registry where key = p_key;
  if c.key is not null and c.fetched_at > now() - (case when c.found then interval '3 days' else interval '12 hours' end) then
    return jsonb_build_object('source', 'greenbook', 'found', c.found, 'rows', coalesce(c.data, '[]'::jsonb), 'checked_at', c.fetched_at);
  end if;
  if (select count(*) from nafdac_registry where fetched_at > now() - interval '1 hour') > 500 then
    return jsonb_build_object('source', 'greenbook', 'error', 'busy');
  end if;
  for i in 1..array_length(cols, 1) loop
    q := q || format('&columns%%5B%s%%5D%%5Bdata%%5D=%s&columns%%5B%s%%5D%%5Bname%%5D=%s&columns%%5B%s%%5D%%5Bsearchable%%5D=true'
                     '&columns%%5B%s%%5D%%5Borderable%%5D=true&columns%%5B%s%%5D%%5Bsearch%%5D%%5Bvalue%%5D=%s&columns%%5B%s%%5D%%5Bsearch%%5D%%5Bregex%%5D=false',
                     i - 1, cols[i], i - 1, cols[i], i - 1, i - 1, i - 1, case when cols[i] = 'NAFDAC' then urlencode(term) else '' end, i - 1);
  end loop;
  begin
    perform http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '6000');
    perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '9000');
    select * into resp from http(('GET', 'https://greenbook.nafdac.gov.ng/?' || q,
      array[http_header('X-Requested-With', 'XMLHttpRequest'), http_header('Accept', 'application/json')], null, null)::http_request);
    if resp.status <> 200 then return jsonb_build_object('source', 'greenbook', 'error', 'status ' || resp.status); end if;
    j := resp.content::jsonb;
  exception when others then
    return jsonb_build_object('source', 'greenbook', 'error', left(sqlerrm, 120));
  end;
  select coalesce(jsonb_agg(jsonb_build_object(
      'name', trim(replace(regexp_replace(regexp_replace(x->>'product_name', '^[#*\s]+', ''), '\s*(\(duplicate\))?\s*[#*]+\s*$', '', 'i'), '&amp;', '&')),
      'ingredient', replace(x->>'ingredient_name', '&amp;', '&'),
      'category', x->>'category_name',
      'form', nullif(x->>'form_name', 'NA'), 'route', nullif(x->>'route_name', 'NA'), 'strength', nullif(x->>'strength', 'NA'),
      'pack', nullif(x->>'pack_size', 'NA'),
      'holder', replace(x->>'applicant_name', '&amp;', '&'),
      'maker', nullif(trim(replace(split_part(x->>'product_description', E'\t', 9), '&amp;', '&')), ''),
      'country', nullif(trim(split_part(x->>'product_description', E'\t', 10)), ''),
      'nrn', x->>'NAFDAC', 'approved', x->>'approval_date', 'expires', x->>'expiry_date', 'status', x->>'status')), '[]'::jsonb)
    into rows
    from jsonb_array_elements(coalesce(j->'data', '[]'::jsonb)) x
    where nafdac_key(x->>'NAFDAC') = p_key;
  insert into nafdac_registry(key, found, data, fetched_at) values (p_key, jsonb_array_length(rows) > 0, rows, now())
    on conflict (key) do update set found = excluded.found, data = excluded.data, fetched_at = excluded.fetched_at;
  return jsonb_build_object('source', 'greenbook', 'found', jsonb_array_length(rows) > 0, 'rows', rows, 'checked_at', now());
end $$;

revoke execute on function greenbook_fetch(text, text) from public, anon, authenticated;

-- lookup_nafdac now also returns NAFDAC's own record ('official').
drop function if exists lookup_nafdac(text, text, date);
create or replace function lookup_nafdac(p_no text, p_lot text default null, p_exp date default null)
returns json language plpgsql volatile security definer set search_path = public as $$
declare
  k text := nafdac_key(p_no);
  shown text := upper(trim(regexp_replace(coalesce(p_no,''), '^\s*NAFDAC\s*(REG(ISTRATION)?\.?\s*)?(NO\.?|NUMBER)?\s*[:.#-]?\s*', '', 'i')));
  prods json; n int; pid uuid; b mfr_batches; any_batches boolean; batch json := null; gt text[]; reps int; rstates text[]; official jsonb;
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

  official := greenbook_fetch(k, shown);

  return json_build_object('ok', true, 'key', k, 'shown', shown,
    'format_ok', shown ~ '^[A-Z0-9]{1,3}\s*[-–]\s*[0-9]{3,6}\s*[A-Z]{0,2}$' or k ~ '^[A-Z]?[0-9]{5,9}[A-Z]{0,2}$',
    'products', coalesce(prods, '[]'::json), 'batch', batch, 'official', official,
    'reports', reps, 'report_states', coalesce(rstates, '{}'));
end $$;

grant execute on function lookup_nafdac to anon, authenticated;

notify pgrst, 'reload schema';
select 'part 009 done: ' || coalesce((lookup_nafdac('03-2099')->'official'->'rows'->0->>'status'), (lookup_nafdac('03-2099')->'official')::text) as result;
