-- Persistent commission / deed invoice history.
--
-- Payable earning claims must integrate with existing CrewHub first-approval then
-- final-approver requirements and must not double-pay against expense_payments or
-- future commission payment records. Until that integration is verified end-to-end,
-- issue_commission_invoice archives preview snapshots only (claims_payable = false,
-- no commission_invoice_claims rows). Browser-supplied identities, amounts, and
-- eligibility are never trusted for payable claims.
--
-- Claims table + unique earning_key remain so cross-workflow duplicate prevention
-- can attach later without another schema break.

create table public.commission_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_key text not null,
  kind text not null,
  payee text not null,
  scope_label text not null,
  rate_status text not null,
  payment_gate text not null,
  week_start date,
  week_end date,
  subtotal_cents bigint,
  payable_subtotal_cents bigint,
  claims_payable boolean not null default false,
  snapshot jsonb not null,
  issued_at timestamptz not null default pg_catalog.clock_timestamp(),
  issued_by uuid not null references public.people (id),
  constraint commission_invoices_kind check (
    kind in ('sales_rep', 'director', 'company_deed', 'project_deed')
  ),
  constraint commission_invoices_rate_status check (
    rate_status in ('confirmed', 'provisional')
  ),
  constraint commission_invoices_payment_gate check (
    payment_gate in ('blocked_provisional', 'eligible_for_approval', 'not_eligible', 'preview_only')
  ),
  constraint commission_invoices_payee_nonempty check (pg_catalog.btrim(payee) <> ''),
  constraint commission_invoices_invoice_key_nonempty check (pg_catalog.btrim(invoice_key) <> '')
);

create index commission_invoices_issued_at_idx
  on public.commission_invoices (issued_at desc);

create index commission_invoices_kind_payee_idx
  on public.commission_invoices (kind, payee);

-- Unique earning_key prevents duplicate payable deductions once claims are enabled.
create table public.commission_invoice_claims (
  earning_key text primary key,
  invoice_id uuid not null references public.commission_invoices (id) on delete cascade,
  line_kind text not null,
  amount_cents bigint,
  claimed_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint commission_invoice_claims_earning_key_nonempty check (pg_catalog.btrim(earning_key) <> '')
);

create index commission_invoice_claims_invoice_id_idx
  on public.commission_invoice_claims (invoice_id);

alter table public.commission_invoices enable row level security;
alter table public.commission_invoices force row level security;
alter table public.commission_invoice_claims enable row level security;
alter table public.commission_invoice_claims force row level security;

revoke all on table public.commission_invoices from public, anon, authenticated;
revoke all on table public.commission_invoice_claims from public, anon, authenticated;

-- Authoritative claim readiness (always false until approval integration is verified).
-- When enabled, sales:* must match confirmed Potential eligibility and first+final
-- commission approval; reimb:* must be final_approved expense weeks with no
-- expense_payments row; director/deed provisional keys never claim.
create function public.invoice_earning_claim_ready(earning_key text, line_kind text, amount_cents bigint)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  -- Flip only after first/final approval + expense_payments integration is verified.
  v_claims_enabled boolean := false;
  v_key text := pg_catalog.btrim(coalesce(earning_key, ''));
  v_kind text := pg_catalog.btrim(coalesce(line_kind, ''));
  v_submission uuid;
begin
  if not v_claims_enabled then
    return false;
  end if;

  if v_key = '' or amount_cents is null or amount_cents <= 0 then
    return false;
  end if;

  -- Already claimed on a payable invoice.
  if exists (
    select 1 from public.commission_invoice_claims as claim where claim.earning_key = v_key
  ) then
    return false;
  end if;

  if v_kind = 'reimbursement' and v_key like 'reimb:%' then
    begin
      v_submission := nullif(pg_catalog.substr(v_key, 7), '')::uuid;
    exception when others then
      return false;
    end;
    if v_submission is null then
      return false;
    end if;
    -- Must be final-approved and not already paid via expense_payments.
    return exists (
      select 1
      from public.expense_submissions as submission
      where submission.id = v_submission
        and submission.status = 'final_approved'
        and not exists (
          select 1
          from public.expense_payments as payment
          where payment.submission_id = submission.id
        )
    );
  end if;

  if v_kind in ('director_override', 'deed_fee') then
    return false;
  end if;

  -- Sales commission claims require a verified commission approval path.
  -- That first/final approval payment record is not wired here yet.
  if v_kind = 'sales_commission' and v_key like 'sales:%' then
    return false;
  end if;

  return false;
