-- Allow blank Booking IDs in published report snapshot rows (Master cutover).

alter table public.report_snapshot_rows
  drop constraint if exists report_snapshot_rows_booking_check;

alter table public.report_snapshot_rows
  add constraint report_snapshot_rows_booking_check
  check (char_length(btrim(booking_id)) <= 200);
