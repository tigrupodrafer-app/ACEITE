begin;
do $$
declare s jsonb:='{"validacao":{"financeiroV2":true},"pedidoCompleto":{"valores":{"totalEfetivo":551.41}}}'; h text:=repeat('a',64); a text:='Rua Teste, 1, SP';
begin
 if public.aceite_token_confere_espelho_v2(s,s,a,a,'1','1',h,h) is distinct from true then raise exception 'valid token rejected'; end if;
 if public.aceite_token_confere_espelho_v2(s,jsonb_set(s,'{pedidoCompleto,valores,totalEfetivo}','530.10'),a,a,'1','1',h,h) is distinct from false then raise exception 'changed total accepted'; end if;
 if public.aceite_token_confere_espelho_v2(s,s,a,'Outro endereco','1','1',h,h) is distinct from false then raise exception 'changed address accepted'; end if;
 if public.aceite_token_confere_espelho_v2(s,s,a,a,'1','2',h,h) is distinct from false then raise exception 'changed revision accepted'; end if;
 if public.aceite_token_confere_espelho_v2(s,s,a,a,'1','1',h,repeat('b',64)) is distinct from false then raise exception 'changed legal hash accepted'; end if;
 if public.aceite_token_confere_espelho_v2(null,s,a,a,'1','1',h,h) is distinct from false then raise exception 'missing snapshot accepted'; end if;
 if public.aceite_token_confere_espelho_v2(s,s,'','', '1','1',h,h) is distinct from false then raise exception 'empty address accepted'; end if;
end $$;
rollback;
