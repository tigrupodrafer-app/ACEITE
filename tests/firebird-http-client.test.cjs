'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFirebirdClient } = require('../integrations/firebird/client.cjs');

test('health valida Firebird e pedido usa GET com a credencial configurada', async () => {
  const calls = [];
  const api = createFirebirdClient({ FIREBIRD_API_KEY: 'test-key' }, async (url, opts) => {
    calls.push([url, opts]);
    return Response.json({ status: 'ok', bancoVerificado: true });
  });
  await api.health();
  await api.pedidoCompleto(350980);
  await api.itensRaw(350980);
  assert.deepEqual(calls.map(([url]) => url), [
    'http://127.0.0.1:13005/health',
    'http://127.0.0.1:13005/api/pedido/350980/completo',
    'http://127.0.0.1:13005/api/pedido/350980/itens-raw',
  ]);
  assert.equal(calls[0][1].headers['x-api-key'], undefined);
  assert.equal(calls[1][1].headers['x-api-key'], 'test-key');
  assert.equal(calls[1][1].method, 'GET');
  assert.equal(calls[1][1].redirect, 'error');
  assert.throws(() => api.pedidoCompleto('350980/../clientes'), /Número de pedido inválido/);
});

test('permite Bearer via HTTPS e oculta o conteúdo de erros remotos', async () => {
  for (const status of [401, 403, 404, 429, 503]) {
    const api = createFirebirdClient({
      FIREBIRD_API_URL: 'https://erp.example.test/firebird',
      FIREBIRD_API_KEY: 'secret-fixture',
      FIREBIRD_API_AUTH_HEADER: 'authorization',
    }, async (url, { headers }) => {
      assert.equal(url, 'https://erp.example.test/firebird/api/pedido/1/completo');
      assert.equal(headers.authorization, 'Bearer secret-fixture');
      return new Response('secret-fixture', { status });
    });
    await assert.rejects(api.pedidoCompleto(1), error =>
      error.status === status && !error.message.includes('secret-fixture'));
  }
});

test('rejeita HTTP remoto e diferencia rede, tempo limite e banco indisponível', async () => {
  assert.throws(() => createFirebirdClient({ FIREBIRD_API_URL: 'http://erp.example.test' }), /HTTPS/);
  const timedOut = createFirebirdClient({}, async () => { throw new DOMException('internal detail', 'TimeoutError'); });
  await assert.rejects(timedOut.health(), /Tempo limite/);
  const offline = createFirebirdClient({}, async () => { throw Error('internal detail'); });
  await assert.rejects(offline.health(), /Não foi possível conectar/);
  const unhealthy = createFirebirdClient({}, async () => Response.json({ status: 'ok', bancoVerificado: false }));
  await assert.rejects(unhealthy.health(), /Firebird não foi verificado/);
});
