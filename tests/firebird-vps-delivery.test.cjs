'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolveDelivery } = require('../integrations/firebird/delivery-v2.cjs');

const address = { ENDERECO: 'Rua teste', CIDADE: 'Junqueirópolis', UF: 'SP' };
const location = { ...address, CODIGO: 123, TIPOC: 'C', TIPOE: 'E', STATUS: 'A', SEQENDE: 900 };
const header = { TIPOC: 'C', CODIC: 123 };

test('endereço cadastral fica disponível para confirmação sem assumir vínculo', () => {
  const delivery = resolveDelivery({ header, orderAddresses: [], customerLocations: [], customerAddress: address });
  assert.equal(delivery.status, 'PRINCIPAL_AGUARDANDO_CONFIRMACAO');
  assert.equal(delivery.confirmado, false);
  assert.equal(delivery.candidatos[0].dados.logradouro, address.ENDERECO);
});

test('só vincula local ativo e pertencente ao cliente do pedido', () => {
  const data = { header: { ...header, SEQENDENTREGA: 900 }, orderAddresses: [], customerAddress: address };
  const delivery = resolveDelivery({ ...data, customerLocations: [location] });
  assert.equal(delivery.status, 'VINCULADO_AO_PEDIDO');
  assert.equal(delivery.fonte, 'ARQCADEND');
  for (const row of [{ ...location, CODIGO: 456 }, { ...location, STATUS: 'I' }]) {
    assert.equal(resolveDelivery({ ...data, customerLocations: [row] }).confirmado, false);
  }
});

test('endereço duplicado gravado no pedido exige conferência', () => {
  const delivery = resolveDelivery({
    header: { ...header, SEQENDENTREGA: 900 },
    orderAddresses: [address, { ...address, ENDERECO: 'Outra rua' }],
    customerLocations: [location], customerAddress: address,
  });
  assert.equal(delivery.status, 'LOCAL_ENTREGA_REQUER_CONFERENCIA');
  assert.equal(delivery.dados, null);
});
