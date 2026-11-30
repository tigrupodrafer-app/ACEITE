'use strict';
const { jsPDF } = require('jspdf');
const legal = require('../../src/lib/legalTermRevised.json');
const { requireStaff, supabaseFetch, onlyMethod, handleError } = require('./_lib/backend.cjs');
const { validateV2 } = require('./_lib/sic-v2-validation.cjs');
const invalid = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
function formatBRL(v) {
  const n = Number(v);
  return (typeof v === 'number' || typeof v === 'string') && String(v).trim() !== '' && Number.isFinite(n) ? n.toLocaleString('pt-BR', {
    style: 'currency', currency: 'BRL',
  }) : 'Nao informado';
}
function clean(value) {
  return String(value ?? 'Nao informado')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\r\n\t\u0000-\u001f]/g, ' ').slice(0, 400);
}
function display(value) {
  if ((typeof value !== 'string' && typeof value !== 'number') || String(value).trim() === '') return 'Nao informado';
  return clean(value);
}
function quantity(value) {
  const n = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(n)
    ? n.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : 'Nao informado';
}
function dateBR(value) {
  if (!value) return 'Nao informada';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? clean(value) :
    new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(d);
}
function pdfForReview(order, version) {
  const snapshot = order.order_snapshot;
  const pedido = snapshot.pedidoCompleto;
  const items = snapshot.itens;
  const validacao = snapshot.validacao;
  if (!pedido || !Array.isArray(items) || !items.length || items.length > 200 ||
      validacao?.financeiroV2 !== true || String(pedido.numero) !== String(order.sic_order_number) ||
      Number(pedido.empresa) !== Number(order.sic_company_id)) {
    throw invalid('O rascunho SIC esta incompleto ou inconsistente', 422);
  }
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const w = pdf.internal.pageSize.getWidth();
  const h = pdf.internal.pageSize.getHeight();
  const margin = 17;
  let y = 26;
  function header() {
    pdf.setTextColor(160, 0, 0);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.text('HOMOLOGACAO V2 - NAO ASSINAR / NAO ENVIAR', margin, 12);
    pdf.setDrawColor(160, 0, 0);
    pdf.line(margin, 15, w - margin, 15);
    pdf.setTextColor(20, 20, 20);
  }
  function p(str, opts = {}) {
    const size = opts.size || 10;
    pdf.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(clean(str), w - margin * 2);
    for (const line of lines) {
      if (y > h - 25) { pdf.addPage(); header(); y = 26; }
      pdf.text(line, margin, y);
      y += size >= 12 ? 7.3 : 5.6;
    }
    y += opts.after ?? 2.5;
  }
  header();
  p('ACEITE DRAFER - DOCUMENTO DE REVISAO DO PEDIDO', { size: 14, bold: true });
  p('Versao documental: ' + version + ' | Documento nao aprovado juridicamente.', { bold: true });
  p('Esta copia e exclusivamente para conferencia administrativa. Nao e aceite, contrato assinado nem autorizacao de fabricacao.');
  p('Pedido: ' + order.order_number + ' | Empresa SIC: ' + order.sic_company_id, { bold: true });
  p('Empresa: ' + display(pedido.nomeEmpresa || pedido.razaoSocialEmpresa) + ' | Telefone: ' + display(pedido.telefoneEmpresa));
  p('Tipo de venda: ' + display(pedido.tipoVenda || pedido.tipoVendaDescricao || pedido.tipoVendaCodigo) + ' | Tabela: ' + display(pedido.tabelaPreco));
  p('Cliente: ' + order.client_name);
  p('Telefone cliente: ' + display(pedido.cliente?.telefone || pedido.telefoneCliente));
  p('Documento cliente: ' + display(pedido.cliente?.cnpj || pedido.cliente?.cpf || pedido.cliente?.cnpjCpf || pedido.cnpjCpf));
  p('Comprador: ' + display(pedido.cliente?.comprador || pedido.comprador) + ' | E-mail: ' + display(pedido.cliente?.email || pedido.emailCliente));
  p('Endereco: ' + display(pedido.cliente?.endereco || pedido.endereco) + ' | Numero: ' + display(pedido.cliente?.numeroEndereco));
  p('Bairro: ' + display(pedido.cliente?.bairro || pedido.bairro) + ' | CEP: ' + display(pedido.cliente?.cep || pedido.cep));
  p('Cidade: ' + display(pedido.cliente?.cidade || pedido.cidade) + ' | UF: ' + display(pedido.cliente?.estado || pedido.estado));
  p('Local de entrega: ' + display(pedido.localEntrega || pedido.enderecoEntrega));
  p('Condicao de pagamento: ' + display(pedido.condicaoPagamento || pedido.condicoesPagamento || pedido.codigoCondicaoPagamentoCadastral));
  p('Forma de cobranca: ' + display(pedido.formaCobranca || pedido.formaPagamento));
  p('Observacoes SIC (uso interno):');
  const obs = pedido.observacoes;
  if (typeof obs === 'string') p(display(obs));
  else if (obs && typeof obs === 'object') {
    const entries = Object.entries(obs).filter(([,v])=>typeof v==='string'&&v.trim());
    if (!entries.length) p('Sem observacoes textuais informadas.');
    for (const [k,v] of entries) p(k + ': ' + v);
  } else p('Nao informadas.');
  p('Resolucao de entrega: ' + display(pedido.enderecoEntregaResolucao?.status));
  p('Pendencias SIC (assinatura bloqueada):');
  for (const item of validacao.pendencias) p(typeof item==='string'?item:display(item?.mensagem ?? item?.codigo));
  p('Codigo do cliente: ' + clean(pedido.cliente?.codigo));
  p('Data do pedido: ' + dateBR(pedido.dataPedido));
  p('Previsao de entrega: ' + dateBR(pedido.dataEntrega));
  p('Situacao SIC: ' + clean(pedido.situacao) + ' | Liberado: ' + clean(pedido.liberado));
  p('1. ITENS CONSULTADOS NO SIC', { size: 12, bold: true });
  for (const [index, item] of items.entries()) {
    p((index + 1) + '. ' + clean(item.descricao), { bold: true });
    p('Codigo de impressao: ' + display(item.codigoProdutoImpressao ?? item.codigoImpressao) +
      ' | Codigo comercial: ' + display(item.codigoProdutoComercial) +
      ' | Sequencia interna: ' + clean(item.codigoProdutoInterno ?? item.codigoProduto) +
      ' | Referencia fornecedor: ' + clean(item.referenciaFornecedor));
    p('Quantidade comercial: ' + quantity(item.quantidade) + ' ' + display(item.unidade) +
      ' | Peso KG: ' + quantity(item.pesoLiquidoKg ?? item.pesoBrutoKg) +
      ' | Quantidade pecas: ' + quantity(item.quantidadePecas));
    p('Valor unitario base: ' + formatBRL(item.valorUnitario) +
      ' | Por peca: ' + formatBRL(item.valorUnitarioPeca) +
      ' | Total item: ' + formatBRL(item.valorTotalEfetivo));
  }
  p('Frete: ' + formatBRL(pedido.valores?.frete ?? pedido.frete));
  p('Subtotal: ' + formatBRL(pedido.valores?.subtotal) +
    ' | Desconto: ' + formatBRL(pedido.valores?.desconto) +
    ' | Total: ' + formatBRL(pedido.valores?.totalEfetivo), { bold: true });
  p('Conferencia aritmetica: ' + (validacao.financeiroV2 === true ? 'APROVADA' : 'PENDENTE'));

  for (const [index, parcela] of pedido.cobranca.parcelas.entries()) p('Parcela ' + (index + 1) + ': ' + formatBRL(parcela.VALOR));
  pdf.addPage(); header(); y = 26;
  p('GRUPO DRAFER - ' + legal.title, { size: 13, bold: true });
  p('Versao juridica: ' + legal.version + ' - minuta para homologacao unica.', { bold: true });
  for (const [index, section] of legal.sections.entries()) {
    if (y > h - 40) { pdf.addPage(); header(); y = 26; }
    p((index + 1) + '. ' + section[0], { size: 12, bold: true, after: 4 });
    for (const paragraph of section[1]) p(paragraph);
    y += 3;
  }
  p('DECLARACAO DE CONFERENCIA E ACEITE - SOMENTE MINUTA', { size: 12, bold: true });
  for (const paragraph of legal.consent) p(paragraph);
  p('NAO ASSINAR - NAO ENVIAR AO CLIENTE - NAO AUTORIZA FABRICACAO.', { bold: true });
  const count = pdf.getNumberOfPages();
  for (let i = 1; i <= count; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(160, 0, 0);
    pdf.text('MINUTA DE REVISAO v' + version + ' - Pagina ' + i + '/' + count, margin, h - 9);
  }
  return Buffer.from(pdf.output('arraybuffer'));
}

