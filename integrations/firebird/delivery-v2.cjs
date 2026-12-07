'use strict';

const scalar = value => String(value ?? '').trim() || null;

function address(row) {
  return {
    logradouro: scalar(row?.ENDERECO),
    numero: scalar(row?.ENDE_NRO),
    bairro: scalar(row?.BAIRRO),
    cidade: scalar(row?.CIDADE),
    uf: scalar(row?.UF),
    cep: scalar(row?.CEP),
    complemento: scalar(row?.COMPLEMENTO),
  };
}

function complete(data) {
  return Boolean(data.logradouro && data.cidade && /^[A-Z]{2}$/.test(data.uf || ''));
}

function resolveDelivery({ header, orderAddresses, customerLocations, customerAddress }) {
  const candidates = [];
  for (const row of orderAddresses) {
    const dados = address(row);
    if (complete(dados)) candidates.push({ origem: 'ARQES13_ENDERECO', dados });
  }
  const linkedId = scalar(header.SEQENDENTREGA);
  const linked = [];
  for (const row of customerLocations) {
    if (scalar(row.TIPOC) !== scalar(header.TIPOC) ||
        scalar(row.CODIGO) !== scalar(header.CODIC) ||
        scalar(row.TIPOE) !== 'E' || scalar(row.STATUS) !== 'A') continue;
    const dados = { ...address(row), descricaoLocal: scalar(row.DESCRICAO) };
    if (!complete(dados)) continue;
    const candidate = { origem: 'ARQCADEND', sequencia: scalar(row.SEQENDE), dados };
    candidates.push(candidate);
    if (linkedId && candidate.sequencia === linkedId) linked.push(candidate);
  }
  const registered = address(customerAddress);
  if (complete(registered)) candidates.push({ origem: 'CAD_CADASTRO', dados: registered });

  const explicit = candidates.filter(candidate => candidate.origem === 'ARQES13_ENDERECO');
  const chosen = orderAddresses.length === 1 && explicit.length === 1 ? explicit[0]
    : orderAddresses.length === 0 && linked.length === 1 ? linked[0] : null;
  return {
    status: chosen ? 'VINCULADO_AO_PEDIDO'
      : candidates.length === 1 && candidates[0].origem === 'CAD_CADASTRO'
        ? 'PRINCIPAL_AGUARDANDO_CONFIRMACAO' : 'LOCAL_ENTREGA_REQUER_CONFERENCIA',
    fonte: chosen?.origem ?? null,
    confirmado: Boolean(chosen),
    dados: chosen?.dados ?? null,
    candidatos: candidates,
  };
}

module.exports = { resolveDelivery };
