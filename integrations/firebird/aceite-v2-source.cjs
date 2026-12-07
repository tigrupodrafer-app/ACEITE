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
  observationCount: 'SELECT COUNT(*) AS REGISTROS FROM VD_OBS WHERE CODOBS = ?',
};

function dateOnly(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

// Candidate data assembly. Observations and PCP remain pending until their source keys are verified.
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
    const [observations] = await query(SQL.observationCount, params);
    const enderecoEntrega = resolveDelivery({
      header, orderAddresses, customerLocations, customerAddress: header,
    });
    return {
      pedido: { PEDIDO: header.PEDIDO, COD_EMPRESA: header.COD_EMPRESA, CODIC: header.CODIC,
        TIPOC: header.TIPOC, LIBERADO: header.LIBERADO, SITU: header.SITU, TOTAL: header.TOTAL },
      itens: items,
      cobranca: { fonte: 'ARQES29', parcelas: installments.map(row => ({ ...row, VENC: dateOnly(row.VENC) })) },
      enderecoEntrega,
      datas: { emissao: dateOnly(header.DATA), entrega: dateOnly(header.DENTR) },
      diagnostico: { candidatosObservacoes: Number(observations.REGISTROS),
        pendencias: ['VALIDAR_CHAVE_DA_OBSERVACAO', 'VALIDAR_FONTES_PCP'] },
      aptoParaAceite: false,
    };
  });
}

module.exports = { readAcceptanceDraft };
