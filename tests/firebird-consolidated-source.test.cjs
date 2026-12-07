'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { consultarConsolidado } = require('../integrations/firebird/adaptador-unificado-v2.cjs');

function sources() {
  return {
    legacy: { sucesso: true, pedido: {
      numero: 350980, empresa: 6, cliente: { codigo: 123 }, valores: { total: 551.41 },
      itens: [{ item: 1, codigoProduto: 9773, quantidade: 25.11, unidade: 'MT',
        valorTotal: 530.10, valorUnitario: 21.111, quantidadePecas: 3.72 }],
    }, validacao: {} },
    v2: {
      pedido: { PEDIDO: 350980, COD_EMPRESA: 6, CODIC: 123 },
      itens: [{ ITEM: 1, PRODUTO: 9773, QTDE: 25.11, UND: 'MT', VTOTAL: 530.10,
        VUNIT: 21.111, QTDE_PC: 3.72, VTOT_GERAL: 551.41 }],
      enderecoEntrega: { confirmado: false },
      cobranca: { parcelas: [{ TIPO_COBRANCA: 'Boleto' }] },
      datas: { entrega: '2026-12-11' }, observacoes: {}, pcp: {},
      validacao: { totalPedido: 551.41, totalItens: 551.41, totalParcelas: 551.41,
        itensConferem: true, parcelasConferem: true, aptoParaAceite: false },
      metadados: { transacao: { somenteLeitura: true, mesmaTransacao: true, isolamento: 'SNAPSHOT' } },
    },
  };
}

test('consulta a V2 por HTTPS e mantém a conferência com a API legada', async () => {
  const { legacy, v2 } = sources();
  const calls = [];
  const result = await consultarConsolidado(350980, {
    env: { FIREBIRD_API_URL: 'https://firebird.example.test', FIREBIRD_API_KEY: 'test-key' },
    fetchRequest: async (url, options) => {
      calls.push([url, options.headers?.['x-api-key']]);
      return Response.json(calls.length === 1 ? legacy : v2);
    },
  });
  assert.deepEqual(calls, [
    ['http://127.0.0.1:3101/api/pedidos/350980', undefined],
    ['https://firebird.example.test/api/v2/pedido/350980/aceite', 'test-key'],
  ]);
  assert.equal(result.pedido.itens[0].valorTotalEfetivo, 551.41);
  assert.equal(result.validacao.aptoParaAceite, false);
  assert.ok(result.validacao.pendencias.includes('CONFIRMAR_ENDERECO_ENTREGA'));
});

test('rejeita divergência entre a empresa legada e a fonte V2', async () => {
  const { legacy, v2 } = sources();
  v2.pedido.COD_EMPRESA = 3;
  await assert.rejects(consultarConsolidado(350980, {
    env: { FIREBIRD_API_KEY: 'test-key' },
    fetchRequest: async url => Response.json(url.includes(':3101') ? legacy : v2),
  }), /EMPRESA_DIVERGENTE/);
});
