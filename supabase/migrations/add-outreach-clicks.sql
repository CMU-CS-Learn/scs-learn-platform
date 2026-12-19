-- One row per click on a tracked outreach link (learn.cs.cmu.edu/go/<code>/<link>).
-- The code identifies a recipient in a campaign's local sample file; no names or
-- email addresses are stored here. Only the service-role client writes or reads it.

create table if not exists public.outreach_clicks (
  id bigint generated always as identity primary key,
  code text not null,
  link text not null,
  method text not null,
  user_agent text,
  clicked_at timestamptz not null default now()
);

create index if not exists outreach_clicks_code_idx on public.outreach_clicks (code);

alter table public.outreach_clicks enable row level security;
