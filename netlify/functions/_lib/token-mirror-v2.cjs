'use strict';
const {isDeepStrictEqual}=require('node:util');
const {projectV2}=require('./public-mirror-v2.cjs');

function tokenMirrorV2(token, order, legalHash) {
  const details=order.details;
  if(details?.acceptanceEnabled!==true || token.v2_legal_sha256!==legalHash ||
    token.v2_legal_sha256!==details.legalSha256 ||
    token.v2_delivery_address!==details.deliveryAddress ||
    token.v2_snapshot_revision!==String(details.snapshotRevision??1) ||
    !isDeepStrictEqual(token.v2_snapshot,order.order_snapshot)) return null;
  try {
    return projectV2(token.v2_snapshot,order.sic_order_number,token.v2_delivery_address);
  } catch {
    return null;
  }
}
module.exports={tokenMirrorV2};
