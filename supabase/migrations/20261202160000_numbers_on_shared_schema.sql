-- Numbers deals, notes, and manifest processing on the shared operations database.
-- people.id is the internal employee UUID. person_private.employee_code is the
-- rep-visible code. They are not interchangeable.
-- Teams, memberships, roles, and permissions are the Phase 1 records.
-- employees, employee_private, and employee_roles below are read-only projections
-- of those records. They are not a second registry and clients cannot write them.
-- A Numbers employee code is stored only by link_existing_record.
-- This migration does not match people by name or email and does not copy rows
-- from another database. Historical Numbers migrations are unchanged.
-- Single login is not part of this migration.

create type public.deal_status as enum ('pending', 'paid_in_full', 'canceled');


set check_function_bodies = off;
CREATE TABLE public.app_health (
    id integer NOT NULL,
    status text NOT NULL,
    CONSTRAINT app_health_single_row CHECK ((id = 1)),
    CONSTRAINT app_health_status_ok CHECK ((status = 'ok'::text))
);

ALTER TABLE ONLY public.app_health FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE app_health; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.app_health IS 'Harmless connectivity probe. Not part of employee or financial data.';


--
-- Name: deal_deeds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deal_deeds (
    deal_id uuid NOT NULL,
    "position" integer NOT NULL,
    condition text NOT NULL,
    CONSTRAINT deal_deeds_condition_known CHECK ((condition = ANY (ARRAY['loan'::text, 'paid_off'::text]))),
    CONSTRAINT deal_deeds_position_positive CHECK (("position" >= 1))
);

ALTER TABLE ONLY public.deal_deeds FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE deal_deeds; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.deal_deeds IS 'Deed list for PAC, in listed order. loan is $1,400. paid_off is $1,200. An empty list is not zero PAC.';


--
-- Name: deal_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deal_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    deal_id uuid NOT NULL,
    body text NOT NULL,
    author_employee_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT deal_notes_body_length CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT deal_notes_body_trimmed CHECK ((body = btrim(body)))
);

ALTER TABLE ONLY public.deal_notes FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE deal_notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.deal_notes IS 'Append-only notes for one written deal. Corrections are new rows. Clients cannot edit or delete them.';


--
-- Name: COLUMN deal_notes.author_employee_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.deal_notes.author_employee_id IS 'Employee who wrote the note, derived from auth.uid(). Not a client-supplied author.';


--
-- Name: COLUMN deal_notes.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.deal_notes.created_at IS 'Server time when the note was stored. Clients cannot choose this value.';


--
-- Name: deal_pay_inputs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deal_pay_inputs (
    deal_id uuid NOT NULL,
    credit_card_preauthorization boolean,
    check_overnighted_before_friday boolean,
    rescission_cleared boolean,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.deal_pay_inputs FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE deal_pay_inputs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.deal_pay_inputs IS 'Admin-entered payment flags and rescission clearance for one written deal. Null means not entered.';


--
-- Name: deals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tour_id uuid NOT NULL,
    sale_price numeric(12,2) NOT NULL,
    confirmed_status public.deal_status DEFAULT 'pending'::public.deal_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT deals_sale_price_positive CHECK ((sale_price > (0)::numeric))
);

ALTER TABLE ONLY public.deals FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE deals; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.deals IS 'One written deal for a tour. Created from a valid sale price and 1–4 resolved employees.';


--
-- Name: COLUMN deals.sale_price; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.deals.sale_price IS 'Sale price copied from a valid source amount. An invalid later source amount does not delete the deal.';


--
-- Name: COLUMN deals.confirmed_status; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.deals.confirmed_status IS 'Office deal status. Support and admin set Pending, Paid in Full, or Canceled immediately. A deal change does not require approval.';


--
-- Name: employee_source_names; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_source_names (
    source_name text NOT NULL,
    employee_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employee_source_names_not_blank CHECK ((char_length(btrim(source_name)) > 0)),
    CONSTRAINT employee_source_names_trimmed CHECK ((source_name = btrim(source_name)))
);

ALTER TABLE ONLY public.employee_source_names FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE employee_source_names; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.employee_source_names IS 'Explicit salesman-token mappings. More than one employee for a token is ambiguous. Legal names are not consulted.';


--
-- Name: manifest_pay_deals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.manifest_pay_deals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    spreadsheet_id text NOT NULL,
    sheet_id bigint NOT NULL,
    booking_id text NOT NULL,
    show_name text NOT NULL,
    salesman_text text NOT NULL,
    show_code text NOT NULL,
    sale_price numeric(12,2) NOT NULL,
    credit_card_preauthorization boolean,
    check_overnighted_before_friday boolean,
    rescission_cleared boolean,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT manifest_pay_deals_booking_trimmed CHECK (((booking_id = btrim(booking_id)) AND (char_length(booking_id) > 0))),
    CONSTRAINT manifest_pay_deals_sale_positive CHECK ((sale_price > (0)::numeric)),
    CONSTRAINT manifest_pay_deals_show_code CHECK ((show_code = ANY (ARRAY['YES'::text, 'POP'::text, 'NQ'::text])))
);

ALTER TABLE ONLY public.manifest_pay_deals FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE manifest_pay_deals; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.manifest_pay_deals IS 'One verified manifest booking and the admin-entered pay inputs. The salesman text is not an account.';


--
-- Name: manifest_pay_deeds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.manifest_pay_deeds (
    manifest_pay_deal_id uuid NOT NULL,
    "position" integer NOT NULL,
    condition text NOT NULL,
    CONSTRAINT manifest_pay_deeds_condition_known CHECK ((condition = ANY (ARRAY['loan'::text, 'paid_off'::text]))),
    CONSTRAINT manifest_pay_deeds_position_positive CHECK (("position" >= 1))
);

ALTER TABLE ONLY public.manifest_pay_deeds FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE manifest_pay_deeds; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.manifest_pay_deeds IS 'Deed counts for one manifest booking. loan is a mortgaged deed. An empty list is not zero PAC.';


--
-- Name: shows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    source_spreadsheet_id text,
    source_sheet_id bigint,
    CONSTRAINT shows_name_not_blank CHECK ((char_length(btrim(name)) > 0)),
    CONSTRAINT shows_source_identity_pair CHECK ((((source_spreadsheet_id IS NULL) AND (source_sheet_id IS NULL)) OR ((source_spreadsheet_id IS NOT NULL) AND (source_sheet_id IS NOT NULL) AND (char_length(btrim(source_spreadsheet_id)) > 0)))),
    CONSTRAINT shows_time_order CHECK (((ends_at IS NULL) OR (starts_at IS NULL) OR (ends_at >= starts_at)))
);

ALTER TABLE ONLY public.shows FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE shows; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.shows IS 'Shows. A source show stores its spreadsheet and sheet identity. Sale amounts stay on deals.';


--
-- Name: COLUMN shows.source_spreadsheet_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.shows.source_spreadsheet_id IS 'Source spreadsheet identity. Paired with source_sheet_id. A tab rename does not change this pair.';


--
-- Name: COLUMN shows.source_sheet_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.shows.source_sheet_id IS 'Source sheet identity. Row movement inside the sheet does not change it.';


--
-- Name: tour_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tour_assignments (
    tour_id uuid NOT NULL,
    "position" integer NOT NULL,
    source_name text NOT NULL,
    employee_id uuid,
    resolution text NOT NULL,
    CONSTRAINT tour_assignments_position_positive CHECK (("position" >= 1)),
    CONSTRAINT tour_assignments_resolution_employee CHECK ((((resolution = 'resolved'::text) AND (employee_id IS NOT NULL)) OR ((resolution <> 'resolved'::text) AND (employee_id IS NULL)))),
    CONSTRAINT tour_assignments_resolution_known CHECK ((resolution = ANY (ARRAY['resolved'::text, 'missing'::text, 'ambiguous'::text, 'duplicate_token'::text, 'empty'::text])))
);

ALTER TABLE ONLY public.tour_assignments FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE tour_assignments; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tour_assignments IS 'Check-in assignments parsed from SALESMAN. Stored on the tour for buyers and non-buyers.';


--
-- Name: tour_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tour_overrides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tour_id uuid NOT NULL,
    field_name text NOT NULL,
    override_value text NOT NULL,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tour_overrides_field_not_blank CHECK ((char_length(btrim(field_name)) > 0))
);

ALTER TABLE ONLY public.tour_overrides FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE tour_overrides; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tour_overrides IS 'Room for an approved admin correction. Import does not update or delete these rows, and deal reads do not apply them yet.';


--
-- Name: tour_road_teams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tour_road_teams (
    tour_id uuid NOT NULL,
    team_id uuid NOT NULL
);

ALTER TABLE ONLY public.tour_road_teams FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE tour_road_teams; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tour_road_teams IS 'Road teams established for one tour and retained. Extra memberships added later are not inserted here.';


--
-- Name: tour_source_flags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tour_source_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_spreadsheet_id text NOT NULL,
    source_sheet_id bigint NOT NULL,
    booking_id text NOT NULL,
    source_row integer NOT NULL,
    show_code text NOT NULL,
    salesman_text text NOT NULL,
    sale_price_text text NOT NULL,
    client_given_name text DEFAULT ''::text NOT NULL,
    client_email text DEFAULT ''::text NOT NULL,
    flag_reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tour_source_flags_booking_id_not_blank CHECK ((char_length(btrim(booking_id)) > 0)),
    CONSTRAINT tour_source_flags_reason_not_blank CHECK ((char_length(btrim(flag_reason)) > 0)),
    CONSTRAINT tour_source_flags_source_row_positive CHECK ((source_row >= 1))
);

ALTER TABLE ONLY public.tour_source_flags FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE tour_source_flags; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tour_source_flags IS 'Unresolved attended source rows held for correction. These rows are not active tours.';


--
-- Name: tours; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tours (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    show_id uuid NOT NULL,
    source_spreadsheet_id text NOT NULL,
    source_sheet_id bigint NOT NULL,
    booking_id text NOT NULL,
    source_row integer NOT NULL,
    client_given_name text DEFAULT ''::text NOT NULL,
    client_family_name text DEFAULT ''::text NOT NULL,
    client_email text DEFAULT ''::text NOT NULL,
    client_cell text DEFAULT ''::text NOT NULL,
    location_text text DEFAULT ''::text NOT NULL,
    appointment_time text DEFAULT ''::text NOT NULL,
    resort_name text DEFAULT ''::text NOT NULL,
    caller_name text DEFAULT ''::text NOT NULL,
    call_center_team text DEFAULT ''::text NOT NULL,
    booking_date text DEFAULT ''::text NOT NULL,
    conf_cxl text DEFAULT ''::text NOT NULL,
    show_code text DEFAULT ''::text NOT NULL,
    attended boolean NOT NULL,
    salesman_text text DEFAULT ''::text NOT NULL,
    sale_price_text text DEFAULT ''::text NOT NULL,
    pop_nq_reason text DEFAULT ''::text NOT NULL,
    source_notes text DEFAULT ''::text NOT NULL,
    column_e text DEFAULT ''::text NOT NULL,
    assignment_hold text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tours_attended_show_code CHECK ((attended = (show_code = ANY (ARRAY['YES'::text, 'POP'::text, 'NQ'::text])))),
    CONSTRAINT tours_booking_id_not_blank CHECK ((char_length(btrim(booking_id)) > 0)),
    CONSTRAINT tours_booking_id_trimmed CHECK ((booking_id = btrim(booking_id))),
    CONSTRAINT tours_source_row_positive CHECK ((source_row >= 1)),
    CONSTRAINT tours_spreadsheet_not_blank CHECK ((char_length(btrim(source_spreadsheet_id)) > 0))
);

ALTER TABLE ONLY public.tours FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE tours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tours IS 'One active source booking. An attended row exists here only with resolved rep assignments.';


