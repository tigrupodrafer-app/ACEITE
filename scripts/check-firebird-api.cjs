'use strict';

const { createFirebirdClient, FirebirdApiError } = require('../integrations/firebird/client.cjs');

function shape(value) {
  if (Array.isArray(value)) return { tipo: 'lista', primeiro: shape(value[0]) };
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key, Array.isArray(entry) || (entry && typeof entry === 'object') ? shape(entry) : typeof entry,
    ]));
  }
  return typeof value;
}

async function main() {
  const api = createFirebirdClient();
  await api.health();
  console.log('API Firebird disponível e banco verificado.');
  const number = process.argv[2];
  if (number) {
    const [order, items] = await Promise.all([api.pedidoCompleto(number), api.itensRaw(number)]);
    console.log(JSON.stringify({ pedidoCompleto: shape(order), itensRaw: shape(items) }, null, 2));
  }
}

main().catch(error => {
  console.error(error instanceof FirebirdApiError ? error.message : 'Falha na conferência da API Firebird.');
  process.exitCode = 1;
});
