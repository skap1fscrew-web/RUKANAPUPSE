-- Один код с согласия владельца создаёт одну сессию. Значения секретов не храним.
create table if not exists app_private.ai_mcp_sessions (
  code_hash text primary key,
  grant_id uuid not null references app_private.ai_read_grants(id) on delete cascade,
  permissions jsonb not null,
  client_id text not null,
  resource text not null,
  scope text not null check (scope = 'analytics:read'),
  challenge text not null,
  code_until timestamptz not null default now() + interval '3 minutes',
  access_hash text unique,
  access_until timestamptz,
  refresh_hash text unique,
  used_refresh text[] not null default '{}',
  expires_at timestamptz not null
);
revoke all on app_private.ai_mcp_sessions from public;
