-- PROPOSTA PARA HOMOLOGACAO. Nao aplicar automaticamente em producao.
-- Valida somente a consistencia financeira, nunca autoriza assinatura.
CREATE OR REPLACE FUNCTION public.aceite_validar_financeiro_v2(s jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE p jsonb := s->'pedidoCompleto'; v jsonb := s->'validacao';
 i jsonb := s->'itens'; j jsonb := p->'itens'; parcelas jsonb := p->'cobranca'->'parcelas';
 total numeric; item_sum numeric; parcela_sum numeric;
BEGIN
 IF v->'financeiroV2' IS DISTINCT FROM 'true'::jsonb
 OR v->'identidadeConferida' IS DISTINCT FROM 'true'::jsonb
 OR v->'itensConferem' IS DISTINCT FROM 'true'::jsonb
 OR v->'parcelasConferem' IS DISTINCT FROM 'true'::jsonb
 OR jsonb_typeof(i) IS DISTINCT FROM 'array'
 OR jsonb_typeof(j) IS DISTINCT FROM 'array'
 OR jsonb_typeof(parcelas) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(i) NOT BETWEEN 1 AND 200
 OR jsonb_array_length(i) <> jsonb_array_length(j)
 OR jsonb_array_length(parcelas)=0 THEN RETURN false; END IF;
 IF coalesce(p->'valores'->>'total','') !~ '^[0-9]+([.][0-9]{1,2})?$'
 OR coalesce(p->'valores'->>'totalEfetivo','') !~ '^[0-9]+([.][0-9]{1,2})?$'
 THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(i||j) x
 WHERE coalesce(x->>'item','') !~ '^[0-9]+$'
 OR coalesce(x->>'valorTotalEfetivo','') !~ '^[0-9]+([.][0-9]{1,2})?$')
 OR EXISTS (SELECT 1 FROM jsonb_array_elements(parcelas) x
 WHERE coalesce(x->>'VALOR','') !~ '^[0-9]+([.][0-9]{1,2})?$')
 THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(i) x WHERE (x->>'item')::numeric <= 0)
 OR (SELECT count(DISTINCT (x->>'item')::numeric) FROM jsonb_array_elements(i) x) <> jsonb_array_length(i)
 OR EXISTS (SELECT 1 FROM jsonb_array_elements(i) WITH ORDINALITY a(x,n)
 JOIN jsonb_array_elements(j) WITH ORDINALITY b(y,n) USING(n)
 WHERE (a.x->>'item')::numeric <> (b.y->>'item')::numeric
 OR (a.x->>'valorTotalEfetivo')::numeric <> (b.y->>'valorTotalEfetivo')::numeric)
 THEN RETURN false; END IF;
 total := (p->'valores'->>'total')::numeric;
 SELECT sum((x->>'valorTotalEfetivo')::numeric) INTO item_sum FROM jsonb_array_elements(i) x;
 SELECT sum((x->>'VALOR')::numeric) INTO parcela_sum FROM jsonb_array_elements(parcelas) x;
 RETURN coalesce(total>0 AND total=(p->'valores'->>'totalEfetivo')::numeric AND total=item_sum AND total=parcela_sum,false);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.aceite_validar_financeiro_v2(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aceite_validar_financeiro_v2(jsonb) TO service_role;