end;
$$;

create function public.issue_commission_invoice(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.app_me();
  v_invoice_id uuid := gen_random_uuid();
  v_invoice_key text;
  v_kind text;
  v_payee text;
  v_scope text;
  v_rate_status text;
  v_payment_gate text;
  v_week_start date;
  v_week_end date;
  v_subtotal bigint;
  v_payable_subtotal bigint;
  -- Always false until invoice_earning_claim_ready + approval integration verified.
  v_claims_payable boolean := false;
  v_lines jsonb;
  v_line jsonb;
  v_earning_key text;
  v_line_kind text;
  v_line_amount bigint;
  v_line_payable boolean;
  v_snapshot jsonb;
  v_claimed_keys text[] := array[]::text[];
  v_line_index integer := 0;
begin
  if v_me is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'issuing invoices is closed' using errcode = '42501';
  end if;
  if payload is null or pg_catalog.jsonb_typeof(payload) <> 'object' then
    raise exception 'invoice payload is invalid' using errcode = '22023';
  end if;

  v_invoice_key := pg_catalog.btrim(coalesce(payload ->> 'invoiceKey', ''));
  v_kind := pg_catalog.btrim(coalesce(payload ->> 'kind', ''));
  v_payee := pg_catalog.btrim(coalesce(payload ->> 'payee', ''));
  v_scope := pg_catalog.btrim(coalesce(payload ->> 'scopeLabel', ''));
  v_rate_status := pg_catalog.btrim(coalesce(payload ->> 'rateStatus', ''));
  v_payment_gate := pg_catalog.btrim(coalesce(payload ->> 'paymentGate', ''));
  v_lines := coalesce(payload -> 'lines', '[]'::jsonb);

  if v_invoice_key = '' or v_payee = '' or v_scope = '' then
    raise exception 'invoice identity fields are required' using errcode = '22023';
  end if;
  if v_kind not in ('sales_rep', 'director', 'company_deed', 'project_deed') then
    raise exception 'invoice kind is invalid' using errcode = '22023';
  end if;
  if v_rate_status not in ('confirmed', 'provisional') then
    raise exception 'invoice rate status is invalid' using errcode = '22023';
  end if;
  if v_payment_gate not in ('blocked_provisional', 'eligible_for_approval', 'not_eligible', 'preview_only') then
    raise exception 'invoice payment gate is invalid' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(v_lines) <> 'array' then
    raise exception 'invoice lines are invalid' using errcode = '22023';
  end if;

  begin
    v_week_start := nullif(payload ->> 'weekStart', '')::date;
  exception when others then
    raise exception 'invoice week start is invalid' using errcode = '22023';
  end;
  begin
    v_week_end := nullif(payload ->> 'weekEnd', '')::date;
  exception when others then
    raise exception 'invoice week end is invalid' using errcode = '22023';
  end;

  begin
    v_subtotal := nullif(payload ->> 'subtotalCents', '')::bigint;
  exception when others then
    raise exception 'invoice subtotal is invalid' using errcode = '22023';
  end;
  begin
    v_payable_subtotal := nullif(payload ->> 'payableSubtotalCents', '')::bigint;
  exception when others then
    raise exception 'invoice payable subtotal is invalid' using errcode = '22023';
  end;

  -- Validate line shape. Browser amounts are archival preview only — never used to
  -- insert payable claims. Reject malformed earning identities so bad keys cannot
  -- later collide with approval or expense payment workflows.
  for v_line in select value from pg_catalog.jsonb_array_elements(v_lines)
  loop
    v_line_index := v_line_index + 1;
    if pg_catalog.jsonb_typeof(v_line) <> 'object' then
      raise exception 'invoice line % is invalid', v_line_index using errcode = '22023';
    end if;
    v_earning_key := pg_catalog.btrim(coalesce(v_line ->> 'earningKey', ''));
    v_line_kind := pg_catalog.btrim(coalesce(v_line ->> 'kind', ''));
    if v_earning_key = '' then
      raise exception 'invoice line % requires an earning key', v_line_index using errcode = '22023';
    end if;
    if v_line_kind not in ('sales_commission', 'director_override', 'deed_fee', 'reimbursement', 'note') then
      raise exception 'invoice line % kind is invalid', v_line_index using errcode = '22023';
    end if;
    if v_line_kind = 'sales_commission' and v_earning_key not like 'sales:%' then
      raise exception 'sales earning key is invalid' using errcode = '22023';
    end if;
    if v_line_kind = 'reimbursement' and v_earning_key not like 'reimb:%' then
      raise exception 'reimbursement earning key is invalid' using errcode = '22023';
    end if;
    if v_line_kind = 'deed_fee' and v_earning_key not like 'deed:%' then
      raise exception 'deed earning key is invalid' using errcode = '22023';
    end if;
    if v_line_kind = 'director_override'
       and v_earning_key not like 'director:%'
       and v_earning_key not like 'director-deal:%' then
      raise exception 'director earning key is invalid' using errcode = '22023';
    end if;
    begin
      v_line_amount := nullif(v_line ->> 'amountCents', '')::bigint;
    exception when others then
      raise exception 'invoice line % amount is invalid', v_line_index using errcode = '22023';
    end;
    v_line_payable := coalesce((v_line ->> 'payable')::boolean, false);
    -- Browser may mark lines payable for UI preview; server refuses claims until
    -- invoice_earning_claim_ready returns true from authoritative approval/payment rows.
    if v_line_payable and public.invoice_earning_claim_ready(v_earning_key, v_line_kind, v_line_amount) then
      -- Reserved path for verified integration. Currently unreachable.
      null;
    end if;
  end loop;

  -- Preview archival only: never trust browser for claims_payable.
  v_claims_payable := false;
  v_snapshot := payload || pg_catalog.jsonb_build_object(
    'claimsPayable', false,
    'archivalMode', 'preview_only'
  );

  insert into public.commission_invoices (
    id, invoice_key, kind, payee, scope_label, rate_status, payment_gate,
    week_start, week_end, subtotal_cents, payable_subtotal_cents, claims_payable,
    snapshot, issued_by
  ) values (
    v_invoice_id, v_invoice_key, v_kind, v_payee, v_scope, v_rate_status, v_payment_gate,
    v_week_start, v_week_end, v_subtotal, v_payable_subtotal, v_claims_payable,
    v_snapshot, v_me
  );

  -- Intentionally no inserts into commission_invoice_claims until approval
  -- integration is verified. Duplicate-payment protection across invoice + expense
  -- workflows will use invoice_earning_claim_ready + unique earning_key.

  return pg_catalog.jsonb_build_object(
    'invoiceId', v_invoice_id,
    'issuedAt', (select issued.issued_at from public.commission_invoices as issued where issued.id = v_invoice_id),
    'claimsPayable', v_claims_payable,
    'claimedKeys', to_jsonb(v_claimed_keys),
    'invoice', v_snapshot
  );
end;
$$;

create function public.list_commission_invoices()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'invoice history is closed' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.issued_at desc, listed.id)
    from (
      select
        invoice.id,
        invoice.issued_at,
        pg_catalog.jsonb_build_object(
          'invoiceId', invoice.id,
          'issuedAt', invoice.issued_at,
          'claimsPayable', invoice.claims_payable,
          'claimedKeys', coalesce((
            select pg_catalog.jsonb_agg(claim.earning_key order by claim.claimed_at, claim.earning_key)
            from public.commission_invoice_claims as claim
            where claim.invoice_id = invoice.id
          ), '[]'::jsonb),
          'invoice', invoice.snapshot
        ) as row_json
      from public.commission_invoices as invoice
    ) as listed
  ), '[]'::jsonb);
end;
$$;

create function public.claimed_invoice_earning_keys()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'invoice claims are closed' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(claim.earning_key order by claim.earning_key)
    from public.commission_invoice_claims as claim
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.invoice_earning_claim_ready(text, text, bigint) from public, anon, authenticated;
revoke all on function public.issue_commission_invoice(jsonb) from public, anon;
revoke all on function public.list_commission_invoices() from public, anon;
revoke all on function public.claimed_invoice_earning_keys() from public, anon;
grant execute on function public.issue_commission_invoice(jsonb) to authenticated;
grant execute on function public.list_commission_invoices() to authenticated;
grant execute on function public.claimed_invoice_earning_keys() to authenticated;

notify pgrst, 'reload schema';
