DO $$
DECLARE s jsonb := '{"pedidoCompleto":{"valores":{"subtotal":100,"desconto":10,"total":95},"frete":5},"validacao":{"valido":true,"somaItens":100}}';
 v jsonb := '{"pedidoCompleto":{"valores":{"total":551.41,"totalEfetivo":551.41},"itens":[{"item":1,"valorTotalEfetivo":551.41}],"cobranca":{"parcelas":[{"VALOR":551.41}]}},"itens":[{"item":1,"valorTotalEfetivo":551.41}],"validacao":{"financeiroV2":true,"identidadeConferida":true,"itensConferem":true,"parcelasConferem":true}}';
BEGIN
 IF public.aceite_validar_financeiro_snapshot(s) IS DISTINCT FROM true THEN RAISE EXCEPTION 'V1 rejected'; END IF;
 IF public.aceite_validar_financeiro_snapshot(v) IS DISTINCT FROM true THEN RAISE EXCEPTION 'V2 rejected'; END IF;
 IF public.aceite_validar_financeiro_snapshot(jsonb_set(s,'{pedidoCompleto,valores,total}','95.02')) IS DISTINCT FROM true THEN RAISE EXCEPTION 'V1 tolerance rejected'; END IF;
 IF public.aceite_validar_financeiro_snapshot(jsonb_set(s,'{pedidoCompleto,valores,total}','95.03')) IS DISTINCT FROM false THEN RAISE EXCEPTION 'V1 mismatch accepted'; END IF;
 IF public.aceite_validar_financeiro_snapshot(jsonb_set(s,'{validacao,financeiroV2}','false')) IS DISTINCT FROM false THEN RAISE EXCEPTION 'V2 downgrade accepted'; END IF;
 IF public.aceite_validar_financeiro_snapshot(jsonb_set(s,'{pedidoCompleto,enderecoEntregaResolucao}','{}')) IS DISTINCT FROM false THEN RAISE EXCEPTION 'V2 address marker bypass'; END IF;
 IF public.aceite_validar_financeiro_snapshot(jsonb_set(v,'{pedidoCompleto,cobranca,parcelas,0,VALOR}','551.40')) IS DISTINCT FROM false THEN RAISE EXCEPTION 'V2 mismatch accepted'; END IF;
 IF public.aceite_validar_financeiro_snapshot(NULL) IS DISTINCT FROM false THEN RAISE EXCEPTION 'null accepted'; END IF;
 IF has_function_privilege('anon','public.aceite_validar_financeiro_snapshot(jsonb)','EXECUTE') OR has_function_privilege('authenticated','public.aceite_validar_financeiro_snapshot(jsonb)','EXECUTE') OR NOT has_function_privilege('service_role','public.aceite_validar_financeiro_snapshot(jsonb)','EXECUTE') THEN RAISE EXCEPTION 'invalid grants'; END IF;
 RAISE NOTICE 'PASS: 9 snapshot compatibility checks';
END $$;
