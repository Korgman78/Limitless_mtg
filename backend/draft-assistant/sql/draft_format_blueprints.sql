-- Table agrégée des Draft Format Blueprints (alimentée depuis les public data dumps 17Lands)
-- 1 ligne par (set_code, format) — ~2 à 3 Ko par set (~25 Ko pour 10 sets).

create table if not exists public.draft_format_blueprints (
  set_code           text not null,
  format             text not null default 'PremierDraft',
  set_name           text not null,
  release_date       date,
  dataset_updated_at date,
  total_drafts       integer not null default 0,
  top_drafts         integer not null default 0,
  avg_drafts         integer not null default 0,
  metrics            jsonb not null,
  updated_at         timestamptz not null default now(),
  primary key (set_code, format)
);

create index if not exists idx_draft_format_blueprints_format_date
  on public.draft_format_blueprints (format, release_date desc nulls last);

-- RLS : lecture publique pour l'app frontend (anon / authenticated),
-- écriture réservée au pipeline Python (service_role).
alter table public.draft_format_blueprints enable row level security;

drop policy if exists "Public read draft_format_blueprints" on public.draft_format_blueprints;
create policy "Public read draft_format_blueprints"
  on public.draft_format_blueprints
  for select
  to anon, authenticated
  using (true);

grant select on public.draft_format_blueprints to anon, authenticated;
grant all on public.draft_format_blueprints to service_role;
