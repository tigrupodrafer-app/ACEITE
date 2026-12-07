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

function normalizeOrder(number, response, rawItems) {
  const header = response?.pedido;
  const items = response?.itens;
  const inconsistent = () => new FirebirdApiError('As respostas de pedido e itens da API Firebird são incompatíveis.');
  if (!header || String(header.PEDIDO) !== String(number) || !Array.isArray(items) ||
      !Array.isArray(rawItems) || items.length !== rawItems.length ||
      response.qtd_itens !== items.length) throw inconsistent();

  const byItem = new Map(rawItems.map(item => [item?.ITEM, item]));
  if (byItem.size !== rawItems.length || new Set(items.map(item => item?.ITEM)).size !== items.length) {
    throw inconsistent();
  }
  return {
    numero: header.PEDIDO,
    emissao: header.EMISSAO,
    entrega: header.ENTREGA,
    codigoVendedor: header.VENDEDOR_CODIGO,
    situacao: header.SITUACAO,
    totalInformado: header.TOTAL,
    cliente: {
      codigo: header.CLIENTE_CODIGO, nome: header.CLIENTE_NOME,
      cnpj: header.CNPJ, cpf: header.CPF, telefone: header.FONE, email: header.EMAIL,
      enderecoCadastral: {
        logradouro: header.ENDERECO, numero: header.NUMERO, bairro: header.BAIRRO,
        cep: header.CEP, cidade: header.CIDADE, uf: header.UF,
      },
    },
    itens: items.map(item => {
      const raw = byItem.get(item?.ITEM);
      if (!Number.isSafeInteger(item?.ITEM) || item.ITEM <= 0 || !raw ||
          !Number.isSafeInteger(item.COD_PRODUTO) || item.COD_PRODUTO !== raw.PRODUTO) {
        throw inconsistent();
      }
      return {
        item: item.ITEM, codigoProduto: item.COD_PRODUTO, descricao: item.DESCRICAO,
        unidade: item.UNIDADE, quantidade: item.QTDE, quantidadePecas: raw.QTDE_PC,
        valorUnitario: item.VALOR_UNIT, valorUnitarioPeca: raw.VUNIT_PC,
        valorTotal: item.VALOR_TOTAL, pesoPorPeca: raw.PESO_PC,
        dimensoes: {
          altura: raw.DIMENSAO_ALTURA, largura: raw.DIMENSAO_LARGURA,
          comprimento: raw.DIMENSAO_COMPRIMENTO,
        },
      };
    }),
  };
}

function validateAcceptanceSource(number, data) {
  if (!data?.pedido || !Array.isArray(data.itens) || !data.enderecoEntrega ||
      !Array.isArray(data.cobranca?.parcelas) || !data.datas || !data.observacoes ||
      !data.pcp || !data.validacao || !data.metadados) {
    throw new FirebirdApiError('Contrato de consulta V2 incompleto.');
  }
  if (String(data.pedido.PEDIDO) !== String(number)) {
    throw new FirebirdApiError('Pedido divergente na resposta V2.');
  }
  const transaction = data.metadados.transacao;
  if (transaction?.somenteLeitura !== true || transaction.mesmaTransacao !== true ||
      transaction.isolamento !== 'SNAPSHOT') {
    throw new FirebirdApiError('A consulta V2 não confirmou uma transação SNAPSHOT somente leitura.');
  }
  if (data.validacao.itensConferem !== true || data.validacao.parcelasConferem !== true ||
      data.validacao.aptoParaAceite !== false) {
    throw new FirebirdApiError('A resposta V2 não passou nas verificações financeiras e de elegibilidade.');
  }
  return data;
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
    async consultarFonteAceiteV2(codigo) {
      const number = String(codigo);
      if (!/^[1-9]\d{0,8}$/.test(number)) throw new FirebirdApiError('Número de pedido inválido para a V2.');
      const data = await get('/api/v2/pedido/' + encodeURIComponent(number) + '/aceite');
      return validateAcceptanceSource(number, data);
    },
    async consultarPedido(codigo) {
      const [response, rawItems] = await Promise.all([
        pedido(codigo, '/completo'), pedido(codigo, '/itens-raw'),
      ]);
      return normalizeOrder(codigo, response, rawItems);
    },
  };
}

module.exports = { createFirebirdClient, FirebirdApiError };
