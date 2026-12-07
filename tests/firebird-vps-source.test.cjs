'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readAcceptanceDraft } = require('../integrations/firebird/aceite-v2-source.cjs');

test('reúne financeiro e entrega sem homologar observações ou PCP incompletos', async () => {
  const rows = [
    [{ ISOLAMENTO: 'SNAPSHOT' }],
    [{ PEDIDO: 345218, COD_EMPRESA: 6, TIPOC: 'C', CODIC: 123, TOTAL: 3531.58, SEQENDENTREGA: 8 }],
    [{ ITEM: 1, VTOT_GERAL: 3531.58 }],
    [{ PARCELA: 1, VENC: '2026-12-11T00:00:00Z', VALOR: 3531.58 }],
    [],
    [{ TIPOC: 'C', CODIGO: 123, TIPOE: 'E', STATUS: 'A', SEQENDE: 8, ENDERECO: 'Rua Teste', CIDADE: 'Cidade', UF: 'SP' }],
    [{ REGISTROS: 1 }],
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
  const result = await readAcceptanceDraft(pool, 345218);
  assert.equal(result.enderecoEntrega.confirmado, true);
  assert.equal(result.cobranca.parcelas[0].VENC, '2026-12-11');
  assert.equal(result.diagnostico.candidatosObservacoes, 1);
  assert.equal(result.aptoParaAceite, false);
  assert.equal(result.validacao, undefined);
  assert.equal(rows.length, 0);
});
