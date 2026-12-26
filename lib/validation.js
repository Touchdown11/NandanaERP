'use strict';

const { httpError } = require('./http-error');

function objectBody(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw httpError(400, 'INVALID_BODY', 'Send a JSON object as the request body.');
  }
  return value;
}

function text(value, fieldName, { required = false, max = 255, allowEmpty = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw httpError(400, 'VALIDATION_ERROR', `${fieldName} is required.`);
    return null;
  }
  if (typeof value !== 'string') {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} must be text.`);
  }
  const result = value.trim();
  if (!result && required && !allowEmpty) {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} is required.`);
  }
  if (result.length > max) {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} must not exceed ${max} characters.`);
  }
  return result || null;
}

function id(value, fieldName, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw httpError(400, 'VALIDATION_ERROR', `${fieldName} is required.`);
    return null;
  }
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result <= 0) {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} must be a positive integer.`);
  }
  return result;
}

function nonNegativeNumber(value, fieldName, { required = false, defaultValue = null } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw httpError(400, 'VALIDATION_ERROR', `${fieldName} is required.`);
    return defaultValue;
  }
  const result = Number(value);
  if (!Number.isFinite(result) || result < 0) {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} must be zero or a positive number.`);
  }
  return result;
}

function money(value, fieldName, { required = false, defaultValue = null } = {}) {
  const result = nonNegativeNumber(value, fieldName, { required, defaultValue });
  if (result === null) return null;
  if (!Number.isSafeInteger(result)) {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} must be an integer number of cents.`);
  }
  return result;
}

function booleanFlag(value, fieldName, { defaultValue = null } = {}) {
  if (value === undefined || value === null || value === '') return defaultValue;
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  throw httpError(400, 'VALIDATION_ERROR', `${fieldName} must be true or false.`);
}

function oneOf(value, fieldName, choices, { required = false, defaultValue = null } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw httpError(400, 'VALIDATION_ERROR', `${fieldName} is required.`);
    return defaultValue;
  }
  const result = String(value).trim().toUpperCase();
  if (!choices.includes(result)) {
    throw httpError(
      400,
      'VALIDATION_ERROR',
      `${fieldName} must be one of: ${choices.join(', ')}.`,
    );
  }
  return result;
}

function pagination(query) {
  const requestedLimit = Number(query.limit ?? 50);
  const requestedOffset = Number(query.offset ?? 0);
  const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0
    ? Math.min(requestedLimit, 300)
    : 50;
  const offset = Number.isSafeInteger(requestedOffset) && requestedOffset >= 0
    ? requestedOffset
    : 0;
  return { limit, offset };
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (character) => `\\${character}`);
}

function sqliteConflict(error, message) {
  if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
    return httpError(409, 'DUPLICATE_OR_CONFLICT', message);
  }
  return error;
}

module.exports = {
  objectBody,
  text,
  id,
  nonNegativeNumber,
  money,
  booleanFlag,
  oneOf,
  pagination,
  escapeLike,
  sqliteConflict,
};
