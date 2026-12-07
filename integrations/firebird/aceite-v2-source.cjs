'use strict';

const { withReadSnapshot } = require('./probe-vps-snapshot.cjs');
const { resolveDelivery } = require('./delivery-v2.cjs');

const SQL = {
  header: `SELECT p.PEDIDO, p.COD_EMPRESA, p.TIPOC, p.CODIC, p.LIBERADO, p.SITU,
    p.TOTAL, p.DATA, p.DENTR, p.SEQENDENTREGA, c.ENDE AS ENDERECO, c.ENDE_NRO,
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
    e.BAIRRO, e.CEP, e.DESCRICAO, e.ENDE_COMPLEMENTO AS COMPLEMENTO, c.NOME AS CIDADE, c.ESTADO AS UF
    FROM ARQCADEND e LEFT JOIN ARQCID c ON c.SEQCIDADE = e.SEQCIDADE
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

// Candidate data assembly. PCP cutting specifications still need their original source.
async function readAcceptanceDraft(pool, number) {
  if (!/^[1-9]\d{0,8}$/.test(String(number))) throw new Error('PEDIDO_INVALIDO');
  return withReadSnapshot(pool, async query => {
    const params = [String(number)];
    const headers = await query(SQL.header, params);
    if (headers.length !== 1) throw new Error(headers.length ? 'PEDIDO_AMBIGUO' : 'PEDIDO_NAO_LOCALIZADO');
    const header = headers[0];
    const items = await query(SQL.items, params);
    const installments = await query(SQL.installments, params);
    const orderAddresses = await query(SQL.orderAddresses, params);
    const customerLocations = await query(SQL.locations, [String(header.TIPOC).trim(), header.CODIC]);
    const observations = await query(SQL.observations, [String(number), String(header.TIPOC).trim(), header.CODIC]);
    const orders = await query(SQL.orders, params);
    const components = await query(SQL.components, params);
    const observacoes = resolveObservations(observations, header.CODIC);
    const enderecoEntrega = resolveDelivery({
      header, orderAddresses, customerLocations, customerAddress: header,
    });
    return {
      pedido: { PEDIDO: header.PEDIDO, COD_EMPRESA: header.COD_EMPRESA, CODIC: header.CODIC,
        TIPOC: header.TIPOC, LIBERADO: header.LIBERADO, SITU: header.SITU, TOTAL: header.TOTAL },
      itens: items.map(item => ({
        ...item, pcp: {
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
      datas: { emissao: dateOnly(header.DATA), entrega: dateOnly(header.DENTR) },
      observacoes,
      pcp: { ordens: orders, status: 'PARCIAL' },
      diagnostico: { candidatosObservacoes: observations.length,
        pendencias: ['VALIDAR_ESPECIFICACOES_PCP'] },
      aptoParaAceite: false,
    };
  });
}

module.exports = { readAcceptanceDraft };
