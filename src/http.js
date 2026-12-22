'use strict';

// Wrap an async route handler so rejections become JSON responses
// instead of hanging requests (Express 4 does not catch async errors).
// Errors thrown via store.fail(status, message) keep their status and
// message; anything else (e.g. database unreachable) is a logged 500.

function wrap(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch((err) => {
      if (res.headersSent) return;
      if (err && Number.isInteger(err.status)) {
        return res.status(err.status).json({ error: err.message });
      }
      console.error('Request failed:', err);
      return res.status(500).json({ error: 'Internal server error' });
    });
  };
}

module.exports = { wrap };
