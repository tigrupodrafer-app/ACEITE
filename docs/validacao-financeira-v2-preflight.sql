-- Read-only preflight. Run in the target database before designing a migration.
-- No customer records, credentials, DDL or DML are returned/executed.
BEGIN READ ONLY;
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_functiondef(p.oid) AS definition,
       p.prosecdef AS security_definer, p.proacl AS privileges
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN (
 'aceite_ativar_pedido_atomico','aceite_emitir_token_atomico',
 'aceite_confirmar_assinatura','aceite_atualizar_rascunho_sic')
ORDER BY p.proname, arguments;
SELECT tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname='public'
AND tablename IN ('aceite_orders','aceite_sic_requests','aceite_audit_events')
ORDER BY tablename, policyname;
ROLLBACK;