--
-- Name: COLUMN tours.call_center_team; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tours.call_center_team IS 'Manifest Team value. This is not a road-team membership and does not grant team-lead access.';


--
-- Name: COLUMN tours.conf_cxl; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tours.conf_cxl IS 'Source appointment confirmation or cancellation. It is not the office deal status.';


--
-- Name: COLUMN tours.show_code; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tours.show_code IS 'Manifest SHOW value. YES, POP, and NQ are attended and stay distinct. Other values stay as supplied.';


--
-- Name: COLUMN tours.sale_price_text; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tours.sale_price_text IS 'Source AMOUNT text. It is the sale price, not money collected.';


--
-- Name: COLUMN tours.column_e; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tours.column_e IS 'Unlabeled source column. No business meaning is assigned here.';


--
-- Name: COLUMN tours.assignment_hold; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tours.assignment_hold IS 'Set when the latest salesman text was not applied, or when the retained road team is ambiguous. Null when assignments and road teams are current.';


--
-- Name: app_health app_health_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_health
    ADD CONSTRAINT app_health_pkey PRIMARY KEY (id);


--
-- Name: deal_deeds deal_deeds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deal_deeds
    ADD CONSTRAINT deal_deeds_pkey PRIMARY KEY (deal_id, "position");


--
-- Name: deal_notes deal_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deal_notes
    ADD CONSTRAINT deal_notes_pkey PRIMARY KEY (id);


--
-- Name: deal_pay_inputs deal_pay_inputs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deal_pay_inputs
    ADD CONSTRAINT deal_pay_inputs_pkey PRIMARY KEY (deal_id);


--
-- Name: deals deals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_pkey PRIMARY KEY (id);


--
-- Name: deals deals_tour_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_tour_id_key UNIQUE (tour_id);


--
-- Name: employee_source_names employee_source_names_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_source_names
    ADD CONSTRAINT employee_source_names_pkey PRIMARY KEY (source_name, employee_id);


--
-- Name: manifest_pay_deals manifest_pay_deals_identity; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.manifest_pay_deals
    ADD CONSTRAINT manifest_pay_deals_identity UNIQUE (spreadsheet_id, sheet_id, booking_id);


--
-- Name: manifest_pay_deals manifest_pay_deals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.manifest_pay_deals
    ADD CONSTRAINT manifest_pay_deals_pkey PRIMARY KEY (id);


--
-- Name: manifest_pay_deeds manifest_pay_deeds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.manifest_pay_deeds
    ADD CONSTRAINT manifest_pay_deeds_pkey PRIMARY KEY (manifest_pay_deal_id, "position");


--
-- Name: shows shows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shows
    ADD CONSTRAINT shows_pkey PRIMARY KEY (id);


--
-- Name: tour_assignments tour_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_assignments
    ADD CONSTRAINT tour_assignments_pkey PRIMARY KEY (tour_id, "position");


--
-- Name: tour_overrides tour_overrides_field_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_overrides
    ADD CONSTRAINT tour_overrides_field_key UNIQUE (tour_id, field_name);


--
-- Name: tour_overrides tour_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_overrides
    ADD CONSTRAINT tour_overrides_pkey PRIMARY KEY (id);


--
-- Name: tour_road_teams tour_road_teams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_road_teams
    ADD CONSTRAINT tour_road_teams_pkey PRIMARY KEY (tour_id, team_id);


--
-- Name: tour_source_flags tour_source_flags_identity_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_source_flags
    ADD CONSTRAINT tour_source_flags_identity_key UNIQUE (source_spreadsheet_id, source_sheet_id, booking_id);


--
-- Name: tour_source_flags tour_source_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_source_flags
    ADD CONSTRAINT tour_source_flags_pkey PRIMARY KEY (id);


--
-- Name: tours tours_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tours
    ADD CONSTRAINT tours_pkey PRIMARY KEY (id);


--
-- Name: tours tours_source_identity_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tours
    ADD CONSTRAINT tours_source_identity_key UNIQUE (source_spreadsheet_id, source_sheet_id, booking_id);


--
-- Name: deal_notes_deal_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deal_notes_deal_created_idx ON public.deal_notes USING btree (deal_id, created_at, id);


--
-- Name: shows_source_identity_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX shows_source_identity_key ON public.shows USING btree (source_spreadsheet_id, source_sheet_id) WHERE (source_spreadsheet_id IS NOT NULL);


--
-- Name: shows_starts_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shows_starts_at_idx ON public.shows USING btree (starts_at);


--
-- Name: tour_assignments_employee_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tour_assignments_employee_id_idx ON public.tour_assignments USING btree (employee_id);


--
-- Name: tour_road_teams_team_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tour_road_teams_team_id_idx ON public.tour_road_teams USING btree (team_id);


--
-- Name: tours_show_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tours_show_id_idx ON public.tours USING btree (show_id);


--
-- Name: deal_notes deal_notes_protect; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: deals deals_require_assignees; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: deals deals_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: shows shows_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: tour_assignments tour_assignments_keep_deal_reps; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: tour_assignments tour_assignments_require_resolved_reps; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: tour_road_teams tour_road_teams_snapshot_members; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: tour_source_flags tour_source_flags_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: tours tours_require_resolved_reps; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: tours tours_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--



--
-- Name: deal_deeds deal_deeds_deal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deal_deeds
    ADD CONSTRAINT deal_deeds_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE CASCADE;


--
-- Name: deal_notes deal_notes_author_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deal_notes
    ADD CONSTRAINT deal_notes_author_employee_id_fkey FOREIGN KEY (author_employee_id) REFERENCES public.people(id) ON DELETE RESTRICT;


--
-- Name: deal_notes deal_notes_deal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deal_notes
    ADD CONSTRAINT deal_notes_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE CASCADE;


--
-- Name: deal_pay_inputs deal_pay_inputs_deal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deal_pay_inputs
    ADD CONSTRAINT deal_pay_inputs_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE CASCADE;


--
-- Name: deals deals_tour_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_tour_id_fkey FOREIGN KEY (tour_id) REFERENCES public.tours(id) ON DELETE CASCADE;


--
-- Name: employee_source_names employee_source_names_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_source_names
    ADD CONSTRAINT employee_source_names_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.people(id) ON DELETE CASCADE;


--
-- Name: manifest_pay_deeds manifest_pay_deeds_manifest_pay_deal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.manifest_pay_deeds
    ADD CONSTRAINT manifest_pay_deeds_manifest_pay_deal_id_fkey FOREIGN KEY (manifest_pay_deal_id) REFERENCES public.manifest_pay_deals(id) ON DELETE CASCADE;


--
-- Name: tour_assignments tour_assignments_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_assignments
    ADD CONSTRAINT tour_assignments_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.people(id) ON DELETE RESTRICT;


--
-- Name: tour_assignments tour_assignments_tour_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_assignments
    ADD CONSTRAINT tour_assignments_tour_id_fkey FOREIGN KEY (tour_id) REFERENCES public.tours(id) ON DELETE CASCADE;


--
-- Name: tour_overrides tour_overrides_tour_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_overrides
    ADD CONSTRAINT tour_overrides_tour_id_fkey FOREIGN KEY (tour_id) REFERENCES public.tours(id) ON DELETE CASCADE;


--
-- Name: tour_road_teams tour_road_teams_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_road_teams
    ADD CONSTRAINT tour_road_teams_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE RESTRICT;


--
-- Name: tour_road_teams tour_road_teams_tour_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_road_teams
    ADD CONSTRAINT tour_road_teams_tour_id_fkey FOREIGN KEY (tour_id) REFERENCES public.tours(id) ON DELETE CASCADE;


--
-- Name: tours tours_show_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tours
    ADD CONSTRAINT tours_show_id_fkey FOREIGN KEY (show_id) REFERENCES public.shows(id) ON DELETE CASCADE;


--
-- Name: app_health; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.app_health ENABLE ROW LEVEL SECURITY;

--
-- Name: app_health app_health_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_health_select ON public.app_health FOR SELECT TO anon, authenticated USING (true);


--
-- Name: deal_deeds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.deal_deeds ENABLE ROW LEVEL SECURITY;

--
-- Name: deal_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.deal_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: deal_pay_inputs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.deal_pay_inputs ENABLE ROW LEVEL SECURITY;

--
-- Name: deals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.deals ENABLE ROW LEVEL SECURITY;

--
-- Name: employee_source_names; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.employee_source_names ENABLE ROW LEVEL SECURITY;

--
-- Name: manifest_pay_deals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.manifest_pay_deals ENABLE ROW LEVEL SECURITY;

--
-- Name: manifest_pay_deeds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.manifest_pay_deeds ENABLE ROW LEVEL SECURITY;

--
-- Name: shows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shows ENABLE ROW LEVEL SECURITY;

--
-- Name: tour_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tour_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: tour_overrides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tour_overrides ENABLE ROW LEVEL SECURITY;

--
-- Name: tour_road_teams; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tour_road_teams ENABLE ROW LEVEL SECURITY;

--
-- Name: tour_source_flags; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tour_source_flags ENABLE ROW LEVEL SECURITY;

--
-- Name: tours; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tours ENABLE ROW LEVEL SECURITY;



create view public.employees with (security_barrier) as
select
  person.id,
  private.employee_code as employee_id,
  person.created_at,
  person.updated_at
from public.people as person
join public.person_private as private on private.person_id = person.id
where private.employee_code is not null;

comment on view public.employees is
  'Read-only projection of people who have an explicit Numbers employee code. people.id stays the internal id. employee_id is that code.';

create view public.employee_private with (security_barrier) as
select
  person.id as employee_id,
  person.user_id as auth_user_id,
  private.given_name,
  private.family_name,
  person.created_at,
  person.updated_at
from public.people as person
left join public.person_private as private on private.person_id = person.id;

comment on view public.employee_private is
  'Auth link and legal names for every person. A missing employee code does not remove an admin or support account. Names are not a directory.';

create view public.employee_roles with (security_barrier) as
select
  held.person_id as employee_id,
  held.role,
  held.assigned_at
from public.person_roles as held;

comment on view public.employee_roles is
  'Roles already stored in person_roles. final_approver is present only when that role was assigned.';

revoke all on table public.employees, public.employee_private, public.employee_roles
from public, anon, authenticated;

create function public.numbers_retained_team_access(target_tour uuid, target_person uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.retained_member_assignments as retained
    join public.retained_team_snapshots as snapshot
      on snapshot.id = retained.snapshot_id
    join public.tour_road_teams as stored
      on stored.tour_id = snapshot.subject_id
     and stored.team_id = snapshot.team_id
    where snapshot.subject_type = 'tour'
      and snapshot.subject_id = target_tour
      and retained.person_id = target_person
  )
  or (
    not exists (
      select 1
      from public.retained_team_snapshots as snap
      where snap.subject_type = 'tour'
        and snap.subject_id = target_tour
    )
    and exists (
      select 1
      from public.tour_road_teams as stored
      join public.team_memberships as membership
        on membership.team_id = stored.team_id
       and membership.person_id = target_person
      where stored.tour_id = target_tour
    )
  )
$$;

comment on function public.numbers_retained_team_access(uuid, uuid) is
  'Team-lead access for one tour. Uses the membership retained when the road team was stored, and only while that road team is still on the tour.';

revoke all on function public.numbers_retained_team_access(uuid, uuid) from public, anon, authenticated;

create function public.retain_tour_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.retain_team_snapshot(new.team_id, 'tour', new.tour_id);
  return new;
end;
$$;

comment on function public.retain_tour_team() is
  'First insert of a road team copies current members into the shared snapshot. Later inserts do not add people.';

revoke all on function public.retain_tour_team() from public, anon, authenticated;

