create table if not exists rounds (
  id uuid primary key,
  multiplier numeric(12,2) not null check (multiplier >= 1),
  source varchar(40) not null default 'manual',
  occurred_at timestamptz not null default now(),
  event_id varchar(100),
  is_public boolean not null default false,
  published_at timestamptz
);

create unique index if not exists rounds_event_id_uidx
  on rounds(event_id) where event_id is not null;
create index if not exists rounds_occurred_at_idx
  on rounds(occurred_at desc);
create index if not exists rounds_public_occurred_at_idx
  on rounds(is_public, occurred_at desc);
