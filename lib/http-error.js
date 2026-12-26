'use strict';

/**
 * Create an operational error that the global Express error handler may safely
 * return to the browser. Unexpected programming/database errors remain hidden.
 */
function httpError(status, code, message, details = null) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (details !== null) error.details = details;
  return error;
}

module.exports = { httpError };
