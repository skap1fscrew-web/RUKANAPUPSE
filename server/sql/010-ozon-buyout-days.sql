create table if not exists app_private.ozon_buyout_days (
 project text not null check (project in ('droprise','melori')),
 account_id text not null,
 operation_day date not null,
 entries jsonb not null check (jsonb_typeof(entries)='array'),
 fetched_at timestamptz not null default now(),
 primary key(project,account_id,operation_day)
);
revoke all on app_private.ozon_buyout_days from public;
