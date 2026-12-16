'use strict';

const { createHash } = require('node:crypto');
const current = require('../../../src/lib/legalTermRevised.json');
const legacy = require('../../../src/lib/legalTermLegacy.json');

const versions = [current, legacy].map(legal => ({
  legal,
  legalHash: createHash('sha256').update(JSON.stringify(legal)).digest('hex'),
}));

function legalForOrder(details) {
  return versions.find(({legal, legalHash}) =>
    legal.version === details?.legalVersion && legalHash === details?.legalSha256);
}

module.exports = { legalForOrder };
