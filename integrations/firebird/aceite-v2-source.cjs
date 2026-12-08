'use strict';

const { withReadSnapshot, sumCents } = require('./probe-vps-snapshot.cjs');
const { resolveDelivery } = require('./delivery-v2.cjs');

function restoreStreet(row) {
  const original = row.ENDERECO;
  const converted = row.ENDERECO_WIN1252;
  if (original?.includes('\uFFFD') && converted && !converted.includes('\uFFFD')) {
    return { ...row, ENDERECO: converted };
  }
  return row;
}

const SQL = {
  header: `SELECT p.PEDIDO, p.COD_EMPRESA, p.TIPOC, p.CODIC, p.LIBERADO, p.SITU,
    p.TIPOV, p.TOTAL, p.DATA, p.DENTR, p.SEQENDENTREGA, c.ENDE AS ENDERECO, c.ENDE_NRO,
    CAST(CAST(c.ENDE AS VARCHAR(1024) CHARACTER SET WIN1252)
      AS VARCHAR(1024) CHARACTER SET UTF8) AS ENDERECO_WIN1252,
    c.BAIRRO, c.CIDA AS CIDADE, c.ESTA AS UF, c.NCEP AS CEP
    FROM ARQES13 p LEFT JOIN CAD_CADASTRO c ON c.CODIC = p.CODIC AND c.TIPOC = p.TIPOC
    WHERE p.PEDIDO = ?`,
  items: `SELECT ITEM, PRODUTO, UND, QTDE, QTDE_PC, VUNIT, VUNIT_PC, VTOTAL, VTOT_GERAL,
    VR_ADICIONAL AS VR_ACRESCIMO, VR_DESCONTO, VR_IPI, VR_FRETE, DT_PREV_ENTREGA,
    CONTROLA_ORD_PRODUCAO, SEQLANC FROM ARQES15 WHERE PEDIDO = ? ORDER BY ITEM`,
  installments: `SELECT p.PARCELA, p.TCOB, c.NOME AS TIPO_COBRANCA, p.VENC, p.VALOR, p.VR_ACRESCIMO
    FROM ARQES29 p LEFT JOIN ARQTCOB c ON c.TCOB = p.TCOB
    WHERE p.PEDIDO = ? ORDER BY p.VENC, p.PARCELA`,
  orderAddresses: `SELECT ENDERECO, ENDE_NRO, BAIRRO, CIDADE, UF, COMPLEMENTO, CEP
    FROM ARQES13_ENDERECO WHERE PEDIDO = ?`,
  locations: `SELECT e.TIPOC, e.CODIGO, e.TIPOE, e.STATUS, e.SEQENDE, e.ENDERECO, e.ENDE_NRO,
    CAST(CAST(e.ENDERECO AS VARCHAR(1024) CHARACTER SET WIN1252)
      AS VARCHAR(1024) CHARACTER SET UTF8) AS ENDERECO_WIN1252,
    e.BAIRRO, e.CEP, e.DESCRICAO, e.ENDE_COMPLEMENTO AS COMPLEMENTO, c.NOME AS CIDADE, c.ESTADO AS UF
    FROM ARQCADEND e LEFT JOIN CIDADES c ON c.SEQCIDADE = e.SEQCIDADE
    WHERE e.TIPOC = ? AND e.CODIGO = ? AND e.TIPOE = 'E' AND e.STATUS = 'A' ORDER BY e.SEQENDE`,
  observations: `SELECT CODIC, OBS1 FROM VD_OBS WHERE TIPO = 'P' AND CODOBS = ? AND TIPOC = ?
    AND (CODIC = ? OR CODIC = 0)`,
  components: `SELECT i.SEQLANC AS ITEM_LANCAMENTO, c.PRODUTO AS CODIGO_INTERNO,
    p.CODACESSOG AS CODIGO_COMERCIAL, c.NOME AS DESCRICAO, c.UND, c.QTDE, c.QTDE_DIGITADA,
    c.QTDE_PC, c.PERC_PERCA_MP, c.ORDEM_INC, c.TP_COMPOSTO
    FROM ARQES15 i
    JOIN ARQES28 c ON c.CODPROD = i.PRODUTO AND c.COD_COR = i.COD_COR AND c.COD_TAMANHO = i.COD_TAMANHO
    LEFT JOIN ARQES01 p ON p.CODIGO = c.PRODUTO AND p.COD_COR = c.COD_CORCP AND p.COD_TAMANHO = c.COD_TAMANHOCP
    WHERE i.PEDIDO = ? ORDER BY i.SEQLANC, c.ORDEM_INC, c.SEQLANC`,
  specifications: `SELECT i.ITEM, d.COD_LINK AS ITEM_LANCAMENTO, d.SEQLANC, d.QTDE_PC, d.DESCRICAO,
    d.COMPRIMENTO_SUPERIOR, d.COMPRIMENTO_INFERIOR, d.QTDE_METROS, d.TIPO_TELHA
    FROM ARQES15 i JOIN ARQ_ITENS_DEF_TELHA d ON d.COD_LINK = i.SEQLANC AND d.ORIGEM = 'PDE'
    WHERE i.PEDIDO = ? ORDER BY i.ITEM, d.SEQLANC`,
  orders: `SELECT o.SEQOP, o.SEQITEM, o.QTDE_PEDIDO, o.QTDE_PC_PEDIDO, o.DT_PREV_ENTREGA, o.SIT_OP
    FROM OP_LANCAMENTO o JOIN ARQES15 i ON i.PEDIDO = o.PEDIDO AND i.SEQLANC = o.SEQITEM
    WHERE i.PEDIDO = ? ORDER BY o.SEQITEM, o.SEQOP`,
};

