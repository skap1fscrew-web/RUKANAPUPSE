create table if not exists app_private.ozon_returns_history (
 project text primary key check(project in ('melori','droprise')),
 updated_at timestamptz not null default now(),payload jsonb not null
);
create table if not exists app_private.ozon_redemption_finance_days (
 project text not null, accrual_day date not null, updated_at timestamptz not null default now(),
 payload jsonb not null, primary key(project,accrual_day)
);
