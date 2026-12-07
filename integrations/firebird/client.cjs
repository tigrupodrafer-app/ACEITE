'use strict';

const defaultUrl = 'http://127.0.0.1:13005';
const messages = {
  401: 'A API Firebird rejeitou a autenticação.',
  403: 'A API Firebird negou a credencial ou a operação.',
  404: 'Registro ou rota não encontrado na API Firebird.',
  429: 'A API Firebird atingiu o limite de consultas. Tente novamente em instantes.',
};

class FirebirdApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'FirebirdApiError';
    this.status = status;
  }
}

function createFirebirdClient(env = process.env, fetchRequest = fetch) {
  let base;
  try {
    base = new URL(env.FIREBIRD_API_URL || defaultUrl);
  } catch {
    throw new FirebirdApiError('FIREBIRD_API_URL inválida.');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  if ((!local || base.protocol !== 'http:') && base.protocol !== 'https:' ||
      base.username || base.password || base.search || base.hash) {
    throw new FirebirdApiError('Use HTTP em loopback ou HTTPS, sem credenciais na URL da API Firebird.');
  }

  const key = env.FIREBIRD_API_KEY?.trim();
  const auth = env.FIREBIRD_API_AUTH_HEADER || 'x-api-key';
  if (!['x-api-key', 'authorization'].includes(auth)) {
    throw new FirebirdApiError('FIREBIRD_API_AUTH_HEADER deve ser x-api-key ou authorization.');
  }
  const timeout = Number(env.FIREBIRD_API_TIMEOUT_MS || 10000);
  if (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2_147_483_647) {
    throw new FirebirdApiError('FIREBIRD_API_TIMEOUT_MS deve ser um inteiro positivo válido.');
  }

  async function get(path, authenticated = true) {
    const headers = { Accept: 'application/json' };
    if (authenticated) {
      if (!key) throw new FirebirdApiError('FIREBIRD_API_KEY não configurada.');
      headers[auth] = auth === 'authorization' ? 'Bearer ' + key : key;
    }
    const signal = AbortSignal.timeout(timeout);
    try {
      const response = await fetchRequest(base.href.replace(/\/+$/, '') + path, {
        method: 'GET', headers, signal, redirect: 'error',
      });
      if (!response.ok) {
        throw new FirebirdApiError(messages[response.status] ||
          'A API Firebird retornou HTTP ' + response.status + '.', response.status);
      }
      return await response.json();
    } catch (error) {
      if (error instanceof FirebirdApiError) throw error;
      if (signal.aborted || error.name === 'TimeoutError') {
        throw new FirebirdApiError('Tempo limite excedido ao consultar a API Firebird.');
      }
      if (error instanceof SyntaxError) {
        throw new FirebirdApiError('A API Firebird retornou um JSON inválido.');
      }
      throw new FirebirdApiError('Não foi possível conectar à API Firebird.');
    }
  }

  function pedido(codigo, suffix = '') {
    const value = String(codigo);
    if (!/^[1-9]\d{0,11}$/.test(value)) {
      throw new FirebirdApiError('Número de pedido inválido.');
    }
    return get('/api/pedido/' + encodeURIComponent(value) + suffix);
  }

  return {
    async health() {
      const result = await get('/health', false);
      if (result?.status !== 'ok' || result.bancoVerificado !== true) {
        throw new FirebirdApiError('A API está acessível, mas o Firebird não foi verificado.');
      }
      return result;
    },
    pedidoCompleto: codigo => pedido(codigo, '/completo'),
    itensRaw: codigo => pedido(codigo, '/itens-raw'),
  };
}

module.exports = { createFirebirdClient, FirebirdApiError };
