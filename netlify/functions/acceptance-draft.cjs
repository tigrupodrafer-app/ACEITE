'use strict';

// Only prepares a private, non-signable draft from an existing authenticated SIC job.
// NO legal acceptance, no token, no client link and no automatic production authorization.
const { respond, requireStaff, supabaseFetch, onlyMethod, handleError } = require('./_lib/backend.cjs');
const { validateV2 } = require('./_lib/sic-v2-validation.cjs');
const REQUESTS = '/rest/v1/aceite_sic_requests';
const ORDERS = '/rest/v1/aceite_orders';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function invalid(message, statusCode = 422) {
  return Object.assign(new Error(message), { statusCode });
}
function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string' || !value.trim()) return NaN;
  return Number(value);
}
async function findExisting(company, number) {
  const rows = await supabaseFetch(ORDERS +
    '?status=neq.cancelado&origin=eq.SIC_SUPRASYS&sic_company_id=eq.' + company +
    '&sic_order_number=eq.' + number + '&select=id,order_number,status&limit=1');
  return rows?.[0] || null;
}
function makeSnapshot(query) {
  const { pedidoCompleto, itens, validacao, enderecosEntrega, enderecoCadastralEntrega } = query.result;
  return { pedidoCompleto, itens, validacao, sourceRequestId: query.id,
    enderecosEntrega: enderecosEntrega || [], enderecoCadastralEntrega: enderecoCadastralEntrega || null };
}

function draftSummary(pedido, itens) {
  return {
    material: itens.length === 1 ? String(itens[0].descricao) : itens.length + ' itens do SIC',
    quantity: itens.length === 1 && Number.isFinite(num(itens[0].quantidade))
      ? num(itens[0].quantidade) : null,
  };
}

