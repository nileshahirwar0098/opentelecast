// HS256 JSON web tokens, the kind LiveKit accepts, signed with Node's own crypto.
import { createHmac } from 'node:crypto';

const b64 = (s) => Buffer.from(s).toString('base64url');

export function sign(claims, secret) {
  const data = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify(claims))}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}
