'use strict';

// Intended to run inside api-firebird-empresa, in the same directory as db.js.
async function withReadSnapshot(pool, operation) {
  const attachment = await pool.acquire();
  let transaction;
  let discard = true;
  let cursorCloseFailed = false;
  try {
    // The native driver defaults to SNAPSHOT. Verify the actual isolation on the server.
    transaction = await attachment.startTransaction({ accessMode: 'READ_ONLY' });
    const query = async (statement, params = []) => {
      const result = await attachment.executeQuery(transaction, statement, params);
      try {
        return await result.fetchAsObject();
      } finally {
        try { await result.close(); }
        catch (error) { cursorCloseFailed = true; throw error; }
      }
    };
    const [context] = await query(
      "SELECT RDB$GET_CONTEXT('SYSTEM', 'ISOLATION_LEVEL') AS ISOLAMENTO FROM RDB$DATABASE",
    );
    if (String(context?.ISOLAMENTO).trim() !== 'SNAPSHOT') {
      throw new Error('O Firebird não confirmou o isolamento SNAPSHOT.');
    }
    const data = await operation(query);
    await transaction.commit();
    discard = false;
    return data;
  } catch (error) {
    if (transaction) {
      try {
        await transaction.rollback();
        discard = cursorCloseFailed;
      } catch { /* discard the attachment */ }
    }
    throw error;
  } finally {
    await pool.release(attachment, discard);
  }
}

function sumCents(rows, field) {
  return rows.reduce((sum, row) => {
    const value = row[field];
    if (value == null || !/^-?\d+(?:\.\d+)?$/.test(String(value).trim())) {
      throw new Error('A consulta trouxe um valor monetário ausente ou inválido.');
    }
    const cents = Math.round(Number(value) * 100);
    if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(sum + cents)) {
      throw new Error('O valor monetário excede a precisão do cálculo.');
    }
    return sum + cents;
  }, 0);
}

async function inspectOrder(pool, number) {
  if (!/^[1-9]\d{0,8}$/.test(String(number))) throw new Error('Número de pedido inválido.');
  return withReadSnapshot(pool, async query => {
    const params = [String(number)];
    const headers = await query(
      'SELECT PEDIDO, COD_EMPRESA, TIPOC, CODIC, LIBERADO, TOTAL, SEQENDENTREGA FROM ARQES13 WHERE PEDIDO = ?', params,
    );
    if (headers.length !== 1) throw new Error('Número de pedido ausente ou ambíguo no Firebird.');
    const items = await query('SELECT ITEM, VTOT_GERAL FROM ARQES15 WHERE PEDIDO = ?', params);
    const installments = await query('SELECT PARCELA, VALOR FROM ARQES29 WHERE PEDIDO = ?', params);
    const header = headers[0];
    const [orderDelivery] = await query(
      'SELECT COUNT(*) AS REGISTROS FROM ARQES13_ENDERECO WHERE PEDIDO = ?', params,
    );
    const [customerDelivery] = await query(
      "SELECT COUNT(*) AS REGISTROS FROM ARQCADEND WHERE TIPOC = ? AND CODIGO = ? AND TIPOE = 'E' AND STATUS = 'A'",
      [String(header.TIPOC).trim(), header.CODIC],
    );
    const [observations] = await query(
      'SELECT COUNT(*) AS REGISTROS FROM VD_OBS WHERE CODOBS = ?',
      [String(number)],
    );
    const orderTotal = sumCents(headers, 'TOTAL');
    const itemTotal = sumCents(items, 'VTOT_GERAL');
    const installmentTotal = sumCents(installments, 'VALOR');
    return {
      pedido: header.PEDIDO,
      empresa: header.COD_EMPRESA,
      liberado: String(header.LIBERADO ?? '').trim(),
      localEntregaVinculado: Number(header.SEQENDENTREGA) > 0,
      enderecosDoPedido: Number(orderDelivery.REGISTROS),
      locaisAtivosDoCliente: Number(customerDelivery.REGISTROS),
      candidatosObservacoesPorCodigo: Number(observations.REGISTROS),
      isolamento: 'SNAPSHOT',
      somenteLeitura: true,
      totalPedido: (orderTotal / 100).toFixed(2),
      itens: items.length,
      totalItensEfetivo: (itemTotal / 100).toFixed(2),
      itensConferem: items.length > 0 && itemTotal === orderTotal,
      fonteCobrancaTestada: 'ARQES29',
      parcelas: installments.length,
      totalParcelas: (installmentTotal / 100).toFixed(2),
      parcelasConferem: installments.length > 0 && installmentTotal === orderTotal,
    };
  });
}

if (require.main === module || module.id === '[stdin]') {
  async function main() {
    const { pool } = require('./db');
    try {
      const result = await inspectOrder(pool, process.argv[2]);
      console.log(JSON.stringify(result, null, 2));
      if (!result.itensConferem || !result.parcelasConferem) process.exitCode = 1;
    } finally {
      await pool.drain();
    }
  }

  main().catch(error => {
    // Print only a validated driver code, never raw connection errors or its parameters.
    const code = String(error.code || '');
    console.error('Sondagem de leitura falhou.' + (/^[A-Z0-9_]{1,30}$/.test(code) ? ' Código: ' + code : ''));
    process.exitCode = 1;
  });
}

module.exports = { inspectOrder, withReadSnapshot, sumCents };
