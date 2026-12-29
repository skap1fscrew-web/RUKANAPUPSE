-- Права выдают отдельно от веб-сессии. Пустая таблица никому не даёт доступ.
create table if not exists app_private.ai_read_grants (
  id uuid primary key,
  token_hash text unique not null check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references app_private.users(id) on delete cascade,
  project text not null check (project in ('droprise','melori')),
  markets text[] not null check (markets <@ array['ozon','wb','ym']),
  scopes text[] not null check (cardinality(scopes)>0 and scopes <@
    array['products','summary','rnp','ads','profit','stocks','purchases','tasks','costs','calculator']),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at>created_at and expires_at<=created_at+interval '90 days'),
  check (project='droprise' or not ('ym'=any(markets)))
);
revoke all on app_private.ai_read_grants from public;
