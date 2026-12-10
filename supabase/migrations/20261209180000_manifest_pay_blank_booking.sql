-- Allow blank Booking IDs on Master Manifest pay-input rows (one blank per show).

create or replace function public.set_manifest_pay_inputs(
  spreadsheet_id text,
  sheet_id bigint,
  show_name text,
  booking_id text,
  salesman_text text,
  show_code text,
  sale_price numeric,
  paid_off_count integer,
  mortgaged_count integer,
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rescission_cleared boolean
)
returns table(manifest_id uuid)
language plpgsql
security definer
set search_path to ''
as $function$
#variable_conflict use_column
declare
  saved_id uuid;
  clean_booking text;
  clean_salesman text;
  deed_position integer := 0;
  repeat_index integer;
  verified_count integer;
  claims_text text;
  claims jsonb;
begin
  claims_text := pg_catalog.current_setting('request.jwt.claims', true);
  if claims_text is null or pg_catalog.btrim(claims_text) = '' then
    raise exception 'Pay inputs are stored from the manifest read'
      using errcode = '42501';
  end if;
  begin
    claims := claims_text::jsonb;
  exception
    when invalid_text_representation then
      raise exception 'Pay inputs are stored from the manifest read'
        using errcode = '42501';
  end;
  if pg_catalog.jsonb_typeof(claims) is distinct from 'object'
    or claims->>'role' is distinct from 'service_role' then
    raise exception 'Pay inputs are stored from the manifest read'
      using errcode = '42501';
  end if;

  clean_booking := btrim(coalesce(booking_id, ''));
  clean_salesman := btrim(coalesce(salesman_text, ''));
  if show_code is null or show_code not in ('YES', 'POP', 'NQ') then
    raise exception 'A verified manifest deal requires a YES, POP, or NQ category'
      using errcode = '22023';
  end if;
  if sale_price is null or sale_price <= 0 or pg_catalog.scale(sale_price) > 2 then
    raise exception 'A manifest sale price must be a positive amount'
      using errcode = '22023';
  end if;
  if paid_off_count is null or mortgaged_count is null or paid_off_count < 0 or mortgaged_count < 0 then
    raise exception 'A deed count must be zero or greater'
      using errcode = '22023';
  end if;

  select count(*)::integer
  into verified_count
  from public.verified_show_dates(spreadsheet_id, sheet_id, show_name) as dates;
  if verified_count is distinct from 1 then
    raise exception 'Pay records are limited to the verified manifest shows'
      using errcode = '42501';
  end if;

  insert into public.manifest_pay_deals (
    spreadsheet_id,
    sheet_id,
    booking_id,
    show_name,
    salesman_text,
    show_code,
    sale_price,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  values (
    spreadsheet_id,
    sheet_id,
    clean_booking,
    show_name,
    clean_salesman,
    show_code,
    sale_price,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  on conflict (spreadsheet_id, sheet_id, booking_id) do update
  set show_name = excluded.show_name,
      salesman_text = excluded.salesman_text,
      show_code = excluded.show_code,
      sale_price = excluded.sale_price,
      credit_card_preauthorization = excluded.credit_card_preauthorization,
      check_overnighted_before_friday = excluded.check_overnighted_before_friday,
      rescission_cleared = excluded.rescission_cleared,
      updated_at = pg_catalog.now()
  returning id into saved_id;

  delete from public.manifest_pay_deeds as stored
  where stored.manifest_pay_deal_id = saved_id;

  for repeat_index in 1..paid_off_count loop
    deed_position := deed_position + 1;
    insert into public.manifest_pay_deeds (manifest_pay_deal_id, position, condition)
    values (saved_id, deed_position, 'paid_off');
  end loop;
  for repeat_index in 1..mortgaged_count loop
    deed_position := deed_position + 1;
    insert into public.manifest_pay_deeds (manifest_pay_deal_id, position, condition)
    values (saved_id, deed_position, 'loan');
  end loop;

  return query select saved_id;
end;
$function$;

comment on function public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean) is
  'Stores office deed and bonus pay inputs for a verified manifest booking. Blank booking IDs are allowed on Master.';

revoke all on function public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean) to service_role;
