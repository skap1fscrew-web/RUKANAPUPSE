create table if not exists app_private.ozon_finance_pilots (
 project text not null,
 account_id text not null,
 month date not null,
 payload jsonb not null,
 loaded_at timestamptz not null default now(),
 primary key(project,account_id,month),
 check (extract(day from month)=1)
);
revoke all on app_private.ozon_finance_pilots from public;