create function public.tg_source_name_requires_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.identity_links as link
    where link.person_id = new.employee_id
  ) then
    raise exception 'a salesman mapping requires an explicit identity link'
      using errcode = '23503';
  end if;
  return new;
end;
$$;

revoke all on function public.tg_source_name_requires_link() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.current_employee()
 RETURNS TABLE(id uuid, employee_id text, given_name text, family_name text, roles app_role[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    e.id,
    e.employee_id,
    p.given_name,
    p.family_name,
    coalesce(
      (
        select pg_catalog.array_agg(r.role order by r.role)
        from public.employee_roles as r
        where r.employee_id = e.id
      ),
      '{}'::public.app_role[]
    ) as roles
  from public.employee_private as p
  join public.employees as e on e.id = p.employee_id
  where (select auth.uid()) is not null
    and p.auth_user_id = (select auth.uid())
$function$;

CREATE OR REPLACE FUNCTION public.employee_directory()
 RETURNS TABLE(employee_id text, given_name text, family_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller_roles as (
    select r.role
    from public.employee_private as me
    join public.employee_roles as r on r.employee_id = me.employee_id
    where (select auth.uid()) is not null
      and me.auth_user_id = (select auth.uid())
  )
  select
    e.employee_id,
    case
      when exists (
        select 1 from caller_roles
        where caller_roles.role = 'admin'::public.app_role
      ) then p.given_name
      else null
    end as given_name,
    case
      when exists (
        select 1 from caller_roles
        where caller_roles.role = 'admin'::public.app_role
      ) then p.family_name
      else null
    end as family_name
  from public.employees as e
  join public.employee_private as p on p.employee_id = e.id
  where exists (
    select 1
    from caller_roles
    where caller_roles.role in (
      'rep'::public.app_role,
      'team_lead'::public.app_role,
      'admin'::public.app_role
    )
  )
  order by e.employee_id
$function$;

CREATE OR REPLACE FUNCTION public.apply_tour_import(payload jsonb)
 RETURNS TABLE(booking_id text, outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_spreadsheet text;
  v_sheet bigint;
  v_title text;
  v_show_id uuid;
  v_item jsonb;
  v_booking text;
  v_row_text text;
  v_row integer;
  v_tour_id uuid;
  v_existing_deal boolean;
  v_price numeric;
  v_attended boolean;
  v_show_code text;
  v_salesman text;
  v_sale_text text;
  v_token_count integer;
  v_unresolved integer;
  v_distinct_reps integer;
  v_resolved boolean;
  v_deal_ready boolean;
  v_duplicate_ids text[];
  v_hold text;
  v_team_state text;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'tour import payload must be an object'
      using errcode = '22023';
  end if;

  v_spreadsheet := btrim(coalesce(payload ->> 'spreadsheetId', ''));
  if coalesce(payload ->> 'sheetId', '') !~ '^[0-9]+$' then
    raise exception 'tour import sheet id is invalid'
      using errcode = '22023';
  end if;
  v_sheet := (payload ->> 'sheetId')::bigint;
  v_title := btrim(coalesce(payload ->> 'tabTitle', ''));
  if v_spreadsheet = '' or v_title = '' then
    raise exception 'tour import source identity is incomplete'
      using errcode = '22023';
  end if;
  if jsonb_typeof(payload -> 'records') <> 'array' then
    raise exception 'tour import records must be an array'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(duplicate_booking.booking_id), '{}'::text[])
  into v_duplicate_ids
  from (
    select btrim(item ->> 'bookingId') as booking_id
    from jsonb_array_elements(payload -> 'records') as item
    where jsonb_typeof(item) = 'object'
      and btrim(coalesce(item ->> 'bookingId', '')) <> ''
    group by 1
    having count(*) > 1
  ) as duplicate_booking;

  select show.id
  into v_show_id
  from public.shows as show
  where show.source_spreadsheet_id = v_spreadsheet
    and show.source_sheet_id = v_sheet;

  if v_show_id is null then
    insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
    values (v_title, v_spreadsheet, v_sheet)
    returning id into v_show_id;
  else
    update public.shows
    set name = v_title
    where id = v_show_id;
  end if;

  for v_item in
    select item.value
    from jsonb_array_elements(payload -> 'records') as item(value)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      return query select ''::text, 'rejected_invalid'::text;
      continue;
    end if;

    v_booking := btrim(coalesce(v_item ->> 'bookingId', ''));
    if v_booking = '' then
      return query select ''::text, 'rejected_blank'::text;
      continue;
    end if;

    if v_booking = any (v_duplicate_ids) then
      return query select v_booking, 'rejected_duplicate'::text;
      continue;
    end if;

    v_row_text := btrim(coalesce(v_item ->> 'sourceRow', ''));
    if v_row_text !~ '^[1-9][0-9]{0,6}$' then
      return query select v_booking, 'rejected_invalid'::text;
      continue;
    end if;
    v_row := v_row_text::integer;

    v_show_code := btrim(coalesce(v_item ->> 'showCode', ''));
    v_attended := v_show_code in ('YES', 'POP', 'NQ');
    v_salesman := btrim(coalesce(v_item ->> 'salesman', ''));
    v_sale_text := btrim(coalesce(v_item ->> 'salePrice', ''));
    v_price := public.sale_price_amount(v_sale_text);

    select tour.id
    into v_tour_id
    from public.tours as tour
    where tour.source_spreadsheet_id = v_spreadsheet
      and tour.source_sheet_id = v_sheet
      and tour.booking_id = v_booking;

    select
      count(*)::integer,
      count(*) filter (where resolved.resolution <> 'resolved')::integer,
      count(distinct resolved.employee_id) filter (
        where resolved.resolution = 'resolved'
      )::integer
    into v_token_count, v_unresolved, v_distinct_reps
    from public.preview_tour_assignments(v_salesman) as resolved;

    v_resolved := v_token_count > 0
      and coalesce(v_unresolved, 0) = 0
      and coalesce(v_distinct_reps, 0) >= 1;
    v_deal_ready := v_resolved and coalesce(v_distinct_reps, 0) <= 4;
    v_hold := public.assignment_hold_reason(v_attended, v_salesman);

    if v_attended and not v_resolved then
      perform public.upsert_tour_source_flag(
        v_spreadsheet,
        v_sheet,
        v_booking,
        v_row,
        v_show_code,
        v_salesman,
        v_sale_text,
        btrim(coalesce(v_item ->> 'firstName', '')),
        btrim(coalesce(v_item ->> 'email', '')),
        case
          when v_tour_id is null then v_hold
          else 'source_not_applied ' || v_hold
        end
      );

      if v_tour_id is not null then
        update public.tours as tour
        set
          source_row = v_row,
          client_given_name = btrim(coalesce(v_item ->> 'firstName', '')),
          client_family_name = btrim(coalesce(v_item ->> 'lastName', '')),
          client_email = btrim(coalesce(v_item ->> 'email', '')),
          client_cell = btrim(coalesce(v_item ->> 'cell', '')),
          location_text = btrim(coalesce(v_item ->> 'location', '')),
          appointment_time = btrim(coalesce(v_item ->> 'time', '')),
          resort_name = btrim(coalesce(v_item ->> 'resortName', '')),
          caller_name = btrim(coalesce(v_item ->> 'callerName', '')),
          call_center_team = btrim(coalesce(v_item ->> 'callCenterTeam', '')),
          booking_date = btrim(coalesce(v_item ->> 'bookingDate', '')),
          conf_cxl = btrim(coalesce(v_item ->> 'confCxl', '')),
          salesman_text = v_salesman,
          sale_price_text = v_sale_text,
          pop_nq_reason = btrim(coalesce(v_item ->> 'popNqReason', '')),
          source_notes = btrim(coalesce(v_item ->> 'notes', '')),
          column_e = btrim(coalesce(v_item ->> 'columnE', '')),
          show_code = case when tour.attended then v_show_code else tour.show_code end,
          attended = tour.attended,
          assignment_hold = 'source_not_applied ' || v_hold
        where tour.id = v_tour_id;
      end if;

      return query select v_booking, 'flagged'::text;
      continue;
    end if;

    if v_tour_id is null then
      insert into public.tours (
        show_id,
        source_spreadsheet_id,
        source_sheet_id,
        booking_id,
        source_row,
        client_given_name,
        client_family_name,
        client_email,
        client_cell,
        location_text,
        appointment_time,
        resort_name,
        caller_name,
        call_center_team,
        booking_date,
        conf_cxl,
        show_code,
        attended,
        salesman_text,
        sale_price_text,
        pop_nq_reason,
        source_notes,
        column_e
      )
      values (
        v_show_id,
        v_spreadsheet,
        v_sheet,
        v_booking,
        v_row,
        btrim(coalesce(v_item ->> 'firstName', '')),
        btrim(coalesce(v_item ->> 'lastName', '')),
        btrim(coalesce(v_item ->> 'email', '')),
        btrim(coalesce(v_item ->> 'cell', '')),
        btrim(coalesce(v_item ->> 'location', '')),
        btrim(coalesce(v_item ->> 'time', '')),
        btrim(coalesce(v_item ->> 'resortName', '')),
        btrim(coalesce(v_item ->> 'callerName', '')),
        btrim(coalesce(v_item ->> 'callCenterTeam', '')),
        btrim(coalesce(v_item ->> 'bookingDate', '')),
        btrim(coalesce(v_item ->> 'confCxl', '')),
        v_show_code,
        v_attended,
        v_salesman,
        v_sale_text,
        btrim(coalesce(v_item ->> 'popNqReason', '')),
        btrim(coalesce(v_item ->> 'notes', '')),
        btrim(coalesce(v_item ->> 'columnE', ''))
      )
      returning id into v_tour_id;
    else
      update public.tours as tour
      set
        show_id = v_show_id,
        source_row = v_row,
        client_given_name = btrim(coalesce(v_item ->> 'firstName', '')),
        client_family_name = btrim(coalesce(v_item ->> 'lastName', '')),
        client_email = btrim(coalesce(v_item ->> 'email', '')),
        client_cell = btrim(coalesce(v_item ->> 'cell', '')),
        location_text = btrim(coalesce(v_item ->> 'location', '')),
        appointment_time = btrim(coalesce(v_item ->> 'time', '')),
        resort_name = btrim(coalesce(v_item ->> 'resortName', '')),
        caller_name = btrim(coalesce(v_item ->> 'callerName', '')),
        call_center_team = btrim(coalesce(v_item ->> 'callCenterTeam', '')),
        booking_date = btrim(coalesce(v_item ->> 'bookingDate', '')),
        conf_cxl = btrim(coalesce(v_item ->> 'confCxl', '')),
        show_code = v_show_code,
        attended = v_attended,
        salesman_text = v_salesman,
        sale_price_text = v_sale_text,
        pop_nq_reason = btrim(coalesce(v_item ->> 'popNqReason', '')),
        source_notes = btrim(coalesce(v_item ->> 'notes', '')),
        column_e = btrim(coalesce(v_item ->> 'columnE', ''))
      where tour.id = v_tour_id;
    end if;

    select exists (
      select 1
      from public.deals as deal
      where deal.tour_id = v_tour_id
    )
    into v_existing_deal;

    if v_existing_deal and not v_deal_ready then
      update public.tours
      set assignment_hold = 'source_not_applied ' || v_hold
      where id = v_tour_id;
    elsif v_resolved then
      delete from public.tour_assignments
      where tour_id = v_tour_id;

      insert into public.tour_assignments (
        tour_id,
        position,
        source_name,
        employee_id,
        resolution
      )
      select
        v_tour_id,
        resolved.token_position,
        resolved.source_name,
        resolved.employee_id,
        resolved.resolution
      from public.preview_tour_assignments(v_salesman) as resolved;

      v_team_state := public.sync_tour_road_teams(v_tour_id);
      update public.tours
      set assignment_hold = case
        when not v_deal_ready then 'more_than_four'
        when v_team_state in ('ambiguous', 'cleared') then 'ambiguous_road_team'
        else null
      end
      where id = v_tour_id;

      delete from public.tour_source_flags as flagged
      where flagged.source_spreadsheet_id = v_spreadsheet
        and flagged.source_sheet_id = v_sheet
        and flagged.booking_id = v_booking;

      if v_price is not null and v_deal_ready and not v_existing_deal then
        insert into public.deals (tour_id, sale_price)
        values (v_tour_id, v_price);
      elsif v_price is not null and v_deal_ready and v_existing_deal then
        update public.deals
        set sale_price = v_price
        where tour_id = v_tour_id;
      end if;
    else
      delete from public.tour_assignments
      where tour_id = v_tour_id;

      insert into public.tour_assignments (
        tour_id,
        position,
        source_name,
        employee_id,
        resolution
      )
      select
        v_tour_id,
        resolved.token_position,
        resolved.source_name,
        resolved.employee_id,
        resolved.resolution
      from public.preview_tour_assignments(v_salesman) as resolved;

      update public.tours
      set assignment_hold = case
        when v_token_count = 0 then null
        else v_hold
      end
      where id = v_tour_id;
    end if;

    return query select v_booking, 'applied'::text;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sale_price_amount(source_text text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  trimmed text := btrim(coalesce(source_text, ''));
  normalized text;
  amount numeric;
begin
  if trimmed !~ '^\$?([0-9]{1,3}(,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?$' then
    return null;
  end if;

  normalized := replace(ltrim(trimmed, '$'), ',', '');
  amount := normalized::numeric;
  if amount <= 0 then
    return null;
  end if;

  return amount;
end;
$function$;

CREATE OR REPLACE FUNCTION public.salesman_tokens(source_text text)
 RETURNS TABLE(token_position integer, source_name text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select split.ord::integer, btrim(split.part)
  from regexp_split_to_table(coalesce(source_text, ''), '[/\\&]') with ordinality as split(part, ord)
  where btrim(coalesce(source_text, '')) <> ''
$function$;

CREATE OR REPLACE FUNCTION public.preview_tour_assignments(source_salesman text)
 RETURNS TABLE(token_position integer, source_name text, employee_id uuid, resolution text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with tokens as (
    select
      token.token_position,
      token.source_name,
      count(*) filter (where token.source_name <> '')
        over (partition by token.source_name) as name_count
    from public.salesman_tokens(source_salesman) as token
  ),
  classified as (
    select
      tokens.token_position,
      tokens.source_name,
      tokens.name_count,
      (
        select count(*)
        from public.employee_source_names as mapping
        where mapping.source_name = tokens.source_name
      ) as mapping_count
    from tokens
  )
  select
    classified.token_position,
    classified.source_name,
    case
      when classified.source_name <> ''
        and classified.name_count = 1
        and classified.mapping_count = 1
      then (
        select mapping.employee_id
        from public.employee_source_names as mapping
        where mapping.source_name = classified.source_name
      )
      else null
    end as employee_id,
    case
      when classified.source_name = '' then 'empty'
      when classified.name_count > 1 then 'duplicate_token'
      when classified.mapping_count = 0 then 'missing'
      when classified.mapping_count = 1 then 'resolved'
      else 'ambiguous'
    end as resolution
  from classified
  order by classified.token_position
$function$;

CREATE OR REPLACE FUNCTION public.assignment_hold_reason(source_attended boolean, source_salesman text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (
      select string_agg(reason.issue, ' ' order by reason.sort_order)
      from (
        select 'empty_token'::text as issue, 1 as sort_order
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'empty'
        )
        union all
        select 'duplicate_token', 2
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'duplicate_token'
        )
        union all
        select 'missing_mapping', 3
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'missing'
        )
        union all
        select 'ambiguous_mapping', 4
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'ambiguous'
        )
        union all
        select 'more_than_four', 5
        where exists (
          select 1
          from (
            select
              count(*) filter (where row.resolution <> 'resolved') as unresolved_count,
              count(distinct row.employee_id) filter (where row.resolution = 'resolved') as rep_count
            from public.preview_tour_assignments(source_salesman) as row
          ) as counts
          where counts.unresolved_count = 0
            and counts.rep_count > 4
        )
      ) as reason
    ),
    case
      when source_attended then 'attended_unassigned'
      else 'unassigned'
    end
  )
$function$;

CREATE OR REPLACE FUNCTION public.reject_unassigned_attended_tour()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  affected_tour uuid;
  is_attended boolean;
  rep_count integer;
  unresolved_count integer;
begin
  if tg_table_name = 'tours' then
    affected_tour := coalesce(new.id, old.id);
  else
    affected_tour := coalesce(new.tour_id, old.tour_id);
  end if;

  select tour.attended
  into is_attended
  from public.tours as tour
  where tour.id = affected_tour;

  if not coalesce(is_attended, false) then
    return null;
  end if;

  if public.verified_manifest_tour(affected_tour) then
    return null;
  end if;

  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = affected_tour;

  if unresolved_count <> 0 or rep_count < 1 then
    raise exception 'an attended tour requires resolved rep assignments'
      using errcode = '23514';
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sync_tour_road_teams(affected_tour uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  assignee_count integer;
  common_count integer;
  stored_count integer;
begin
  select count(*)
  into stored_count
  from public.tour_road_teams as stored
  where stored.tour_id = affected_tour;

  if stored_count > 0 then
    delete from public.tour_road_teams as stored
    where stored.tour_id = affected_tour
      and not exists (
        select 1
        from public.tour_assignments as assigned
        join public.team_memberships as membership
          on membership.person_id = assigned.employee_id
          and membership.team_id = stored.team_id
        where assigned.tour_id = affected_tour
          and assigned.resolution = 'resolved'
      );

    if exists (
      select 1
      from public.tour_road_teams as stored
      where stored.tour_id = affected_tour
    ) then
      return 'retained';
    end if;

    return 'cleared';
  end if;

  select count(distinct assigned.employee_id)
  into assignee_count
  from public.tour_assignments as assigned
  where assigned.tour_id = affected_tour
    and assigned.resolution = 'resolved';

  select count(*)
  into common_count
  from (
    select membership.team_id
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.person_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
    group by membership.team_id
    having count(distinct assigned.employee_id) = assignee_count
  ) as common_team;

  if common_count = 1 then
    insert into public.tour_road_teams (tour_id, team_id)
    select affected_tour, membership.team_id
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.person_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
    group by membership.team_id
    having count(distinct assigned.employee_id) = assignee_count;
    return 'established';
  end if;

  if assignee_count > 0 and not exists (
    select 1
    from public.tour_assignments as assigned
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
      and (
        select count(*)
        from public.team_memberships as membership
        where membership.person_id = assigned.employee_id
      ) <> 1
  ) then
    insert into public.tour_road_teams (tour_id, team_id)
    select distinct affected_tour, membership.team_id
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.person_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved';
    return 'established';
  end if;

  if exists (
    select 1
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.person_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
  ) then
    return 'ambiguous';
  end if;

  return 'unteamed';
end;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_tour_source_flag(p_spreadsheet text, p_sheet bigint, p_booking text, p_row integer, p_show_code text, p_salesman text, p_sale_price text, p_given_name text, p_email text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.tour_source_flags (
    source_spreadsheet_id,
    source_sheet_id,
    booking_id,
    source_row,
    show_code,
    salesman_text,
    sale_price_text,
    client_given_name,
    client_email,
    flag_reason
  )
  values (
    p_spreadsheet,
    p_sheet,
    p_booking,
    p_row,
    p_show_code,
    p_salesman,
    p_sale_price,
    p_given_name,
    p_email,
    p_reason
  )
  on conflict on constraint tour_source_flags_identity_key
  do update set
    source_row = excluded.source_row,
    show_code = excluded.show_code,
    salesman_text = excluded.salesman_text,
    sale_price_text = excluded.sale_price_text,
    client_given_name = excluded.client_given_name,
    client_email = excluded.client_email,
    flag_reason = excluded.flag_reason;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reject_deal_without_assignees()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rep_count integer;
  unresolved_count integer;
begin
  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = new.tour_id;

  if public.verified_manifest_tour(new.tour_id) then
    if rep_count > 4 then
      raise exception 'a written deal requires 1 to 4 resolved employees'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if unresolved_count <> 0 or rep_count < 1 or rep_count > 4 then
    raise exception 'a written deal requires 1 to 4 resolved employees'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reject_broken_deal_assignments()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  affected_tour uuid;
  rep_count integer;
  unresolved_count integer;
begin
  affected_tour := coalesce(new.tour_id, old.tour_id);
  if not exists (
    select 1
    from public.deals as deal
    where deal.tour_id = affected_tour
  ) then
    return null;
  end if;

  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = affected_tour;

  if public.verified_manifest_tour(affected_tour) then
    if rep_count > 4 then
      raise exception 'a written deal requires 1 to 4 resolved employees'
        using errcode = '23514';
    end if;
    return null;
  end if;

  if unresolved_count <> 0 or rep_count < 1 or rep_count > 4 then
    raise exception 'a written deal requires 1 to 4 resolved employees'
      using errcode = '23514';
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.deal_list(required_role app_role, scope text)
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, client_given_name text, client_family_name text, client_email text, client_cell text, sale_price text, confirmed_status text, appointment_conf_cxl text, call_center_team text, road_teams text, assignee_ids text, assignee_names text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as (
    select person.employee_id
    from public.employee_private as person
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.employee_roles as role_row
        where role_row.employee_id = person.employee_id
          and (
            role_row.role = required_role
            or (
              required_role = 'rep'::public.app_role
              and role_row.role = 'team_lead'::public.app_role
            )
          )
      )
  )
  select
    deal.id as deal_id,
    tour.booking_id,
    show.name as show_name,
    tour.show_code,
    tour.client_given_name,
    tour.client_family_name,
    tour.client_email,
    tour.client_cell,
    btrim(pg_catalog.to_char(deal.sale_price, '999999990.00')) as sale_price,
    deal.confirmed_status::text as confirmed_status,
    tour.conf_cxl as appointment_conf_cxl,
    tour.call_center_team,
    coalesce((
      select string_agg(team.name, ', ' order by team.name)
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '') as road_teams,
    coalesce((
      select string_agg(employee.employee_id, ', ' order by assigned.position)
      from public.tour_assignments as assigned
      join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and assigned.resolution = 'resolved'
    ), '') as assignee_ids,
    case
      when required_role = 'admin'::public.app_role then coalesce((
        select string_agg(
          employee.employee_id || ' ' || person.given_name || ' ' || person.family_name,
          ', ' order by assigned.position
        )
        from public.tour_assignments as assigned
        join public.employees as employee on employee.id = assigned.employee_id
        join public.employee_private as person on person.employee_id = employee.id
        where assigned.tour_id = tour.id
          and assigned.resolution = 'resolved'
      ), '')
      else null
    end as assignee_names
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  join caller on true
  where case scope
    when 'mine' then exists (
      select 1
      from public.tour_assignments as assigned
      join caller as me on me.employee_id = assigned.employee_id
      where assigned.tour_id = tour.id
        and assigned.resolution = 'resolved'
    )
    when 'team' then public.numbers_retained_team_access(tour.id, (select me.employee_id from caller as me))
    when 'all' then true
    else false
  end
  order by show.name, tour.booking_id
$function$;

CREATE OR REPLACE FUNCTION public.my_deals()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, client_given_name text, client_family_name text, client_email text, client_cell text, sale_price text, confirmed_status text, appointment_conf_cxl text, call_center_team text, road_teams text, assignee_ids text, assignee_names text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    deal_id,
    booking_id,
    show_name,
    show_code,
    client_given_name,
    client_family_name,
    client_email,
    client_cell,
    sale_price,
    confirmed_status,
    appointment_conf_cxl,
    call_center_team,
    road_teams,
    assignee_ids,
    assignee_names
  from public.deal_list('rep'::public.app_role, 'mine')
$function$;

CREATE OR REPLACE FUNCTION public.team_deals()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, client_given_name text, client_family_name text, client_email text, client_cell text, sale_price text, confirmed_status text, appointment_conf_cxl text, call_center_team text, road_teams text, assignee_ids text, assignee_names text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    deal_id,
    booking_id,
    show_name,
    show_code,
    client_given_name,
    client_family_name,
    client_email,
    client_cell,
    sale_price,
    confirmed_status,
    appointment_conf_cxl,
    call_center_team,
    road_teams,
    assignee_ids,
    assignee_names
  from public.deal_list('team_lead'::public.app_role, 'team')
$function$;

CREATE OR REPLACE FUNCTION public.deal_note_allowed(target_deal uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.employee_private as person
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.deals as deal
        where deal.id = target_deal
      )
      and (
        exists (
          select 1
          from public.employee_roles as role_row
          where role_row.employee_id = person.employee_id
            and role_row.role in ('support'::public.app_role, 'admin'::public.app_role)
        )
        or exists (
          select 1
          from public.employee_roles as role_row
          join public.deals as deal on deal.id = target_deal
          join public.tour_assignments as assigned
            on assigned.tour_id = deal.tour_id
           and assigned.employee_id = person.employee_id
           and assigned.resolution = 'resolved'
          where role_row.employee_id = person.employee_id
            and role_row.role in ('rep'::public.app_role, 'team_lead'::public.app_role)
        )
        or exists (
          select 1
          from public.employee_roles as role_row
          join public.deals as deal on deal.id = target_deal
          where role_row.employee_id = person.employee_id
            and role_row.role = 'team_lead'::public.app_role
            and public.numbers_retained_team_access(deal.tour_id, person.employee_id)
        )
      )
  )
$function$;

CREATE OR REPLACE FUNCTION public.protect_deal_note()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  signed_in uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'deal notes are permanent'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    if (select auth.uid()) is not null then
      raise exception 'deal notes are permanent'
        using errcode = '42501';
    end if;
    return old;
  end if;

  new.created_at := pg_catalog.clock_timestamp();
  new.body := pg_catalog.btrim(coalesce(new.body, ''));

  if (select auth.uid()) is not null then
    select person.employee_id
    into signed_in
    from public.employee_private as person
    where person.auth_user_id = (select auth.uid());

    if new.author_employee_id is distinct from signed_in then
      raise exception 'deal note authors are server-managed'
        using errcode = '42501';
    end if;
  end if;

  if char_length(new.body) < 1 or char_length(new.body) > 2000 then
    raise exception 'deal note text must be 1 to 2000 characters'
      using errcode = '22023';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.note_deals()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, confirmed_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    deal.id as deal_id,
    tour.booking_id,
    show.name as show_name,
    deal.confirmed_status::text as confirmed_status
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  where public.deal_note_allowed(deal.id)
  order by show.name, tour.booking_id
$function$;

CREATE OR REPLACE FUNCTION public.deal_notes(target_deal uuid)
 RETURNS TABLE(note_id uuid, deal_id uuid, note_text text, created_at timestamp with time zone, author_employee_id text, author_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.deal_note_allowed(target_deal) then
    raise exception 'deal notes are not available for this account'
      using errcode = '42501';
  end if;

  return query
  select
    note.id as note_id,
    note.deal_id,
    note.body as note_text,
    note.created_at,
    employee.employee_id as author_employee_id,
    case
      when exists (
        select 1
        from public.employee_private as caller
        join public.employee_roles as role_row on role_row.employee_id = caller.employee_id
        where caller.auth_user_id = (select auth.uid())
          and role_row.role = 'admin'::public.app_role
      ) then nullif(btrim(concat_ws(' ', employee.employee_id, person.given_name, person.family_name)), '')
      else null
    end as author_name
  from public.deal_notes as note
  left join public.employees as employee on employee.id = note.author_employee_id
  left join public.employee_private as person on person.employee_id = note.author_employee_id
  where note.deal_id = target_deal
  order by note.created_at, note.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_deal_note(target_deal uuid, note_body text)
 RETURNS TABLE(note_id uuid, deal_id uuid, note_text text, created_at timestamp with time zone, author_employee_id text, author_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  author_id uuid;
  created_id uuid;
  trimmed text := pg_catalog.btrim(coalesce(note_body, ''));
begin
  if (select auth.uid()) is null or not public.deal_note_allowed(target_deal) then
    raise exception 'deal notes are not available for this account'
      using errcode = '42501';
  end if;

  if char_length(trimmed) < 1 or char_length(trimmed) > 2000 then
    raise exception 'deal note text must be 1 to 2000 characters'
      using errcode = '22023';
  end if;

  select person.employee_id
  into author_id
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid());

  if author_id is null then
    raise exception 'deal notes are not available for this account'
      using errcode = '42501';
  end if;

  insert into public.deal_notes (deal_id, body, author_employee_id)
  values (target_deal, trimmed, author_id)
  returning id into created_id;

  return query
  select
    stored.note_id,
    stored.deal_id,
    stored.note_text,
    stored.created_at,
    stored.author_employee_id,
    stored.author_name
  from public.deal_notes(target_deal) as stored
  where stored.note_id = created_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.confirmed_report_road_teams()
 RETURNS TABLE(source_name text, team_id uuid, team_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.app_role
      where person.auth_user_id = (select auth.uid())
    )
  then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  return query
  select mapping.source_name, team.id, team.name
  from public.employee_source_names as mapping
  join public.team_memberships as membership
    on membership.person_id = mapping.employee_id
  join public.teams as team on team.id = membership.team_id
  where (
      select count(*)
      from public.employee_source_names as same
      where same.source_name = mapping.source_name
    ) = 1
    and (
      select count(*)
      from public.team_memberships as memberships
      where memberships.person_id = mapping.employee_id
    ) = 1
  order by mapping.source_name;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_deal_status(target_deal uuid, next_status text)
 RETURNS TABLE(deal_id uuid, confirmed_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  stored_status public.deal_status;
begin
  if next_status is null
    or next_status not in ('pending', 'paid_in_full', 'canceled') then
    raise exception 'deal status must be pending, paid in full, or canceled'
      using errcode = '22023';
  end if;

  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and role_row.role in (
          'admin'::public.app_role,
          'support'::public.app_role
        )
    ) then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  update public.deals as deal
  set confirmed_status = next_status::public.deal_status
  where deal.id = target_deal
  returning deal.confirmed_status into stored_status;

  if stored_status is null then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select target_deal, stored_status::text;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chicago_civil_date(show_day date)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select ((show_day::timestamp at time zone 'America/Chicago') at time zone 'America/Chicago')::date;
$function$;

CREATE OR REPLACE FUNCTION public.chicago_civil_date(moment timestamp with time zone)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select (moment at time zone 'America/Chicago')::date;
$function$;

CREATE OR REPLACE FUNCTION public.commission_show_week(show_start date, show_end date)
 RETURNS TABLE(week_start date, week_end date)
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  start_day date;
  end_day date;
  start_week date;
  end_week date;
begin
  if show_start is null or show_end is null or show_start > show_end then
    return query select null::date, null::date;
    return;
  end if;

  start_day := public.chicago_civil_date(show_start);
  end_day := public.chicago_civil_date(show_end);
  start_week := start_day - ((pg_catalog.date_part('dow', start_day)::integer + 1) % 7);
  end_week := end_day - ((pg_catalog.date_part('dow', end_day)::integer + 1) % 7);
  if start_week is distinct from end_week then
    return query select null::date, null::date;
    return;
  end if;

  return query select start_week, (start_week + 6);
end;
$function$;

CREATE OR REPLACE FUNCTION public.calculate_commission(sale_price numeric, deeds text[], pop boolean, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rep_count integer, travel_club boolean)
 RETURNS TABLE(availability text, unavailable_reason text, net_cents bigint, rate_basis_points integer, commission_cents bigint, share_cents bigint[])
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  deed text;
  pac_cents bigint := 0;
  sale_cents bigint;
  net bigint;
  rate integer;
  commission bigint;
  product bigint;
  base_share bigint;
  leftover integer;
  rep_index integer;
  shares bigint[] := '{}';
begin
  if travel_club is null then
    return query select 'unavailable', 'missing_travel_club', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if travel_club then
    return query select 'unavailable', 'travel_club', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if sale_price is null or sale_price <= 0 or pg_catalog.scale(sale_price) > 2 then
    return query select 'unavailable', 'invalid_sale', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if deeds is null or coalesce(pg_catalog.cardinality(deeds), 0) = 0 then
    return query select 'unavailable', 'missing_deeds', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;

  foreach deed in array deeds loop
    if deed = 'loan' then
      pac_cents := pac_cents + 140000;
    elsif deed = 'paid_off' then
      pac_cents := pac_cents + 120000;
    else
      return query select 'unavailable', 'invalid_deed', null::bigint, null::integer, null::bigint, null::bigint[];
      return;
    end if;
  end loop;

  if pop is null then
    return query select 'unavailable', 'missing_pop', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if credit_card_preauthorization is null then
    return query select 'unavailable', 'missing_card_preauthorization', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if check_overnighted_before_friday is null then
    return query select 'unavailable', 'missing_check_rule', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if rep_count is null or rep_count < 1 or rep_count > 4 then
    return query select 'unavailable', 'invalid_reps', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;

  sale_cents := (sale_price * 100)::bigint;
  net := sale_cents - pac_cents;
  if net <= 0 then
    return query select 'unavailable', 'non_positive_net', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;

  if check_overnighted_before_friday then
    rate := 2000;
  elsif net < 300000 then
    rate := 1200;
  elsif net < 500000 then
    rate := 1400;
  else
    rate := 1600;
  end if;

  if pop then
    rate := rate + 200;
  end if;
  if credit_card_preauthorization then
    rate := rate + 200;
  end if;
  if rate > 2200 then
    rate := 2200;
  end if;

  product := net * rate;
  commission := product / 10000;
  if (product % 10000) * 2 >= 10000 then
    commission := commission + 1;
  end if;

  base_share := commission / rep_count;
  leftover := (commission % rep_count)::integer;
  for rep_index in 1..rep_count loop
    shares := shares || (base_share + case when rep_index <= leftover then 1 else 0 end);
  end loop;

  return query select 'available', null::text, net, rate, commission, shares;
end;
$function$;

CREATE OR REPLACE FUNCTION public.commission_approval_eligibility(office_status text, rescission_cleared boolean)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when office_status is null or rescission_cleared is null then 'unavailable'
    when office_status = 'paid_in_full' and rescission_cleared then 'eligible'
    else 'not_eligible'
  end;
$function$;

CREATE OR REPLACE FUNCTION public.verified_manifest_tour(target_tour uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.tours as tour
    join public.shows as show on show.id = tour.show_id
    where tour.id = target_tour
      and (
        select count(*)
        from public.verified_show_dates(
          tour.source_spreadsheet_id,
          tour.source_sheet_id,
          show.name
        ) as dates
      ) = 1
  );
$function$;

CREATE OR REPLACE FUNCTION public.import_verified_manifest_deals(payload jsonb)
 RETURNS TABLE(sheet_id bigint, deal_count integer, sale_cents bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  claims_text text;
  claims jsonb;
  sheet_item jsonb;
  record_item jsonb;
  v_spreadsheet text;
  v_sheet bigint;
  v_title text;
  v_show_id uuid;
  v_booking text;
  v_show_code text;
  v_salesman text;
  v_sale_text text;
  v_price numeric;
  v_row integer;
  v_tour_id uuid;
  v_deal_id uuid;
  v_token_count integer;
  v_expected_count integer;
  v_expected_cents bigint;
  v_stored_count integer;
  v_stored_cents bigint;
  v_verified integer;
begin
  claims_text := pg_catalog.current_setting('request.jwt.claims', true);
  if claims_text is null or pg_catalog.btrim(claims_text) = '' then
    raise exception 'Manifest deals are stored from the manifest read'
      using errcode = '42501';
  end if;
  begin
    claims := claims_text::jsonb;
  exception
    when invalid_text_representation then
      raise exception 'Manifest deals are stored from the manifest read'
        using errcode = '42501';
  end;
  if pg_catalog.jsonb_typeof(claims) is distinct from 'object'
    or claims->>'role' is distinct from 'service_role' then
    raise exception 'Manifest deals are stored from the manifest read'
      using errcode = '42501';
  end if;

  if payload is null or jsonb_typeof(payload) <> 'object' or jsonb_typeof(payload -> 'shows') <> 'array' then
    raise exception 'Manifest import payload must name the verified shows'
      using errcode = '22023';
  end if;
  if jsonb_array_length(payload -> 'shows') <> 2 then
    raise exception 'Manifest import must include both verified shows'
      using errcode = '22023';
  end if;

  for sheet_item in
    select item.value
    from jsonb_array_elements(payload -> 'shows') as item(value)
  loop
    if jsonb_typeof(sheet_item) <> 'object' or jsonb_typeof(sheet_item -> 'records') <> 'array' then
      raise exception 'Manifest import show is invalid'
        using errcode = '22023';
    end if;
    v_spreadsheet := btrim(coalesce(sheet_item ->> 'spreadsheetId', ''));
    if coalesce(sheet_item ->> 'sheetId', '') !~ '^[0-9]+$' then
      raise exception 'Manifest import sheet id is invalid'
        using errcode = '22023';
    end if;
    v_sheet := (sheet_item ->> 'sheetId')::bigint;
    v_title := btrim(coalesce(sheet_item ->> 'tabTitle', ''));
    select count(*)::integer
    into v_verified
    from public.verified_show_dates(v_spreadsheet, v_sheet, v_title) as dates;
    if v_verified is distinct from 1 then
      raise exception 'Manifest import is limited to the verified shows'
        using errcode = '42501';
    end if;

    if exists (
      select 1
      from (
        select btrim(item ->> 'bookingId') as booking_id
        from jsonb_array_elements(sheet_item -> 'records') as item
        where jsonb_typeof(item) = 'object'
        group by 1
        having count(*) > 1
      ) as duplicate_booking
    ) then
      raise exception 'A manifest booking is duplicated'
        using errcode = '22023';
    end if;

    v_expected_count := 0;
    v_expected_cents := 0;
    for record_item in
      select item.value
      from jsonb_array_elements(sheet_item -> 'records') as item(value)
    loop
      if jsonb_typeof(record_item) <> 'object' then
        raise exception 'A manifest record is invalid'
          using errcode = '22023';
      end if;
      v_booking := btrim(coalesce(record_item ->> 'bookingId', ''));
      v_show_code := btrim(coalesce(record_item ->> 'showCode', ''));
      v_sale_text := btrim(coalesce(record_item ->> 'salePrice', ''));
      v_price := public.sale_price_amount(v_sale_text);
      if v_booking = ''
        or v_show_code not in ('YES', 'POP', 'NQ')
        or v_price is null
        or btrim(coalesce(record_item ->> 'sourceRow', '')) !~ '^[1-9][0-9]{0,6}$' then
        raise exception 'A manifest record is not a written deal'
          using errcode = '22023';
      end if;
      select count(*)::integer
      into v_token_count
      from public.salesman_tokens(btrim(coalesce(record_item ->> 'salesman', ''))) as token;
      if v_token_count > 4 then
        raise exception 'A written manifest deal has more than four salesman names'
          using errcode = '22023';
      end if;
      v_expected_count := v_expected_count + 1;
      v_expected_cents := v_expected_cents + (v_price * 100)::bigint;
    end loop;

    select show.id
    into v_show_id
    from public.shows as show
    where show.source_spreadsheet_id = v_spreadsheet
      and show.source_sheet_id = v_sheet;
    if v_show_id is null then
      insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
      values (v_title, v_spreadsheet, v_sheet)
      returning id into v_show_id;
    else
      update public.shows
      set name = v_title
      where id = v_show_id;
    end if;

    for record_item in
      select item.value
      from jsonb_array_elements(sheet_item -> 'records') as item(value)
    loop
      v_booking := btrim(record_item ->> 'bookingId');
      v_show_code := btrim(record_item ->> 'showCode');
      v_salesman := btrim(coalesce(record_item ->> 'salesman', ''));
      v_sale_text := btrim(record_item ->> 'salePrice');
      v_price := public.sale_price_amount(v_sale_text);
      v_row := btrim(record_item ->> 'sourceRow')::integer;

      select tour.id
      into v_tour_id
      from public.tours as tour
      where tour.source_spreadsheet_id = v_spreadsheet
        and tour.source_sheet_id = v_sheet
        and tour.booking_id = v_booking;

      if v_tour_id is null then
        insert into public.tours (
          show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row,
          client_given_name, client_family_name, client_email, client_cell,
          location_text, appointment_time, resort_name, caller_name, call_center_team,
          booking_date, conf_cxl, show_code, attended, salesman_text, sale_price_text,
          pop_nq_reason, source_notes, column_e
        )
        values (
          v_show_id, v_spreadsheet, v_sheet, v_booking, v_row,
          btrim(coalesce(record_item ->> 'firstName', '')),
          btrim(coalesce(record_item ->> 'lastName', '')),
          btrim(coalesce(record_item ->> 'email', '')),
          btrim(coalesce(record_item ->> 'cell', '')),
          btrim(coalesce(record_item ->> 'location', '')),
          btrim(coalesce(record_item ->> 'time', '')),
          btrim(coalesce(record_item ->> 'resortName', '')),
          btrim(coalesce(record_item ->> 'callerName', '')),
          btrim(coalesce(record_item ->> 'callCenterTeam', '')),
          btrim(coalesce(record_item ->> 'bookingDate', '')),
          btrim(coalesce(record_item ->> 'confCxl', '')),
          v_show_code, true, v_salesman, v_sale_text,
          btrim(coalesce(record_item ->> 'popNqReason', '')),
          btrim(coalesce(record_item ->> 'notes', '')),
          btrim(coalesce(record_item ->> 'columnE', ''))
        )
        returning id into v_tour_id;
      else
        update public.tours as tour
        set
          show_id = v_show_id,
          source_row = v_row,
          client_given_name = btrim(coalesce(record_item ->> 'firstName', '')),
          client_family_name = btrim(coalesce(record_item ->> 'lastName', '')),
          client_email = btrim(coalesce(record_item ->> 'email', '')),
          client_cell = btrim(coalesce(record_item ->> 'cell', '')),
          location_text = btrim(coalesce(record_item ->> 'location', '')),
          appointment_time = btrim(coalesce(record_item ->> 'time', '')),
          resort_name = btrim(coalesce(record_item ->> 'resortName', '')),
          caller_name = btrim(coalesce(record_item ->> 'callerName', '')),
          call_center_team = btrim(coalesce(record_item ->> 'callCenterTeam', '')),
          booking_date = btrim(coalesce(record_item ->> 'bookingDate', '')),
          conf_cxl = btrim(coalesce(record_item ->> 'confCxl', '')),
          show_code = v_show_code,
          attended = true,
          salesman_text = v_salesman,
          sale_price_text = v_sale_text,
          pop_nq_reason = btrim(coalesce(record_item ->> 'popNqReason', '')),
          source_notes = btrim(coalesce(record_item ->> 'notes', '')),
          column_e = btrim(coalesce(record_item ->> 'columnE', ''))
        where tour.id = v_tour_id;
      end if;

      delete from public.tour_assignments where tour_id = v_tour_id;
      insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
      select v_tour_id, resolved.token_position, resolved.source_name, resolved.employee_id, resolved.resolution
      from public.preview_tour_assignments(v_salesman) as resolved;
      perform public.sync_tour_road_teams(v_tour_id);

      select deal.id
      into v_deal_id
      from public.deals as deal
      where deal.tour_id = v_tour_id;
      if v_deal_id is null then
        insert into public.deals (tour_id, sale_price)
        values (v_tour_id, v_price);
      else
        update public.deals
        set sale_price = v_price
        where id = v_deal_id;
      end if;
    end loop;

    select count(*)::integer, coalesce(sum((deal.sale_price * 100)::bigint), 0)
    into v_stored_count, v_stored_cents
    from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    where tour.source_spreadsheet_id = v_spreadsheet
      and tour.source_sheet_id = v_sheet
      and tour.booking_id in (
        select btrim(item ->> 'bookingId')
        from jsonb_array_elements(sheet_item -> 'records') as item
      );
    if v_stored_count is distinct from v_expected_count or v_stored_cents is distinct from v_expected_cents then
      raise exception 'Manifest deal totals did not reconcile'
        using errcode = '23514';
    end if;

    return query select v_sheet, v_stored_count, v_stored_cents;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.verified_show_dates(spreadsheet_id text, sheet_id bigint, show_name text)
 RETURNS TABLE(show_start date, show_end date)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select dates.show_start, dates.show_end
  from (
    values
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'::text,
        388144267::bigint,
        'FL 11/18-11/19'::text,
        date '2026-11-18',
        date '2026-11-19'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        545821852,
        'TX 11/11-11/12',
        date '2026-11-11',
        date '2026-11-12'
      )
  ) as dates (spreadsheet_id, sheet_id, show_name, show_start, show_end)
  where dates.spreadsheet_id = verified_show_dates.spreadsheet_id
    and dates.sheet_id = verified_show_dates.sheet_id
    and dates.show_name = verified_show_dates.show_name;
$function$;

CREATE OR REPLACE FUNCTION public.deal_commission_breakdown()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, sale_price text, confirmed_status text, deed_list text, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean, availability text, unavailable_reason text, explanation text, pac_cents bigint, net_cents bigint, rate_basis_points integer, commission_cents bigint, assignee_ids text, share_cents bigint[], approval_eligibility text, approved boolean, paid_off_count integer, mortgaged_count integer, week_start date, week_end date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  rec record;
  deed_values text[];
  deed text;
  pac bigint;
  shown_net bigint;
  rep_count integer;
  unresolved_count integer;
  assignee_text text;
  calc record;
  match_count integer;
  show_start date;
  show_end date;
  stored_paid_off integer;
  stored_mortgaged integer;
  assigned_start date;
  assigned_end date;
begin
  for rec in
    select
      deal.id,
      tour.id as tour_id,
      tour.booking_id,
      tour.show_code,
      show.name as show_name,
      show.source_spreadsheet_id,
      show.source_sheet_id,
      deal.sale_price,
      deal.confirmed_status,
      inputs.credit_card_preauthorization,
      inputs.check_overnighted_before_friday,
      inputs.rescission_cleared,
      (inputs.deal_id is not null) as pay_inputs_saved
    from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    join public.shows as show on show.id = tour.show_id
    left join public.deal_pay_inputs as inputs on inputs.deal_id = deal.id
    order by show.name, tour.booking_id, deal.id
  loop
    select pg_catalog.array_agg(stored.condition order by stored.position)
    into deed_values
    from public.deal_deeds as stored
    where stored.deal_id = rec.id;

    pac := null;
    if deed_values is not null then
      pac := 0;
      foreach deed in array deed_values loop
        if deed = 'loan' then
          pac := pac + 140000;
        elsif deed = 'paid_off' then
          pac := pac + 120000;
        else
          pac := null;
          exit;
        end if;
      end loop;
    end if;

    if rec.pay_inputs_saved then
      select
        count(*) filter (where stored.condition = 'paid_off')::integer,
        count(*) filter (where stored.condition = 'loan')::integer
      into stored_paid_off, stored_mortgaged
      from public.deal_deeds as stored
      where stored.deal_id = rec.id;
    else
      stored_paid_off := null;
      stored_mortgaged := null;
    end if;

    match_count := 0;
    show_start := null;
    show_end := null;
    select count(*)::integer, min(dates.show_start), min(dates.show_end)
    into match_count, show_start, show_end
    from public.verified_show_dates(
      rec.source_spreadsheet_id,
      rec.source_sheet_id,
      rec.show_name
    ) as dates;
    if match_count is distinct from 1 then
      show_start := null;
      show_end := null;
    end if;

    select assigned_week.week_start, assigned_week.week_end
    into assigned_start, assigned_end
    from public.commission_show_week(show_start, show_end) as assigned_week;

    select count(*)::integer
    into unresolved_count
    from public.tour_assignments as assigned
    where assigned.tour_id = rec.tour_id
      and assigned.resolution <> 'resolved';

    select
      count(*)::integer,
      coalesce(
        pg_catalog.string_agg(employee.employee_id, ', ' order by assigned.position),
        ''
      )
    into rep_count, assignee_text
    from public.tour_assignments as assigned
    join public.employees as employee on employee.id = assigned.employee_id
    where assigned.tour_id = rec.tour_id
      and assigned.resolution = 'resolved';

    if unresolved_count > 0 then
      return query
      select
        rec.id,
        rec.booking_id,
        rec.show_name,
        rec.show_code,
        btrim(pg_catalog.to_char(rec.sale_price, '999999990.00')),
        rec.confirmed_status::text,
        coalesce(pg_catalog.array_to_string(deed_values, ', '), ''),
        rec.credit_card_preauthorization,
        rec.check_overnighted_before_friday,
        rec.rescission_cleared,
        'unavailable'::text,
        'unresolved_names'::text,
        'Commission is unavailable until every salesman is mapped.'::text,
        pac,
        null::bigint,
        null::integer,
        null::bigint,
        assignee_text,
        null::bigint[],
        'not_eligible'::text,
        false,
        stored_paid_off,
        stored_mortgaged,
        assigned_start,
        assigned_end;
      continue;
    end if;

    select *
    into calc
    from public.calculate_commission(
      rec.sale_price,
      deed_values,
      rec.show_code = 'POP',
      rec.credit_card_preauthorization,
      rec.check_overnighted_before_friday,
      rep_count,
      false
    );

    shown_net := calc.net_cents;
    if calc.unavailable_reason = 'non_positive_net' and pac is not null then
      shown_net := (rec.sale_price * 100)::bigint - pac;
    end if;

    return query
    select
      rec.id,
      rec.booking_id,
      rec.show_name,
      rec.show_code,
      btrim(pg_catalog.to_char(rec.sale_price, '999999990.00')),
      rec.confirmed_status::text,
      coalesce(pg_catalog.array_to_string(deed_values, ', '), ''),
      rec.credit_card_preauthorization,
      rec.check_overnighted_before_friday,
      rec.rescission_cleared,
      calc.availability,
      calc.unavailable_reason,
      case
        when calc.availability = 'available' then ''
        when calc.unavailable_reason = 'missing_deeds' then 'Deed details are not entered.'
        when calc.unavailable_reason = 'missing_card_preauthorization' then 'Credit-card preauthorization is not entered.'
        when calc.unavailable_reason = 'missing_check_rule' then 'Check eligibility is not entered.'
        else 'Commission is unavailable.'
      end,
      pac,
      shown_net,
      calc.rate_basis_points,
      calc.commission_cents,
      assignee_text,
      calc.share_cents,
      case
        when calc.availability = 'available'
          and rec.confirmed_status = 'paid_in_full'::public.deal_status
          and rec.rescission_cleared is true
          then 'eligible'
        else 'not_eligible'
      end,
      false,
      stored_paid_off,
      stored_mortgaged,
      assigned_start,
      assigned_end;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_potential_commission()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, sale_price text, potential_label text, own_share_cents bigint, unavailable_reason text, explanation text, approval_eligibility text, approved boolean, week_start date, week_end date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    return;
  end if;

  if not exists (
    select 1
    from public.employee_private as person
    where person.auth_user_id = (select auth.uid())
  ) then
    return;
  end if;

  return;
end;
$function$;

CREATE OR REPLACE FUNCTION public.deal_commission_review()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, sale_price text, confirmed_status text, deed_list text, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean, availability text, unavailable_reason text, explanation text, pac_cents bigint, net_cents bigint, rate_basis_points integer, commission_cents bigint, assignee_ids text, share_cents bigint[], approval_eligibility text, approved boolean, paid_off_count integer, mortgaged_count integer, week_start date, week_end date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.app_role
      where person.auth_user_id = (select auth.uid())
    )
  then
    raise exception 'Pay review is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select quoted.*
  from public.deal_commission_breakdown() as quoted;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_deal_pay_inputs(target_deal uuid, paid_off_count integer, mortgaged_count integer, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean)
 RETURNS TABLE(deal_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  deed_position integer := 0;
  repeat_index integer;
  resolved_reps integer;
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.app_role
      where person.auth_user_id = (select auth.uid())
    )
    or not exists (select 1 from public.deals as deal where deal.id = target_deal)
  then
    raise exception 'Pay inputs are not available for this account'
      using errcode = '42501';
  end if;

  select count(distinct assigned.employee_id)::integer
  into resolved_reps
  from public.tour_assignments as assigned
  join public.deals as deal on deal.tour_id = assigned.tour_id
  where deal.id = target_deal
    and assigned.resolution = 'resolved';

  if resolved_reps < 1
    or resolved_reps > 4
    or exists (
      select 1
      from public.tour_assignments as assigned
      join public.deals as deal on deal.tour_id = assigned.tour_id
      where deal.id = target_deal
        and assigned.resolution <> 'resolved'
    )
  then
    raise exception 'Pay cannot be assigned until the salesman is mapped'
      using errcode = '42501';
  end if;

  if paid_off_count is null or mortgaged_count is null then
    raise exception 'Deed counts are required'
      using errcode = '22023';
  end if;

  if paid_off_count < 0 or mortgaged_count < 0 then
    raise exception 'A deed count must be zero or greater'
      using errcode = '22023';
  end if;

  insert into public.deal_pay_inputs (
    deal_id,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  values (
    target_deal,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  on conflict (deal_id) do update
  set credit_card_preauthorization = excluded.credit_card_preauthorization,
      check_overnighted_before_friday = excluded.check_overnighted_before_friday,
      rescission_cleared = excluded.rescission_cleared,
      updated_at = pg_catalog.now();

  delete from public.deal_deeds as stored
  where stored.deal_id = target_deal;

  for repeat_index in 1..paid_off_count loop
    deed_position := deed_position + 1;
    insert into public.deal_deeds (deal_id, position, condition)
    values (target_deal, deed_position, 'paid_off');
  end loop;

  for repeat_index in 1..mortgaged_count loop
    deed_position := deed_position + 1;
    insert into public.deal_deeds (deal_id, position, condition)
    values (target_deal, deed_position, 'loan');
  end loop;

  return query select target_deal;
end;
$function$;

CREATE OR REPLACE FUNCTION public.manifest_potential_quote()
 RETURNS TABLE(manifest_id uuid, spreadsheet_id text, sheet_id bigint, booking_id text, show_name text, show_code text, sale_price text, salesman_text text, participant_names text[], share_cents bigint[], linked_employee_ids text[], linked_employee_uuids uuid[], paid_off_count integer, mortgaged_count integer, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean, availability text, unavailable_reason text, explanation text, pac_cents bigint, net_cents bigint, rate_basis_points integer, commission_cents bigint, week_start date, week_end date, approval_eligibility text, approved boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  saved record;
  names text[];
  name_text text;
  deeds text[];
  deed text;
  pac bigint;
  reps integer;
  name_problem text;
  calc record;
  shown_net bigint;
  links text[];
  link_ids uuid[];
  assigned_start date;
  assigned_end date;
  verified_count integer;
  show_start date;
  show_end date;
  every_linked boolean;
  office_paid boolean;
begin
  for saved in
    select deal.*
    from public.manifest_pay_deals as deal
    order by deal.show_name, deal.booking_id, deal.id
  loop
    select pg_catalog.array_agg(token.source_name order by token.token_position)
    into names
    from public.salesman_tokens(saved.salesman_text) as token;

    name_problem := null;
    reps := coalesce(pg_catalog.cardinality(names), 0);
    if reps = 0 then
      name_problem := 'missing_names';
    elsif exists (select 1 from pg_catalog.unnest(names) as token(name) where token.name = '') then
      name_problem := 'invalid_names';
    elsif reps > 4 then
      name_problem := 'invalid_names';
    elsif (
      select count(*)
      from (
        select token.name
        from pg_catalog.unnest(names) as token(name)
        group by token.name
        having count(*) > 1
      ) as repeated
    ) > 0 then
      name_problem := 'invalid_names';
    end if;

    select pg_catalog.array_agg(stored.condition order by stored.position)
    into deeds
    from public.manifest_pay_deeds as stored
    where stored.manifest_pay_deal_id = saved.id;

    pac := null;
    if deeds is not null then
      pac := 0;
      foreach deed in array deeds loop
        if deed = 'loan' then
          pac := pac + 140000;
        elsif deed = 'paid_off' then
          pac := pac + 120000;
        else
          pac := null;
          exit;
        end if;
      end loop;
    end if;

    links := '{}'::text[];
    link_ids := '{}'::uuid[];
    if names is not null then
      foreach name_text in array names loop
        if name_problem is null and (
          select count(*)
          from public.employee_source_names as mapping
          where mapping.source_name = name_text
        ) = 1 then
          links := pg_catalog.array_append(links, coalesce((
            select employee.employee_id
            from public.employee_source_names as mapping
            join public.employees as employee on employee.id = mapping.employee_id
            where mapping.source_name = name_text
          ), ''));
          link_ids := pg_catalog.array_append(link_ids, (
            select mapping.employee_id
            from public.employee_source_names as mapping
            where mapping.source_name = name_text
          ));
        else
          links := pg_catalog.array_append(links, '');
          link_ids := pg_catalog.array_append(link_ids, null);
        end if;
      end loop;
    end if;

    calc := null;
    shown_net := null;
    if name_problem is null then
      select *
      into calc
      from public.calculate_commission(
        saved.sale_price,
        deeds,
        saved.show_code = 'POP',
        saved.credit_card_preauthorization,
        saved.check_overnighted_before_friday,
        reps,
        false
      );
      shown_net := calc.net_cents;
      if calc.unavailable_reason = 'non_positive_net' and pac is not null then
        shown_net := (saved.sale_price * 100)::bigint - pac;
      end if;
    end if;

    verified_count := 0;
    show_start := null;
    show_end := null;
    select count(*)::integer, min(dates.show_start), min(dates.show_end)
    into verified_count, show_start, show_end
    from public.verified_show_dates(saved.spreadsheet_id, saved.sheet_id, saved.show_name) as dates;
    if verified_count is distinct from 1 then
      show_start := null;
      show_end := null;
    end if;
    select assigned_week.week_start, assigned_week.week_end
    into assigned_start, assigned_end
    from public.commission_show_week(show_start, show_end) as assigned_week;

    every_linked := name_problem is null
      and link_ids is not null
      and pg_catalog.cardinality(link_ids) = reps
      and not exists (select 1 from pg_catalog.unnest(link_ids) as linked(employee_id) where linked.employee_id is null);
    office_paid := exists (
      select 1
      from public.deals as deal
      join public.tours as tour on tour.id = deal.tour_id
      where tour.source_spreadsheet_id = saved.spreadsheet_id
        and tour.source_sheet_id = saved.sheet_id
        and tour.booking_id = saved.booking_id
        and deal.confirmed_status = 'paid_in_full'::public.deal_status
    );

    return query
    select
      saved.id,
      saved.spreadsheet_id,
      saved.sheet_id,
      saved.booking_id,
      saved.show_name,
      saved.show_code,
      btrim(pg_catalog.to_char(saved.sale_price, '999999990.00')),
      saved.salesman_text,
      coalesce(names, '{}'::text[]),
      case when name_problem is null then calc.share_cents else null::bigint[] end,
      coalesce(links, '{}'::text[]),
      coalesce(link_ids, '{}'::uuid[]),
      (
        select count(*)::integer
        from public.manifest_pay_deeds as stored
        where stored.manifest_pay_deal_id = saved.id
          and stored.condition = 'paid_off'
      ),
      (
        select count(*)::integer
        from public.manifest_pay_deeds as stored
        where stored.manifest_pay_deal_id = saved.id
          and stored.condition = 'loan'
      ),
      saved.credit_card_preauthorization,
      saved.check_overnighted_before_friday,
      saved.rescission_cleared,
      case when name_problem is null then calc.availability else 'unavailable' end,
      case
        when name_problem is not null then name_problem
        else calc.unavailable_reason
      end,
      case
        when name_problem = 'missing_names' then 'Salesman names are not entered.'
        when name_problem is not null then 'Commission is unavailable.'
        when calc.availability = 'available' then ''
        when calc.unavailable_reason = 'missing_deeds' then 'Deed details are not entered.'
        when calc.unavailable_reason = 'missing_card_preauthorization' then 'Credit-card preauthorization is not entered.'
        when calc.unavailable_reason = 'missing_check_rule' then 'Check eligibility is not entered.'
        else 'Commission is unavailable.'
      end,
      pac,
      shown_net,
      case when name_problem is null then calc.rate_basis_points else null::integer end,
      case when name_problem is null then calc.commission_cents else null::bigint end,
      assigned_start,
      assigned_end,
      case
        when name_problem is null
          and calc.availability = 'available'
          and saved.rescission_cleared is true
          and every_linked
          and office_paid
          then 'eligible'
        else 'not_eligible'
      end,
      false;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_manifest_pay_inputs(spreadsheet_id text, sheet_id bigint, show_name text, booking_id text, salesman_text text, show_code text, sale_price numeric, paid_off_count integer, mortgaged_count integer, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean)
 RETURNS TABLE(manifest_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if clean_booking = '' or show_code is null or show_code not in ('YES', 'POP', 'NQ') then
    raise exception 'A verified manifest deal requires a booking and a YES, POP, or NQ category'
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

CREATE OR REPLACE FUNCTION public.manifest_potential_review()
 RETURNS TABLE(manifest_id uuid, spreadsheet_id text, sheet_id bigint, booking_id text, show_name text, show_code text, sale_price text, salesman_text text, participant_names text[], share_cents bigint[], linked_employee_ids text[], paid_off_count integer, mortgaged_count integer, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean, availability text, unavailable_reason text, explanation text, pac_cents bigint, net_cents bigint, rate_basis_points integer, commission_cents bigint, week_start date, week_end date, approval_eligibility text, approved boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.app_role
      where person.auth_user_id = (select auth.uid())
    )
  then
    raise exception 'Pay review is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select
    quoted.manifest_id,
    quoted.spreadsheet_id,
    quoted.sheet_id,
    quoted.booking_id,
    quoted.show_name,
    quoted.show_code,
    quoted.sale_price,
    quoted.salesman_text,
    quoted.participant_names,
    quoted.share_cents,
    quoted.linked_employee_ids,
    quoted.paid_off_count,
    quoted.mortgaged_count,
    quoted.credit_card_preauthorization,
    quoted.check_overnighted_before_friday,
    quoted.rescission_cleared,
    quoted.availability,
    quoted.unavailable_reason,
    quoted.explanation,
    quoted.pac_cents,
    quoted.net_cents,
    quoted.rate_basis_points,
    quoted.commission_cents,
    quoted.week_start,
    quoted.week_end,
    quoted.approval_eligibility,
    quoted.approved
  from public.manifest_potential_quote() as quoted;
end;
$function$;

CREATE OR REPLACE FUNCTION public.all_deals()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, client_given_name text, client_family_name text, client_email text, client_cell text, sale_price text, confirmed_status text, appointment_conf_cxl text, call_center_team text, road_teams text, assignee_ids text, assignee_names text, location_text text, appointment_time text, resort_name text, caller_name text, booking_date text, source_notes text, road_team_list jsonb, assignee_list jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as (
    select exists (
      select 1
      from public.employee_roles as admin_role
      where admin_role.employee_id = person.employee_id
        and admin_role.role = 'admin'::public.app_role
    ) as is_admin
    from public.employee_private as person
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.employee_roles as role_row
        where role_row.employee_id = person.employee_id
          and role_row.role in (
            'admin'::public.app_role,
            'support'::public.app_role
          )
      )
  )
  select
    deal.id as deal_id,
    tour.booking_id,
    show.name as show_name,
    tour.show_code,
    tour.client_given_name,
    tour.client_family_name,
    tour.client_email,
    tour.client_cell,
    btrim(pg_catalog.to_char(deal.sale_price, '999999990.00')) as sale_price,
    deal.confirmed_status::text as confirmed_status,
    tour.conf_cxl as appointment_conf_cxl,
    tour.call_center_team,
    coalesce((
      select string_agg(team.name, ', ' order by team.name)
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '') as road_teams,
    coalesce((
      select string_agg(employee.employee_id, ', ' order by assigned.position)
      from public.tour_assignments as assigned
      join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and assigned.resolution = 'resolved'
    ), '') as assignee_ids,
    case
      when caller.is_admin then coalesce((
        select string_agg(
          case
            when assigned.resolution = 'resolved' then
              employee.employee_id || ' ' || person.given_name || ' ' || person.family_name
            else assigned.source_name
          end,
          ', ' order by assigned.position
        )
        from public.tour_assignments as assigned
        left join public.employees as employee on employee.id = assigned.employee_id
        left join public.employee_private as person on person.employee_id = employee.id
        where assigned.tour_id = tour.id
      ), '')
      else null
    end as assignee_names,
    tour.location_text,
    tour.appointment_time,
    tour.resort_name,
    tour.caller_name,
    tour.booking_date,
    tour.source_notes,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('team_id', team.id, 'team_name', team.name)
        order by team.name
      )
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '[]'::jsonb) as road_team_list,
    coalesce((
      select jsonb_agg(
        case
          when caller.is_admin then jsonb_build_object(
            'employee_id', coalesce(employee.employee_id, ''),
            'source_name', assigned.source_name
          )
          else jsonb_build_object('employee_id', employee.employee_id)
        end
        order by assigned.position
      )
      from public.tour_assignments as assigned
      left join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and btrim(assigned.source_name) <> ''
        and (caller.is_admin or assigned.resolution = 'resolved')
    ), '[]'::jsonb) as assignee_list
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  join caller on true
  order by show.name, tour.booking_id
$function$;

set check_function_bodies = on;
CREATE TRIGGER deal_notes_protect BEFORE INSERT OR DELETE OR UPDATE ON public.deal_notes FOR EACH ROW EXECUTE FUNCTION public.protect_deal_note();

CREATE TRIGGER deals_require_assignees BEFORE INSERT OR UPDATE OF tour_id ON public.deals FOR EACH ROW EXECUTE FUNCTION public.reject_deal_without_assignees();

CREATE TRIGGER deals_set_updated_at BEFORE UPDATE ON public.deals FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER shows_set_updated_at BEFORE UPDATE ON public.shows FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE CONSTRAINT TRIGGER tour_assignments_keep_deal_reps AFTER INSERT OR DELETE OR UPDATE ON public.tour_assignments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.reject_broken_deal_assignments();

CREATE CONSTRAINT TRIGGER tour_assignments_require_resolved_reps AFTER INSERT OR DELETE OR UPDATE ON public.tour_assignments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.reject_unassigned_attended_tour();

CREATE TRIGGER tour_road_teams_snapshot_members AFTER INSERT ON public.tour_road_teams FOR EACH ROW EXECUTE FUNCTION public.retain_tour_team();

CREATE TRIGGER tour_source_flags_set_updated_at BEFORE UPDATE ON public.tour_source_flags FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE CONSTRAINT TRIGGER tours_require_resolved_reps AFTER INSERT OR UPDATE ON public.tours DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.reject_unassigned_attended_tour();

CREATE TRIGGER tours_set_updated_at BEFORE UPDATE ON public.tours FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


create trigger source_name_requires_link
before insert or update of employee_id on public.employee_source_names
for each row execute function public.tg_source_name_requires_link();

revoke all on table
  public.app_health,
  public.shows,
  public.employee_source_names,
  public.tours,
  public.tour_assignments,
  public.deals,
  public.tour_overrides,
  public.tour_source_flags,
  public.tour_road_teams,
  public.deal_notes,
  public.deal_pay_inputs,
  public.deal_deeds,
  public.manifest_pay_deals,
  public.manifest_pay_deeds
from public, anon, authenticated;

grant select on table public.app_health to anon, authenticated;

do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure
    from pg_proc as p
    join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'add_deal_note', 'all_deals', 'apply_tour_import', 'assignment_hold_reason',
        'calculate_commission', 'chicago_civil_date', 'commission_approval_eligibility',
        'commission_show_week', 'confirmed_report_road_teams', 'current_employee',
        'deal_commission_breakdown', 'deal_commission_review', 'deal_list',
        'deal_note_allowed', 'deal_notes', 'employee_directory',
        'import_verified_manifest_deals', 'manifest_potential_quote',
        'manifest_potential_review', 'my_deals', 'my_potential_commission',
        'note_deals', 'preview_tour_assignments', 'protect_deal_note',
        'reject_broken_deal_assignments', 'reject_deal_without_assignees',
        'reject_unassigned_attended_tour', 'sale_price_amount', 'salesman_tokens',
        'set_deal_pay_inputs', 'set_deal_status', 'set_manifest_pay_inputs',
        'set_updated_at', 'sync_tour_road_teams', 'team_deals',
        'upsert_tour_source_flag', 'verified_manifest_tour', 'verified_show_dates',
        'numbers_retained_team_access', 'retain_tour_team', 'tg_source_name_requires_link'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end;
$$;

grant execute on function public.add_deal_note(uuid, text) to authenticated;
grant execute on function public.all_deals() to authenticated;
grant execute on function public.confirmed_report_road_teams() to authenticated;
grant execute on function public.current_employee() to authenticated;
grant execute on function public.deal_commission_review() to authenticated;
grant execute on function public.deal_notes(uuid) to authenticated;
grant execute on function public.employee_directory() to authenticated;
grant execute on function public.manifest_potential_review() to authenticated;
grant execute on function public.my_deals() to authenticated;
grant execute on function public.my_potential_commission() to authenticated;
grant execute on function public.note_deals() to authenticated;
grant execute on function public.set_deal_pay_inputs(uuid, integer, integer, boolean, boolean, boolean) to authenticated;
grant execute on function public.set_deal_status(uuid, text) to authenticated;
grant execute on function public.team_deals() to authenticated;

grant execute on function public.apply_tour_import(jsonb) to service_role;
grant execute on function public.import_verified_manifest_deals(jsonb) to service_role;
grant execute on function public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean) to service_role;
grant execute on function public.set_updated_at() to service_role;
