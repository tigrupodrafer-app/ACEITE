'use strict';

function resolveSicDelivery(resolution) {
  if (resolution?.status !== 'VINCULADO_AO_PEDIDO' || resolution.confirmado !== true ||
      !['ARQCADEND', 'ARQES13_ENDERECO'].includes(resolution.fonte) ||
      !Array.isArray(resolution.candidatos)) return null;

  const fields = ['logradouro', 'numero', 'bairro', 'cidade', 'uf', 'cep', 'complemento'];
  const matches = resolution.candidatos.flatMap((candidate, candidateIndex) => {
    const address = candidate?.dados;
    if (candidate?.origem !== resolution.fonte || !address ||
        !address.logradouro?.trim() || !address.cidade?.trim() ||
        !/^[A-Z]{2}$/.test(address.uf || '') ||
        [address.logradouro, address.cidade].some(value => value.includes('\uFFFD')) ||
        !fields.every(field => address[field] === resolution.dados?.[field])) return [];
    return [{candidateIndex, address}];
  });
  return matches.length === 1 ? matches[0] : null;
}

function resolvePrincipalDelivery(resolution) {
  if (!['PRINCIPAL_AGUARDANDO_CONFIRMACAO', 'LOCAL_ENTREGA_REQUER_CONFERENCIA'].includes(resolution?.status) ||
      resolution.confirmado !== false || resolution.fonte != null || resolution.dados != null ||
      !Array.isArray(resolution.candidatos) ||
      resolution.candidatos.some(candidate => candidate?.origem === 'ARQES13_ENDERECO')) return null;
  const matches = resolution.candidatos.flatMap((candidate, candidateIndex) =>
    candidate?.origem === 'CAD_CADASTRO' ? [{candidateIndex, address: candidate.dados}] : []);
  if (matches.length !== 1) return null;
  const [principal] = matches;
  const address = principal.address;
  const fields = ['logradouro', 'numero', 'bairro', 'cidade', 'uf', 'cep'];
  return fields.every(field => String(address?.[field] ?? '').trim() &&
    !String(address[field]).includes('\uFFFD')) && /^[A-Z]{2}$/.test(address.uf) ? principal : null;
}

function formatDeliveryAddress(address) {
  return ['logradouro', 'numero', 'bairro', 'cidade', 'uf', 'cep', 'complemento']
    .map(field => String(address?.[field] ?? '').trim()).filter(Boolean).join(', ');
}

function deliveryForMirror(order, selection, requestId) {
  const resolution = order.enderecoEntregaResolucao;
  const linked = resolveSicDelivery(resolution);
  const selected = requestId && selection?.origem === 'V2' && selection.requestId === requestId
    ? resolution?.candidatos?.[selection.candidateIndex]?.dados : null;
  return formatDeliveryAddress(linked?.address ?? selected ?? resolvePrincipalDelivery(resolution)?.address) ||
    [order.localEntrega, order.enderecoEntrega].find(value => typeof value === 'string' && value.trim()) ||
    'Aguardando seleção do endereço';
}

module.exports = {resolveSicDelivery, resolvePrincipalDelivery, formatDeliveryAddress, deliveryForMirror};
