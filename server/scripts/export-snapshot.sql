-- Только основная база RNP; не запускать для Zakupki. Результат содержит закрытые данные.
select jsonb_build_object('format',1,'source','ubfqwbdvrynbmydmcysp','exported_at',now(),
 'tables',jsonb_build_object(
'products',(select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') from public.products t),
'jobs',(select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') from public.jobs t),
'settings',(select coalesce(jsonb_agg(to_jsonb(t) order by key),'[]') from public.settings t),
'droprise_products',(select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') from public.droprise_products t),
'droprise_jobs',(select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') from public.droprise_jobs t),
'droprise_settings',(select coalesce(jsonb_agg(to_jsonb(t) order by key),'[]') from public.droprise_settings t),
'allowed_emails',(select coalesce(jsonb_agg(to_jsonb(t) order by email),'[]') from public.allowed_emails t),
'telegram_blogger_requests',(select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') from public.telegram_blogger_requests t)),
 'users',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'password_hash',coalesce(encrypted_password,''),'disabled',coalesce(banned_until>now(),false),'created_at',created_at) order by id),'[]') from auth.users)) as snapshot;
