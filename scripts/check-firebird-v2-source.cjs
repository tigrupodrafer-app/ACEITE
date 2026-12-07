'use strict';

const { resolve } = require('node:path');
const { readAcceptanceSource } = require('./aceite-v2-source.cjs');

async function main() {
  const { pool } = require(resolve(process.cwd(), 'db.js'));
  let broken = false;
  const diagnosticPool = {
    acquire: () => pool.acquire(),
    async release(attachment, discard) {
      if (!discard) return pool.release(attachment, false);
      broken = true;
      // db.js releases broken attachments asynchronously. Await detach before dispose.
      try { await attachment.disconnect(); } catch { /* do not reuse it */ }
    },
  };
  try {
    for (const number of process.argv.slice(2)) {
      try {
        const data = await readAcceptanceSource(diagnosticPool, number);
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
        const detail = String(error.cause?.message || message);
        const identifier = detail.match(/(?:column|table) unknown\s*(?:[-:]|\\n|\\r|\s)*([A-Z][A-Z0-9_$.]{0,63})\b/i);
        const nativeCode = String(error.cause?.code ?? error.cause?.sqlCode ?? '');
        const known = ['PEDIDO_INVALIDO', 'PEDIDO_NAO_LOCALIZADO', 'PEDIDO_AMBIGUO', 'FINANCEIRO_V2_DIVERGENTE'];
        console.error(JSON.stringify({ pedido: number, etapa: error.etapa || null,
          erro: known.includes(message) ? message : 'CONSULTA_V2_INDISPONIVEL',
          campoOuTabela: identifier?.[1] ?? null,
          codigo: /^-?\d{1,12}$/.test(nativeCode) ? nativeCode : null }));
        process.exitCode = 1;
        if (broken) break;
      }
    }
  } finally {
    await pool.drain();
  }
}

main().catch(() => { console.error('Não foi possível iniciar a conferência V2.'); process.exitCode = 1; });