async function resumeV2(existing, query, actorId) {
  if (existing.status !== 'rascunho') throw invalid('Pedido já registrado e não editável.', 409);
  const draftUrl = ORDERS + '?id=eq.' + existing.id + '&status=eq.rascunho&created_by=eq.' + actorId;
  const rows = await supabaseFetch(draftUrl + '&select=id,order_snapshot,details&limit=1');
  const draft = rows?.[0];
  const sourceRequestId = draft?.order_snapshot?.sourceRequestId;
  if (draft?.details?.draftOnly !== true || draft.order_snapshot?.validacao?.financeiroV2 !== true ||
      !uuid.test(sourceRequestId || '')) {
    throw invalid('Este rascunho V2 só pode ser atualizado pelo responsável pela emissão.', 409);
  }

  const reuse = refreshed => respond(200, { draftId: draft.id, status: 'rascunho', created: false, refreshed,
    message: refreshed ? 'Rascunho V2 atualizado para a consulta atual.' : 'Rascunho V2 recuperado.' });
  if (sourceRequestId === query.id) return reuse(false);

  const prior = await supabaseFetch(REQUESTS + '?id=eq.' + sourceRequestId +
    '&requested_by=eq.' + actorId + '&select=finished_at&limit=1');
  if (Date.parse(prior?.[0]?.finished_at) > Date.parse(query.finished_at)) {
    throw invalid('Já existe uma consulta SIC mais recente para este rascunho.', 409);
  }
  const snapshotRevision = Number(draft.details.snapshotRevision ?? 1);
  if (!Number.isSafeInteger(snapshotRevision) || snapshotRevision < 1 ||
      snapshotRevision === Number.MAX_SAFE_INTEGER) throw invalid('Revisão do rascunho inválida.', 409);

  const pedido = query.result.pedidoCompleto;
  const updated = await supabaseFetch(draftUrl +
    '&details->>draftOnly=eq.true&order_snapshot->>sourceRequestId=eq.' + sourceRequestId + '&select=id', {
      method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: {
        client_name: pedido.cliente.nome.trim(),
        order_snapshot: makeSnapshot(query),
        details: { ...draft.details, ...draftSummary(pedido, query.result.itens), snapshotRevision: snapshotRevision + 1 },
        updated_at: new Date().toISOString(),
      },
    });
  if (updated?.[0]?.id === draft.id) return reuse(true);

  const current = await supabaseFetch(draftUrl + '&select=order_snapshot&limit=1');
  if (current?.[0]?.order_snapshot?.sourceRequestId === query.id) return reuse(false);
  throw invalid('O rascunho mudou enquanto esta consulta era processada. Consulte o SIC novamente.', 409);
}
exports.handler = async (event) => {
  try {
    onlyMethod(event, 'POST');
    const { authUser } = await requireStaff(event, { allowedRoles: ['admin', 'vendedor', 'aprovador'] });
    if ((event.body || '').length > 512) throw invalid('Requisição inválida', 400);
    let input;
    try { input = JSON.parse(event.body || '{}'); } catch { throw invalid('JSON inválido', 400); }
    if (typeof input?.requestId !== 'string' || !uuid.test(input.requestId)) throw invalid('Consulta SIC inválida', 400);

    // The browser submits ONLY the request ID. The trusted backend fetches the snapshot.
    const queries = await supabaseFetch(REQUESTS +
      '?id=eq.' + input.requestId + '&requested_by=eq.' + authUser.id +
      '&status=eq.completed&select=id,order_number,finished_at,result&limit=1');
    const query = queries?.[0];
    if (!query?.result || !query.finished_at || !Number.isFinite(Date.parse(query.finished_at)) ||
        Date.now() - new Date(query.finished_at).getTime() > 30 * 60 * 1000 ||
        Date.now() < new Date(query.finished_at).getTime() - 60 * 1000) {
      throw invalid('Consulta expirada ou indisponível. Consulte o SIC novamente.', 409);
    }

    const { pedidoCompleto: pedido, itens, validacao } = query.result;
    const orderNumber = num(query.order_number);
    const company = num(pedido?.empresa);
    const clientName = typeof pedido?.cliente?.nome === 'string' ? pedido.cliente.nome.trim() : '';
    const total = num(pedido?.valores?.total);
    const calculated = num(validacao?.somaItens);
    const subtotal = num(pedido?.valores?.subtotal);
    const discount = num(pedido?.valores?.desconto);
    const freight = num(pedido?.frete ?? 0);
    // Compare like-for-like amounts: item sum -> subtotal -> net total.
    // Monetary checks use integer cents to avoid binary floating point rounding.
    const cents = value => Math.round(value * 100);
    const isV2 = validacao?.financeiroV2 !== undefined || pedido?.enderecoEntregaResolucao !== undefined;
    if (isV2) validateV2(query.result, query.order_number);
    const financialsValid = isV2 || ( [total, calculated, subtotal, discount, freight].every(Number.isFinite) &&
      subtotal >= 0 && discount >= 0 && freight >= 0 &&
      discount <= subtotal &&
      Math.abs(cents(calculated) - cents(subtotal)) <= 2 &&
      Math.abs(cents(total) - (cents(subtotal) - cents(discount) + cents(freight))) <= 2);
    if (!pedido || !Array.isArray(itens) || !itens.length || itens.length > 200 ||
        !Number.isSafeInteger(orderNumber) || !Number.isSafeInteger(company) || company <= 0 ||
        num(pedido.numero) !== orderNumber ||
        String(pedido.liberado || '').trim().toUpperCase() !== 'S' ||
        clientName.length < 2 || clientName.length > 220 ||
        validacao?.valido !== true || !Number.isFinite(total) || total <= 0 ||
        !financialsValid ||
        itens.some(i => !i || typeof i.descricao !== 'string' || !Number.isFinite(num(i.valorTotal)))) {
      throw invalid('Dados do SIC insuficientes para registrar um rascunho. Revise o pedido.', 422);
    }
    // No assumption about SITU/FATURADO or approval to manufacture.
    // V2 remains private until all link issuance and activation paths enforce its policy.
    const existing = await findExisting(company, orderNumber);
    if (existing) {
      if (isV2) return await resumeV2(existing,query,authUser.id);
      if (existing.status !== 'rascunho') return respond(200, {
        draftId: existing.id, status: existing.status, created: false,
        message: 'Pedido já registrado. O espelho não foi alterado.',
      });
      // Atomic refresh: only a recent, owned SIC query can replace an unsigned draft.
      // Historical review PDFs remain immutable and must not be represented as current.
      const refreshed = await supabaseFetch('/rest/v1/rpc/aceite_atualizar_rascunho_sic', {
        method: 'POST', body: { p_order_id: existing.id, p_request_id: query.id, p_actor_id: authUser.id },
      });
      return respond(200, { draftId: existing.id, status: 'rascunho', created: false,
        refreshed: refreshed?.updated === true,
        message: refreshed?.updated ? 'Espelho SIC atualizado. Gere uma nova versão da minuta para revisão.' :
          'Espelho SIC já atualizado. Nenhum documento anterior foi alterado.' });
    }

    const payload = {
      origin: 'SIC_SUPRASYS', sic_company_id: company, sic_order_number: orderNumber,
      order_number: String(orderNumber), client_name: clientName,
      sale_date: null, // Avoid timezone conversion of Firebird dates until canonicalized.
      status: 'rascunho', warranty_blocked: true, created_by: authUser.id,
      order_snapshot: makeSnapshot(query),
      details: {
        ...draftSummary(pedido, itens),
        draftOnly: true, eligibilityApproved: false, legalDocumentApproved: false,
        source: 'SIC_SUPRASYS',
        ...(isV2 ? { financialV2: true, acceptanceEnabled: false } : {}),
      },
    };
    let rows;
    try {
      rows = await supabaseFetch(ORDERS + '?select=id,order_number,status', {
        method: 'POST', headers: { Prefer: 'return=representation' }, body: payload,
      });
    } catch (error) {
      // A concurrent request might already have created the draft; DB UNIQUE prevents duplicates.
      const concurrent = await findExisting(company, orderNumber);
      if (concurrent && isV2) return await resumeV2(concurrent,query,authUser.id);
      if (concurrent) return respond(200, {
        draftId: concurrent.id, status: concurrent.status, created: false,
        message: 'Rascunho já existente. Não foi criado outro registro.',
      });
      throw error;
    }
    const draft = rows?.[0];
    if (!draft?.id) throw new Error('Draft insertion did not return an id');
    return respond(201, {
      draftId: draft.id, status: 'rascunho', created: true,
      message: 'Rascunho interno registrado. Documento final e assinatura permanecem bloqueados.',
    });
  } catch (error) { return handleError(error); }
};
