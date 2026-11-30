# AllPlugs — рабочий проект

Рабочий сайт https://allplugs.ru/. Сервер, API и PostgreSQL — Timeweb в Москве. Supabase для AllPlugs больше не используем.

Рабочая папка /Users/kapitinsergey/Documents/Codex/allplugs-timeweb, ветка codex/timeweb-migration. Не публиковать старую main.

После push сервер раз в минуту проверяет ветку, собирает Docker-образ с VITE_DATA_PROVIDER=timeweb и публикует его. При неуспешном healthcheck возвращает предыдущий образ. Настройка — deploy/publish.sh и systemd timer allplugs-publish.

Секреты только в /opt/allplugs/server/.env и защищённой локальной папке вне Git. Отдельные Закупки не переносим.
