'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { inspectOrder } = require('../integrations/firebird/probe-vps-snapshot.cjs');

function mockPool(fail = false) {
  const events = [];
  const transaction = {
    commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'),
  };
  const results = [
    [{ ISOLAMENTO: 'SNAPSHOT' }],
    [{ PEDIDO: 350980, COD_EMPRESA: 6, TIPOC: 'C', CODIC: 123, LIBERADO: 'S', TOTAL: 551.41, SEQENDENTREGA: null }],
    [{ ITEM: 1, VTOT_GERAL: 551.41 }],
    [{ PARCELA: 1, VALOR: 551.41 }],
    [{ REGISTROS: 0 }], [{ REGISTROS: 2 }], [{ REGISTROS: 0 }],
  ];
  const attachment = {
    startTransaction: async options => {
      events.push('begin');
      assert.deepEqual(options, { accessMode: 'READ_ONLY' });
      return transaction;
    },
    executeQuery: async (tx, sql, params) => {
      assert.equal(tx, transaction);
      assert.match(sql, /^SELECT /);
      assert.deepEqual(params, results.length === 7 ? [] : results.length === 2 ? ['C', 123] : ['350980']);
      const rows = results.shift();
      return {
        async fetchAsObject() {
          if (fail && results.length === 4) throw new Error('query failed');
          return rows;
        },
        async close() { events.push('close'); },
      };
    },
  };
  return { events, pool: {
    acquire: async () => attachment,
    release: (att, discard) => {
      assert.equal(att, attachment);
      events.push(discard ? 'discard' : 'release');
    },
  } };
}

test('concilia cabeçalho, itens e parcelas na mesma transação', async () => {
  const { pool, events } = mockPool();
  const result = await inspectOrder(pool, 350980);
  assert.equal(result.totalItensEfetivo, '551.41');
  assert.equal(result.itensConferem, true);
  assert.equal(result.parcelasConferem, true);
  assert.equal(result.locaisAtivosDoCliente, 2);
  assert.deepEqual(events, ['begin', 'close', 'close', 'close', 'close', 'close', 'close', 'close', 'commit', 'release']);
});

test('fecha o cursor e reutiliza a conexão após rollback bem-sucedido', async () => {
  const { pool, events } = mockPool(true);
  await assert.rejects(inspectOrder(pool, 350980), /query failed/);
  assert.deepEqual(events, ['begin', 'close', 'close', 'close', 'rollback', 'release']);
});
