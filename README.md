# AllPlugs

Рабочий сайт: https://allplugs.ru/. Интерфейс React, сервер Node.js, PostgreSQL на Timeweb в Москве. Для AllPlugs Supabase больше не используется.

## Работа из VS Code

Рабочая папка `allplugs-timeweb`, ветка `codex/timeweb-migration`. После коммита и синхронизации с Git сервер проверяет ветку раз в минуту, собирает приложение и обновляет сайт. Старое приложение App Platform приостановлено. Не публиковать старую ветку main.

## Карта проекта

| Каталог | Назначение |
| --- | --- |
| src | Интерфейс и клиент API |
| server | HTTP API, вход, PostgreSQL, Docker |
| server/sql | Рабочая схема PostgreSQL |
| supabase/functions | Исходники интеграций, собираемые для Node.js на Timeweb. Название историческое |
| telegram-relay | Шлюз Telegram |
| deploy | Автопубликация на существующий сервер |
| tests, server/tests | Проверки клиента и сервера |
| docs/archive | Старые инструкции и история миграции. Не использовать для настройки production |

`schema.sql` — историческая схема. Рабочая схема находится в `server/sql`.

## Сборка

```sh
npm ci
VITE_DATA_PROVIDER=timeweb npm run build
npm --prefix server ci
npm --prefix server run build
```

Dockerfile задаёт Timeweb автоматически. Браузеру не передаются реквизиты PostgreSQL. Серверные секреты находятся вне Git.

Для навигации по большому компоненту см. `docs/CODE-MAP.md`. Изменения схемы БД и инфраструктуры требуют отдельного рассмотрения. Отдельный сервис «Закупки» исключён из переноса.
