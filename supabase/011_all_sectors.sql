-- Copyright (c) 2026 Dr. Alexander Chukwuemeka Isiani. All rights reserved. GetCheckAm is proprietary; see LICENSE.
-- CheckAm 011: manufacturers of every NAFDAC-regulated product, not only medicines.
-- The PCN premises licence applies only to medicines; food, drinks, cosmetics, water and other
-- makers need the other five checks. PCN is notified only about medicine makers.

alter table manufacturers add column if not exists sector text not null default 'medicines';
alter table manufacturers drop constraint if exists manufacturers_sector_chk;
alter table manufacturers add constraint manufacturers_sector_chk check (sector in ('medicines','food','cosmetics','water','other'));
grant insert (sector) on manufacturers to authenticated;
grant update (sector) on manufacturers to authenticated;

create or replace function required_checks_passed(p_mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (select count(*) from mfr_checks c where c.manufacturer_id = p_mid and c.status = 'passed'
          and c.kind in ('nafdac','cac','gs1','email','courier'))
         = 5
     and ((select sector from manufacturers where id = p_mid) <> 'medicines'
          or exists (select 1 from mfr_checks c where c.manufacturer_id = p_mid and c.kind = 'pcn' and c.status = 'passed'));
$$;

create or replace function maybe_approve(p_mid uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare m manufacturers; a record; agencies text[];
begin
  select * into m from manufacturers where id = p_mid for update;
  if m.status <> 'pending' then return false; end if;
  if not required_checks_passed(p_mid) then return false; end if;
  agencies := case when m.sector = 'medicines' then array['NAFDAC','PCN'] else array['NAFDAC'] end;
  update manufacturers set status = 'approved', approved_at = now(), status_reason = null, updated_at = now() where id = p_mid;
  perform log_event(p_mid, 'approved', 'All required checks passed; approved automatically');
  for a in select * from agency_contacts where agency = any(agencies) loop
    with n as (insert into agency_notices(manufacturer_id, agency) values (p_mid, a.agency) returning token)
    insert into outbox(manufacturer_id, to_label, to_email, subject, body)
    select p_mid, a.agency, a.email,
      'CheckAm: ' || coalesce(m.legal_name,'a company') || ' approved based on your public records',
      'Dear ' || a.agency || E',\n\n' ||
      coalesce(m.legal_name,'') || ' (CAC RC ' || coalesce(m.rc_number,'-') || '), ' || coalesce(m.factory_address,'') || ', ' || coalesce(m.state,'') ||
      E', has been approved on CheckAm, a free public app that helps Nigerians check products before they buy or use them. The approval relied on your public records, including the products and registration numbers listed below.\n\n' ||
      coalesce((select string_agg('- ' || p.name || coalesce(' ' || p.strength,'') || ', NAFDAC no. ' || coalesce(p.nafdac_no,'-'), E'\n') from mfr_products p where p.manufacturer_id = p_mid), '- (no products listed)') ||
      E'\n\nIf this company should not be approved, please open this private link and press Object. The company will be suspended immediately:\n' ||
      '{{SITE}}/agency.html?t=' || n.token::text ||
      E'\n\nNo account is needed. Thank you.\nCheckAm'
    from n;
  end loop;
  insert into outbox(manufacturer_id, to_label, to_email, subject, body) values (p_mid, 'Company', m.official_email,
    'Your company is verified on CheckAm',
    'Hello ' || coalesce(m.contact_name,'') || E',\n\n' || coalesce(m.legal_name,'Your company') ||
    E' has passed all CheckAm verification checks and is now approved. Sign in to the partner portal to add your batches and serial numbers, so buyers see "Genuine" when they scan your packs.\n\nWe have informed ' ||
    array_to_string(agencies, ' and ') ||
    E', as is our practice. If an agency raises an objection, your approval will be paused and we will tell you.\n\nCheckAm');
  return true;
end $$;

notify pgrst, 'reload schema';
select 'part 011 done: ' || (select count(*) from manufacturers where sector = 'medicines') as result;
