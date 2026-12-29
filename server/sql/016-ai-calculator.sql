-- Только расширение списка допустимых прав. Выдача индивидуальна.
alter table app_private.ai_read_grants
 drop constraint ai_read_grants_scopes_check,
 add constraint ai_read_grants_scopes_check check (cardinality(scopes)>0 and scopes <@
   array['products','summary','rnp','ads','profit','stocks','purchases','tasks','costs','calculator']);
