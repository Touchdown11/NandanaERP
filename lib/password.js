'use strict';

const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');

const SCRYPT_PARAMS = Object.freeze({
  cost: 16384,
  blockSize: 8,
  parallelization: 1,
  keyLength: 64,
  maxmem: 64 * 1024 * 1024,
});

/**
 * Hash format:
 * scrypt$cost$blockSize$parallelization$saltHex$derivedKeyHex
 *
 * Passwords are never encrypted and cannot be recovered. Authentication only
 * compares a newly derived key with the stored key.
 */
function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new TypeError('Password must contain at least 8 characters.');
  }

  const salt = randomBytes(16);
  const derivedKey = scryptSync(password, salt, SCRYPT_PARAMS.keyLength, {
    cost: SCRYPT_PARAMS.cost,
    blockSize: SCRYPT_PARAMS.blockSize,
    parallelization: SCRYPT_PARAMS.parallelization,
    maxmem: SCRYPT_PARAMS.maxmem,
  });

  return [
    'scrypt',
    SCRYPT_PARAMS.cost,
    SCRYPT_PARAMS.blockSize,
    SCRYPT_PARAMS.parallelization,
    salt.toString('hex'),
    derivedKey.toString('hex'),
  ].join('$');
}

function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }

  const [, costText, blockSizeText, parallelizationText, saltHex, keyHex] = parts;
  const cost = Number(costText);
  const blockSize = Number(blockSizeText);
  const parallelization = Number(parallelizationText);

  if (![cost, blockSize, parallelization].every(Number.isSafeInteger)) {
    return false;
  }

  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expectedKey = Buffer.from(keyHex, 'hex');
    if (salt.length !== 16 || expectedKey.length === 0) return false;

    const actualKey = scryptSync(password, salt, expectedKey.length, {
      cost,
      blockSize,
      parallelization,
      maxmem: SCRYPT_PARAMS.maxmem,
    });

    return actualKey.length === expectedKey.length
      && timingSafeEqual(actualKey, expectedKey);
  } catch {
    return false;
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
};
