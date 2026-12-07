'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readAcceptanceSource } = require('../integrations/firebird/aceite-v2-source.cjs');

test('reúne monta espelho V2 com corte e preserva a barreira de aceite', async () => {
  const rows = [
    [{ ISOLAMENTO: 'SNAPSHOT' }],
    [{ PEDIDO: 345218, COD_EMPRESA: 6, TIPOC: 'C', CODIC: 123, TOTAL: 3531.58, DENTR: '2026-12-11', SEQENDENTREGA: 8 }],
    [{ ITEM: 1, SEQLANC: 1234, VTOT_GERAL: 3531.58 }],
    [{ PARCELA: 1, VENC: '2026-12-11T00:00:00Z', VALOR: 3531.58 }],
    [],
    [{ TIPOC: 'C', CODIGO: 123, TIPOE: 'E', STATUS: 'A', SEQENDE: 8, ENDERECO: 'Rua Teste', CIDADE: 'Cidade', UF: 'SP' }],
    [{ CODIC: 0, OBS1: 'Observação de teste' }],
    [{ SEQITEM: 1234, SEQOP: 7 }],
    [{ ITEM_LANCAMENTO: 1234, CODIGO_INTERNO: 4678, CODIGO_COMERCIAL: 6089, QTDE: 0.12 },
      { ITEM_LANCAMENTO: 9999, CODIGO_INTERNO: 123 }],
    [{ ITEM_LANCAMENTO: 1234, QTDE_METROS: 3.72 }],
  ];
  const tx = { commit: async () => {}, rollback: async () => {} };
  const pool = { release() {}, acquire: async () => ({
    startTransaction: async () => tx,
    executeQuery: async (transaction, sql, params) => {
      assert.equal(transaction, tx);
      if (sql.includes('FROM ARQCADEND')) assert.deepEqual(params, ['C', 123]);
      const result = rows.shift();
      return { fetchAsObject: async () => result, close: async () => {} };
    },
  }) };
  const result = await readAcceptanceSource(pool, 345218);
  assert.equal(result.enderecoEntrega.confirmado, true);
  assert.equal(result.cobranca.parcelas[0].VENC, '2026-12-11');
  assert.equal(result.observacoes.texto, 'Observação de teste');
  assert.equal(result.itens[0].pcp.ordens[0].SEQOP, 7);
  const composition = result.itens[0].pcp.composicao;
  assert.equal(composition.historicoFabricacao, false);
  assert.deepEqual(composition.componentes.map(c => c.codigoComercial), [6089]);
  assert.equal(result.pcp.especificacoes[0].QTDE_METROS, 3.72);
  assert.equal(result.validacao.aptoParaAceite, false);
  assert.equal(result.validacao.totalParcelas, 3531.58);
  assert.equal(result.metadados.transacao.isolamento, 'SNAPSHOT');
  assert.equal(rows.length, 0);
});
