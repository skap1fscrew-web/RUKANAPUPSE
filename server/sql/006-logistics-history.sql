create table if not exists app_private.ozon_logistics_days (
 project text not null check(project in ('melori','droprise')),
 accrual_day date not null, updated_at timestamptz not null default now(),
 payload jsonb not null, primary key(project,accrual_day)
);
