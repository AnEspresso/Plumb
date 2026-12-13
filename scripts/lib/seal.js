'use strict';
/* Seals the login report so only the private key holder can open it.
   Hybrid encryption: AES-256-GCM for the report, RSA-OAEP-SHA256 for the key.
   No network and no Firestore here; the workflow guard checks that. */
const crypto = require('crypto');
function readKey(b64) {
  const pem = Buffer.from(String(b64 || '').trim(), 'base64').toString('utf8');
  const key = crypto.createPublicKey(pem);
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 3072) throw new Error('bad key');
  return key;
}
function seal(obj, key) {
  const k = crypto.randomBytes(32); const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  const wk = crypto.publicEncrypt({ key: key, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, k);
  return JSON.stringify({ v: 1, k: wk.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') });
}

module.exports = { readKey, seal };
