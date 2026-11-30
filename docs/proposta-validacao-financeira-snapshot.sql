-- Proposed shared financial gate; does not authorize activation or signature.
-- Requires proposta-validador-financeiro-v2.sql first.
CREATE OR REPLACE FUNCTION public.aceite_validar_financeiro_snapshot(s jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE p jsonb:=s->'pedidoCompleto'; v jsonb:=s->'validacao';
 subtotal numeric; desconto numeric; frete numeric; total numeric; soma numeric;
BEGIN
 IF v ? 'financeiroV2' OR p ? 'enderecoEntregaResolucao' THEN
   RETURN public.aceite_validar_financeiro_v2(s);
 END IF;
 IF v->'valido' IS DISTINCT FROM 'true'::jsonb THEN RETURN false; END IF;
 IF coalesce(p->'valores'->>'subtotal','') !~ '^[0-9]+([.][0-9]+)?$'
 OR coalesce(p->'valores'->>'total','') !~ '^[0-9]+([.][0-9]+)?$'
 OR coalesce(p->'valores'->>'desconto','0') !~ '^[0-9]+([.][0-9]+)?$'
 OR coalesce(p->>'frete','0') !~ '^[0-9]+([.][0-9]+)?$'
 OR coalesce(v->>'somaItens','') !~ '^[0-9]+([.][0-9]+)?$' THEN RETURN false; END IF;
 subtotal:=(p->'valores'->>'subtotal')::numeric;
 desconto:=coalesce((p->'valores'->>'desconto')::numeric,0);
 frete:=coalesce((p->>'frete')::numeric,0);
 total:=(p->'valores'->>'total')::numeric;
 soma:=(v->>'somaItens')::numeric;
 RETURN coalesce(total>0 AND desconto<=subtotal AND abs(subtotal-soma)<=0.02 AND abs(total-(subtotal-desconto+frete))<=0.02,false);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.aceite_validar_financeiro_snapshot(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aceite_validar_financeiro_snapshot(jsonb) TO service_role;