function dateOnly(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

function resolveObservations(rows, client) {
  const exact = rows.filter(row => row.CODIC != null && String(row.CODIC).trim() === String(client).trim());
  const matching = exact.length ? exact : rows.filter(row => row.CODIC != null && String(row.CODIC).trim() === '0');
  const texto = matching.length === 1 && typeof matching[0].OBS1 === 'string'
    ? matching[0].OBS1.trim() || null : null;
  return {
    fonte: texto ? 'VD_OBS.OBS1' : 'VD_OBS',
    status: !matching.length ? 'SEM_REGISTRO_NA_CHAVE'
      : matching.length > 1 ? 'OBSERVACAO_AMBIGUA' : texto ? 'LOCALIZADA' : 'SEM_TEXTO_NA_CHAVE',
    texto,
    homologadas: Boolean(texto),
  };
}

// Only register this route behind the existing /api authentication middleware.
async function readAcceptanceSource(pool, number) {
  if (!/^[1-9]\d{0,8}$/.test(String(number))) throw new Error('PEDIDO_INVALIDO');
  return withReadSnapshot(pool, async runQuery => {
    const query = async (name, params) => {
      try { return await runQuery(SQL[name], params); }
      catch (error) { throw Object.assign(new Error('CONSULTA_V2_INDISPONIVEL', { cause: error }), { etapa: name }); }
    };
    const params = [String(number)];
    const headers = await query('header', params);
    if (headers.length !== 1) throw new Error(headers.length ? 'PEDIDO_AMBIGUO' : 'PEDIDO_NAO_LOCALIZADO');
    const header = headers[0];
    const items = await query('items', params);
    const installments = await query('installments', params);
    const orderAddresses = await query('orderAddresses', params);
    const customerLocations = await query('locations', [String(header.TIPOC).trim(), header.CODIC]);
    const observations = await query('observations', [String(number), String(header.TIPOC).trim(), header.CODIC]);
    const orders = await query('orders', params);
    const components = await query('components', params);
    const especificacoes = await query('specifications', params);
    const observacoes = resolveObservations(observations, header.CODIC);
    const totalPedido = sumCents(headers, 'TOTAL');
    const totalItens = sumCents(items, 'VTOT_GERAL');
    const totalParcelas = sumCents(installments, 'VALOR');
    if (totalPedido <= 0 || !items.length || !installments.length || totalItens !== totalPedido ||
        totalParcelas !== totalPedido || new Set(items.map(item => item.ITEM)).size !== items.length) {
      throw new Error('FINANCEIRO_V2_DIVERGENTE');
    }
    const entrega = dateOnly(header.DENTR);
    const pendencias = [];
    if (!observacoes.homologadas) pendencias.push('OBSERVACOES_NAO_HOMOLOGADAS');
    if (!entrega) pendencias.push('CONFERIR_DATA_ENTREGA');
    const enderecoEntrega = resolveDelivery({
      header, orderAddresses, customerLocations: customerLocations.map(restoreStreet),
      customerAddress: restoreStreet(header),
    });
    if (!enderecoEntrega.confirmado) pendencias.push('LOCAL_ENTREGA_NAO_RESOLVIDO');
    return {
      pedido: { PEDIDO: header.PEDIDO, COD_EMPRESA: header.COD_EMPRESA, CODIC: header.CODIC,
        TIPOC: header.TIPOC, TIPOV: header.TIPOV, LIBERADO: header.LIBERADO, SITU: header.SITU, TOTAL: header.TOTAL },
      itens: items.map(item => ({
        ...item, pcp: {
          especificacoes: especificacoes.filter(row => String(row.ITEM_LANCAMENTO) === String(item.SEQLANC)),
          ordens: orders.filter(order => String(order.SEQITEM) === String(item.SEQLANC)),
          composicao: {
            fonte: 'ARQES28',
            natureza: 'COMPOSICAO_CADASTRAL_ATUAL',
            historicoFabricacao: false,
            componentes: components.filter(row => String(row.ITEM_LANCAMENTO) === String(item.SEQLANC))
              .map(row => ({
                codigoInterno: row.CODIGO_INTERNO, codigoComercial: row.CODIGO_COMERCIAL,
                descricao: row.DESCRICAO, unidade: row.UND, quantidadeCadastrada: row.QTDE,
                quantidadeDigitada: row.QTDE_DIGITADA, quantidadePC: row.QTDE_PC,
                percentualPerda: row.PERC_PERCA_MP, ordemInclusao: row.ORDEM_INC,
                tipoComposto: row.TP_COMPOSTO,
              })),
          },
        },
      })),
      cobranca: { fonte: 'ARQES29', parcelas: installments.map(row => ({ ...row, VENC: dateOnly(row.VENC) })) },
      enderecoEntrega,
      datas: { emissao: dateOnly(header.DATA), entrega },
      observacoes,
      pcp: { ordens: orders, especificacoes },
      validacao: { totalPedido: totalPedido / 100, totalItens: totalItens / 100,
        totalParcelas: totalParcelas / 100, itensConferem: true, parcelasConferem: true,
        pendencias, aptoParaAceite: false },
      metadados: { transacao: { isolamento: 'SNAPSHOT', somenteLeitura: true, mesmaTransacao: true } },
    };
  });
}

function registerAcceptanceV2(app, pool) {
  const httpStatus = new Map([
    ['PEDIDO_INVALIDO', 400], ['PEDIDO_NAO_LOCALIZADO', 404],
    ['PEDIDO_AMBIGUO', 422], ['FINANCEIRO_V2_DIVERGENTE', 422],
  ]);
  app.get('/api/v2/pedido/:codigo/aceite', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await readAcceptanceSource(pool, req.params.codigo));
    } catch (error) {
      const status = httpStatus.get(error.message);
      res.status(status || 503).json({ erro: status ? error.message : 'CONSULTA_V2_INDISPONIVEL' });
    }
  });
}

module.exports = { readAcceptanceSource, registerAcceptanceV2 };
