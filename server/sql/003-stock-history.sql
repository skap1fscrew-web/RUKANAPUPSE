-- История только marketplace-остатков. FBS не прибавлять к физическому складу.
create table if not exists app_private.stock_snapshots (
 project text not null check(project in ('melori','droprise')),
 marketplace text not null check(marketplace in ('wb','ozon')),
 snapshot_day date not null,
 account_id text not null,
 started_at timestamptz not null,
 captured_at timestamptz not null default now(),
 payload jsonb not null,
 primary key(project,marketplace,snapshot_day)
);
create table if not exists app_private.stock_snapshot_attempts (
 id bigserial primary key, project text not null, marketplace text not null,
 snapshot_day date not null, started_at timestamptz not null default now(),
 finished_at timestamptz, status text not null default 'running',
 error_code text
);
create index if not exists stock_snapshot_attempt_lookup
 on app_private.stock_snapshot_attempts(project,marketplace,snapshot_day,started_at desc);
