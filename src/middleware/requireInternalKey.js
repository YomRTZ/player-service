const { timingSafeEqual } = require('node:crypto');

function requireInternalKey(req, res, next) {
  const expected = process.env.INTERNAL_API_KEY || '';
  const received = req.get('X-Internal-Api-Key') || '';
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(received);

  if (!expected || expectedBuffer.length !== receivedBuffer.length || !timingSafeEqual(expectedBuffer, receivedBuffer)) {
    return res.status(401).json({ error: 'Unauthorized internal request.' });
  }
  next();
}

module.exports = requireInternalKey;