exports.handler = async event => {
 try {
  onlyMethod(event, 'POST');
  const {authUser} = await requireStaff(event, {allowedRoles:['admin','vendedor','aprovador']});
  if ((event.body || '').length > 512) throw invalid('Requisicao invalida');
  let input; try { input = JSON.parse(event.body || '{}'); } catch { throw invalid('JSON invalido'); }
  if (typeof input?.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input?.requestId || '')) throw invalid('Consulta invalida');
  const rows = await supabaseFetch('/rest/v1/aceite_sic_requests?id=eq.'+input.requestId+'&requested_by=eq.'+authUser.id+'&status=eq.completed&select=order_number,finished_at,result&limit=1');
  const q = rows?.[0];
  const age = Date.now()-Date.parse(q?.finished_at);
  if (!q?.result || !Number.isFinite(age) || age > 1800000 || age < -60000) throw invalid('Consulta expirada ou indisponivel',409);
  validateV2(q.result,q.order_number);
  const p=q.result.pedidoCompleto;
  const bytes=pdfForReview({order_snapshot:q.result,order_number:q.order_number,sic_order_number:q.order_number,sic_company_id:p.empresa,client_name:p.cliente?.nome},1);
  if(bytes.length>4*1024*1024) throw invalid('Documento muito grande',422);
  return {statusCode:200,headers:{'Content-Type':'application/pdf','Cache-Control':'private, no-store','Content-Disposition':'attachment; filename="DRAFER-homologacao-v2.pdf"'},isBase64Encoded:true,body:bytes.toString('base64')};
 } catch(error){return handleError(error);}
};
