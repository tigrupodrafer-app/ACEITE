begin;
do $$
declare rejected boolean:=false;
begin
 begin
  perform public.aceite_ativar_pedido_atomico('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','test',repeat('a',64));
 exception when raise_exception then
  if sqlerrm <> 'Espelho SIC invalido' then raise; end if;
  rejected:=true;
 end;
 if not rejected then raise exception 'Pedido inexistente foi ativado'; end if;
end $$;
insert into public.aceite_orders(id,origin,status,details,order_snapshot,sic_order_number,sic_company_id)
values('00000000-0000-0000-0000-000000000001','SIC_SUPRASYS','rascunho','{"draftOnly":true}','{}',350980,6);
do $$
declare rejected boolean:=false;
begin
 begin
  perform public.aceite_ativar_pedido_atomico('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','test',repeat('a',64));
 exception when raise_exception then
  if sqlerrm <> 'Espelho SIC invalido' then raise; end if;
  rejected:=true;
 end;
 if not rejected then raise exception 'Espelho incompleto foi ativado'; end if;
 if exists(select 1 from public.aceite_orders where status <> 'rascunho') or exists(select 1 from public.aceite_audit_events) then
  raise exception 'Ativacao rejeitada alterou dados';
 end if;
end $$;
rollback;
