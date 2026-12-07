'use strict';

const { resolve } = require('node:path');
const { readAcceptanceSource } = require('./aceite-v2-source.cjs');

async function main() {
  const { pool } = require(resolve(process.cwd(), 'db.js'));
  try {
    for (const number of process.argv.slice(2)) {
      try {
        const data = await readAcceptanceSource(pool, number);
        console.log(JSON.stringify({
          pedido: data.pedido.PEDIDO, empresa: data.pedido.COD_EMPRESA,
          entrega: data.enderecoEntrega.status, observacoes: data.observacoes.status,
          total: data.validacao.totalPedido, parcelas: data.cobranca.parcelas.length,
          ordens: data.pcp.ordens.length, especificacoes: data.pcp.especificacoes.length,
          componentes: data.itens.reduce((sum, item) => sum + item.pcp.composicao.componentes.length, 0),
          transacao: data.metadados.transacao, aptoParaAceite: data.validacao.aptoParaAceite,
        }));
      } catch (error) {
        const message = String(error.message || '');
        const known = ['PEDIDO_INVALIDO', 'PEDIDO_NAO_LOCALIZADO', 'PEDIDO_AMBIGUO', 'FINANCEIRO_V2_DIVERGENTE'];
        const context = message.match(/(?:Column unknown|Table unknown)\s+([A-Z][A-Z0-9_$.]{0,63})\b/i);
        console.error(JSON.stringify({ pedido: number, erro: known.includes(message) ? message
          : context ? 'ESQUEMA_INCOMPATIVEL: ' + context[1] : 'CONSULTA_V2_INDISPONIVEL' }));
        process.exitCode = 1;
      }
    }
  } finally {
    await pool.drain();
  }
}

main().catch(() => { console.error('Não foi possível iniciar a conferência V2.'); process.exitCode = 1; });
