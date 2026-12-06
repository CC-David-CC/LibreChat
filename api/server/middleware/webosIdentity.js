const crypto = require('node:crypto');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');
const { sanitizeUserForAuthResponse } = require('@librechat/api');
const { createUserIfAbsent, findUser, generateToken } = require('~/models');

/** Only the WebOS gateway may attest an account. It checks the registered session before
 * forwarding each API request and discards client-supplied identity headers and cookies. */
function webosIdentity(keyFile) {
  const key = fs.readFileSync(keyFile);
  return async function authenticateWebOS(req, res, next) {
    const subject = req.get('X-WebOS-Subject') ?? '';
    const username = req.get('X-WebOS-Username') ?? '';
    const stamp = req.get('X-WebOS-Time') ?? '';
    const proof = req.get('X-WebOS-Proof') ?? '';
    if (!/^user:[0-9a-f-]{36}$/.test(subject) || !/^[a-z][a-z0-9]{2,27}$/.test(username)
        || !/^\d{10}$/.test(stamp) || Math.abs(Date.now() / 1000 - Number(stamp)) > 30
        || !/^[0-9a-f]{64}$/.test(proof)) {
      return res.sendStatus(401);
    }
    const expected = crypto.createHmac('sha256', key)
      .update([stamp, subject, username, req.method, req.originalUrl].join('\n')).digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(proof, 'hex'))) {
      return res.sendStatus(401);
    }
    const email = subject.slice(5) + '@accounts.webos.invalid';
    if (req.path === '/auth/refresh' && req.method === 'POST') {
      try {
        const identity = { provider: 'webos', email };
        let user = await findUser(identity);
        if (!user) {
          const created = await createUserIfAbsent({
            ...identity, username, name: username, emailVerified: true, role: 'USER',
          });
          user = created.ok ? created.value : await findUser(identity);
        }
        if (!user) return res.sendStatus(503);
        const token = await generateToken(user);
        return res.set('Cache-Control', 'no-store').json({ token, user: sanitizeUserForAuthResponse(user) });
      } catch (err) {
        return next(err);
      }
    }
    if (req.path.startsWith('/auth/')) return res.sendStatus(403);
    const bearer = req.get('Authorization');
    if (bearer) {
      try {
        const token = jwt.verify(bearer.replace(/^Bearer /, ''), process.env.JWT_SECRET, { algorithms: ['HS256'] });
        if (token.provider !== 'webos' || token.email !== email) return res.sendStatus(401);
      } catch {
        return res.sendStatus(401);
      }
    }
    return next();
  };
}
module.exports = webosIdentity;
