DO $$
DECLARE s jsonb := '{"pedidoCompleto":{"valores":{"total":551.41,"totalEfetivo":551.41},"itens":[{"item":1,"valorTotalEfetivo":551.41}],"cobranca":{"parcelas":[{"VALOR":551.41}]}},"itens":[{"item":1,"valorTotalEfetivo":551.41}],"validacao":{"financeiroV2":true,"identidadeConferida":true,"itensConferem":true,"parcelasConferem":true}}'; bad jsonb; n integer:=0;
BEGIN
 IF public.aceite_validar_financeiro_v2(s) IS DISTINCT FROM true THEN RAISE EXCEPTION 'valid fixture rejected'; END IF;
 FOR bad IN SELECT x FROM jsonb_array_elements(jsonb_build_array(
 jsonb_set(s,'{pedidoCompleto,valores,total}','530.10'),
 jsonb_set(s,'{pedidoCompleto,cobranca,parcelas,0,VALOR}','530.10'),
 jsonb_set(s,'{itens,0,valorTotalEfetivo}','-551.41'),
 jsonb_set(s,'{itens,0,item}','0'),
 jsonb_set(s,'{pedidoCompleto,itens,0,item}','2'),
 jsonb_set(s,'{validacao,financeiroV2}','false'),
 jsonb_set(s,'{pedidoCompleto,cobranca,parcelas}','[]'),
 s-'itens',
 jsonb_set(s,'{itens,0,valorTotalEfetivo}','"0xFF"'),
 jsonb_set(s,'{pedidoCompleto,valores,total}','null'),
 jsonb_set(jsonb_set(s,'{itens}',(s->'itens')||(s->'itens')),'{pedidoCompleto,itens}',(s->'itens')||(s->'itens'))
 )) x LOOP
 n:=n+1;
 IF public.aceite_validar_financeiro_v2(bad) IS DISTINCT FROM false THEN RAISE EXCEPTION 'invalid fixture % accepted',n; END IF;
 END LOOP;
 IF has_function_privilege('anon','public.aceite_validar_financeiro_v2(jsonb)','EXECUTE') OR has_function_privilege('authenticated','public.aceite_validar_financeiro_v2(jsonb)','EXECUTE') OR NOT has_function_privilege('service_role','public.aceite_validar_financeiro_v2(jsonb)','EXECUTE') THEN RAISE EXCEPTION 'invalid grants'; END IF;
 RAISE NOTICE 'PASS: 1 positive, % negative, 1 privilege check',n;
END $$;
