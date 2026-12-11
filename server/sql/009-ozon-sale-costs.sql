create table if not exists app_private.ozon_sale_costs (
 project text not null check (project in ('droprise','melori')),
 account_id text not null,
 sale_id text not null,
 sku text not null,
 posting text,
 sale_day date not null,
 source_day date not null,
 unit_cost numeric not null check (unit_cost >= 0),
 approximate boolean not null,
 primary key (project,account_id,sale_id,sku,sale_day)
);
create index if not exists ozon_sale_costs_posting on app_private.ozon_sale_costs(project,account_id,posting,sku)
 where posting is not null;
revoke all on app_private.ozon_sale_costs from public;
