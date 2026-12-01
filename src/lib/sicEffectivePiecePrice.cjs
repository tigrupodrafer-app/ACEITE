'use strict';

function effectivePiecePrice(item) {
  const total = item.valorTotalEfetivo;
  const pieces = item.quantidadePecas;
  if (total == null || pieces == null || String(total).trim() === '' ||
      String(pieces).trim() === '') return null;
  const amount = Number(total);
  const quantity = Number(pieces);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(quantity) || quantity <= 0) return null;
  const price = amount / quantity;
  return Number.isFinite(price) ? price : null;
}

module.exports = {effectivePiecePrice};
