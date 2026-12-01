-- Рабочая очередь, отдельные отправления и дневная история цен покупателя.
-- Закрытый кэш: не включается в загрузку настроек браузером и поток событий UI.
create table if not exists app_private.ozon_buyer_price_cache (
 project text not null check(project in ('melori','droprise')),
 key text not null,
 payload jsonb not null,
 updated_at timestamptz not null default now(),
 primary key(project,key)
);
