-- Apply to a disposable database as its owner, then grant the test login
-- CONNECT on the database, USAGE on erota_export, and SELECT on the view only.
CREATE SCHEMA erota_export;
CREATE TABLE public.source_fixture (
  changed_at timestamptz NOT NULL,
  source_kind text NOT NULL,
  source_id text NOT NULL,
  record jsonb NOT NULL
);
INSERT INTO public.source_fixture VALUES
  ('2026-04-02T00:00:00.123400Z', 'DEAL', 'd1', '{"title":"Quarterly renewal"}'),
  ('2026-04-02T00:00:00.123401Z', 'DEAL', 'd1', '{"title":"Renewal confirmed"}'),
  ('2026-04-03T00:00:00.000001Z', 'DEAL', 'future', '{"title":"Future row"}');
CREATE VIEW erota_export.customer_context_v1 AS SELECT * FROM public.source_fixture;
