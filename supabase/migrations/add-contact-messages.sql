-- About-page "Get in touch" form. Written only by the server action in
-- lib/landing/contact-message.ts through the service-role client, so the
-- site never has to publish an email address for bots to scrape.
--
-- RLS is enabled with no policies on purpose: messages hold personal data,
-- so the browser anon key can neither read nor insert directly. Read them
-- in the Supabase table editor. Run in the Supabase SQL editor; safe to re-run.
create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) <= 120),
  email text not null check (char_length(email) <= 254),
  -- "Learner", "Faculty member", "Partner or sponsor", "Press" or "Other".
  role text not null default 'Other',
  message text not null check (char_length(message) <= 5000),
  created_at timestamptz not null default now()
);

alter table public.contact_messages enable row level security;
