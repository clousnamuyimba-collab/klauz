-- KlauzMeet database schema
-- Hosts are identified by their Supabase Auth user id (works for real and anonymous accounts),
-- so host powers follow the account to any browser or device.


-- ---------------------------------------------------------------------------
-- users: public profile for every auth user (including anonymous guests)
-- ---------------------------------------------------------------------------
create table if not exists public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  email text,
  is_anonymous boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, email, is_anonymous, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.is_anonymous, false),
    coalesce(new.raw_user_meta_data ->> 'display_name', '')
  )
  on conflict (id) do update
    set email = excluded.email,
        is_anonymous = excluded.is_anonymous;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of email, is_anonymous on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- meetings
-- ---------------------------------------------------------------------------
create table if not exists public.meetings (
  id text primary key check (id ~ '^[a-z0-9]{10}$'),
  host_id uuid not null references public.users (id) on delete cascade,
  co_host_ids uuid[] not null default '{}',
  title text not null default 'KlauzMeet meeting' check (char_length(title) <= 120),
  starts_at timestamptz,
  duration_min int not null default 60 check (duration_min between 5 and 1440),
  passcode text,                      -- shown to hosts/co-hosts only (row-level security)
  passcode_hash text,                 -- sha256(meeting_id || ':' || passcode), what the server checks
  waiting_room boolean not null default false,
  locked boolean not null default false,
  allow_chat boolean not null default true,
  allow_screen boolean not null default true,
  allow_unmute boolean not null default true,
  captions_for_all boolean not null default false,
  spotlight text[] not null default '{}',             -- participant identities
  breakout jsonb not null default '{"open":false,"rooms":[],"assign":{},"selfSelect":false,"endsAt":0,"broadcast":null}',
  max_participants int not null default 1000 check (max_participants between 2 and 1000),
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists meetings_host_idx on public.meetings (host_id, starts_at);
create index if not exists meetings_cohosts_idx on public.meetings using gin (co_host_ids);

-- ---------------------------------------------------------------------------
-- meeting_participants: who joined, their role and admission status
-- ---------------------------------------------------------------------------
create table if not exists public.meeting_participants (
  meeting_id text not null references public.meetings (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  display_name text not null default '',
  role text not null default 'participant' check (role in ('host', 'cohost', 'participant')),
  status text not null default 'admitted' check (status in ('admitted', 'waiting', 'removed')),
  first_joined_at timestamptz not null default now(),
  last_joined_at timestamptz not null default now(),
  primary key (meeting_id, user_id)
);
create index if not exists meeting_participants_user_idx on public.meeting_participants (user_id);

-- ---------------------------------------------------------------------------
-- polls & quizzes, Q&A
-- ---------------------------------------------------------------------------
create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  meeting_id text not null references public.meetings (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 300),
  options jsonb not null,             -- ["Mon","Fri"]
  multi boolean not null default false,
  quiz boolean not null default false,
  correct int[] not null default '{}',
  anonymous boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  shared boolean not null default false,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists polls_meeting_idx on public.polls (meeting_id);

create table if not exists public.poll_answers (
  poll_id uuid not null references public.polls (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  choice int[] not null,
  answered_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  meeting_id text not null references public.meetings (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  display_name text not null default '',
  text text not null check (char_length(text) between 1 and 500),
  anonymous boolean not null default false,
  answered boolean not null default false,
  live boolean not null default false,
  dismissed boolean not null default false,
  answer text,
  created_at timestamptz not null default now()
);
create index if not exists questions_meeting_idx on public.questions (meeting_id);

create table if not exists public.question_votes (
  question_id uuid not null references public.questions (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  primary key (question_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Klauz AI usage (rate limiting and cost tracking)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_usage (
  id bigserial primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  meeting_id text references public.meetings (id) on delete set null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  status text not null default 'started' check (status in ('started', 'done', 'error')),
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_user_time_idx on public.ai_usage (user_id, created_at desc);
create index if not exists ai_usage_meeting_time_idx on public.ai_usage (meeting_id, created_at desc);

-- ---------------------------------------------------------------------------
-- booking pages and bookings
-- ---------------------------------------------------------------------------
create table if not exists public.booking_pages (
  id text primary key check (id ~ '^[a-z0-9-]{3,40}$'),
  owner_id uuid not null references public.users (id) on delete cascade,
  config jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  page_id text not null references public.booking_pages (id) on delete cascade,
  meeting_id text not null references public.meetings (id) on delete cascade,
  guest_name text not null,
  guest_email text,
  answers jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create unique index if not exists bookings_slot_uq on public.bookings (meeting_id);

-- ---------------------------------------------------------------------------
-- Row level security
-- Browsers talk to the database directly only for their own profile, their own
-- meetings (as host or co-host), their booking pages and their AI usage.
-- Everything inside a live meeting goes through the Edge Functions, which use
-- the service role and enforce host / co-host rules on the server.
-- ---------------------------------------------------------------------------
alter table public.users enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_participants enable row level security;
alter table public.polls enable row level security;
alter table public.poll_answers enable row level security;
alter table public.questions enable row level security;
alter table public.question_votes enable row level security;
alter table public.ai_usage enable row level security;
alter table public.booking_pages enable row level security;
alter table public.bookings enable row level security;

drop policy if exists users_self_select on public.users;
create policy users_self_select on public.users for select using (id = auth.uid());
drop policy if exists users_self_update on public.users;
create policy users_self_update on public.users for update using (id = auth.uid()) with check (id = auth.uid());

-- Anyone signed in (anonymous guests too) can create a meeting and becomes its host.
drop policy if exists meetings_insert_own on public.meetings;
create policy meetings_insert_own on public.meetings for insert
  with check (host_id = auth.uid() and co_host_ids = '{}');
drop policy if exists meetings_select_hosts on public.meetings;
create policy meetings_select_hosts on public.meetings for select
  using (host_id = auth.uid() or auth.uid() = any (co_host_ids));
-- Hosts may edit scheduling details from the app; host/co-host lists and live controls
-- change only through the host-action function.
drop policy if exists meetings_update_host on public.meetings;
create policy meetings_update_host on public.meetings for update
  using (host_id = auth.uid())
  with check (host_id = auth.uid());
drop policy if exists meetings_delete_host on public.meetings;
create policy meetings_delete_host on public.meetings for delete using (host_id = auth.uid());

-- Hosts can't hand themselves co-hosts or move host_id via direct updates.
create or replace function public.guard_meeting_update()
returns trigger
language plpgsql
as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('authenticated', 'anon') then
    if new.host_id is distinct from old.host_id or new.co_host_ids is distinct from old.co_host_ids then
      raise exception 'host and co-host changes must go through host-action';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists meetings_guard on public.meetings;
create trigger meetings_guard before update on public.meetings
  for each row execute function public.guard_meeting_update();

drop policy if exists participants_hosts_select on public.meeting_participants;
create policy participants_hosts_select on public.meeting_participants for select
  using (exists (
    select 1 from public.meetings m
    where m.id = meeting_id and (m.host_id = auth.uid() or auth.uid() = any (m.co_host_ids))
  ));

drop policy if exists ai_usage_own on public.ai_usage;
create policy ai_usage_own on public.ai_usage for select using (user_id = auth.uid());

-- Booking pages are public to read (that's the point) and editable by their owner.
drop policy if exists booking_pages_read on public.booking_pages;
create policy booking_pages_read on public.booking_pages for select using (true);
drop policy if exists booking_pages_owner_write on public.booking_pages;
create policy booking_pages_owner_write on public.booking_pages for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists bookings_owner_read on public.bookings;
create policy bookings_owner_read on public.bookings for select
  using (exists (select 1 from public.booking_pages p where p.id = page_id and p.owner_id = auth.uid()));

-- polls, poll_answers, questions, question_votes: no client policies (Edge Functions only).
