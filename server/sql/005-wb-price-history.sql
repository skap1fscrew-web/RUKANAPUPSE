create table if not exists app_private.wb_price_snapshots (
 project text not null check(project in ('melori','droprise')),
 snapshot_day date not null, captured_at timestamptz not null,
 account_id text not null, payload jsonb not null,
 primary key(project,snapshot_day)
);
