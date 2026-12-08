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

function formatDeliveryAddress(address) {
  return ['logradouro', 'numero', 'bairro', 'cidade', 'uf', 'cep', 'complemento']
    .map(field => String(address?.[field] ?? '').trim()).filter(Boolean).join(', ');
}

function deliveryForMirror(order, selection, requestId) {
  const resolution = order.enderecoEntregaResolucao;
  const linked = resolveSicDelivery(resolution);
  const selected = requestId && selection?.origem === 'V2' && selection.requestId === requestId
    ? resolution?.candidatos?.[selection.candidateIndex]?.dados : null;
  return formatDeliveryAddress(linked?.address ?? selected) ||
    [order.localEntrega, order.enderecoEntrega].find(value => typeof value === 'string' && value.trim()) ||
    'Aguardando seleção do endereço';
}

module.exports = {resolveSicDelivery, formatDeliveryAddress, deliveryForMirror};
