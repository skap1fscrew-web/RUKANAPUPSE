create table if not exists app_private.product_abc_review (
  project text primary key check (project in ('droprise', 'melori')),
  payload jsonb not null default '{}'::jsonb
);
