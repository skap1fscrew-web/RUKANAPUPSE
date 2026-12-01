# Где искать код

Сначала используйте `rg -n` по имени компонента или функции, затем читайте нужный участок. Не нужно загружать целиком AssortmentTable.jsx.

| Задача | Файл и ориентир поиска |
| --- | --- |
| Вход и переключение проектов | src/App.jsx |
| HTTP-запросы и опрос изменений Timeweb | src/lib/timeweb.js |
| Построчная загрузка и очередь записи | src/lib/cloud.js |
| Выбор провайдера (историческое название файла) | src/lib/supabase.js |
| Сохранение задач | src/AssortmentTable.jsx: syncedJobsRef, persistPendingJobs |
| Карточка задачи | src/AssortmentTable.jsx: JobEditor |
| Колонки задач | src/AssortmentTable.jsx: KanbanBoard |
| Раздел задач и фильтры | src/AssortmentTable.jsx: TasksView |
| Товары и общий интерфейс | src/AssortmentTable.jsx: AssortmentTable |
| Таблица РНП | src/AssortmentTable.jsx: RnpOverview |
| Сверки | src/ReconciliationBoard.jsx |
| Форма блогера | src/TelegramBloggerForm.jsx |
| Серверные маршруты | server/app.mjs |
| SQL-запросы и события | server/data.mjs |
| Авторизация | server/auth.mjs |
| Сборка интеграций | server/scripts/build-functions.mjs |
| Публикация и откат | deploy/publish.sh |

Большой компонент пока сохранён: выделять его части следует отдельными небольшими изменениями с проверкой поведения. Архивные инструкции не описывают текущую инфраструктуру.

Калькулятор Ozon: `src/lib/ozonEconomics.js` (формулы),
`src/AssortmentTable.jsx: CardTasksModal` (поля и превью),
`server/ozon-tariff.mjs` (текущий тариф FBO).
