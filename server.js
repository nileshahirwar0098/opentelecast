// OpenTelecast server: serves public/ and hands out LiveKit tokens. Node stdlib only.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { extname, join } from 'node:path';

const {
  PORT = '8080',
  PUBLIC_URL = `http://localhost:${PORT}`, // where people open the app
  LIVEKIT_URL = 'ws://localhost:7880', // where their phones reach LiveKit
  LIVEKIT_API_KEY = 'devkey', // the keys `livekit-server --dev` uses
  LIVEKIT_API_SECRET = 'secret',
  CREW_KEY = randomBytes(6).toString('hex'), // camera and commentary need it, watching doesn't
} = process.env;

// What each role may do in the LiveKit room.
const ROLES = {
  camera: { canPublish: true, canPublishSources: ['camera', 'microphone'], canPublishData: true, canSubscribe: false },
  commentary: { canPublish: true, canPublishSources: ['microphone'], canPublishData: false, canSubscribe: false },
  viewer: { canPublish: false, canPublishData: false, canSubscribe: true, hidden: true },
};

const b64 = (s) => Buffer.from(s).toString('base64url');

function sign(claims) {
  const data = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify(claims))}`;
  return `${data}.${createHmac('sha256', LIVEKIT_API_SECRET).update(data).digest('base64url')}`;
}

function same(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function token(q) {
  const role = q.get('role'), room = q.get('event') || 'main';
  if (!Object.hasOwn(ROLES, role)) return [400, 'Unknown role.'];
  if (!/^[\w-]{1,64}$/.test(room)) return [400, 'Event names use letters, digits, - and _ only.'];
  if (role !== 'viewer' && !same(q.get('crew') || '', CREW_KEY)) return [403, 'Wrong crew key.'];
  const id = randomUUID();
  return [200, JSON.stringify({
    url: LIVEKIT_URL,
    token: sign({
      iss: LIVEKIT_API_KEY,
      sub: `${role}-${id}`,
      exp: Math.floor(Date.now() / 1000) + 6 * 3600,
      name: (q.get('name') || '').trim().slice(0, 40) || `${role} ${id.slice(0, 4)}`,
      video: { room, roomJoin: true, ...ROLES[role] },
    }),
  })];
}

const ROOT = join(import.meta.dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

http.createServer(async (req, res) => {
  const url = URL.parse(req.url, 'http://localhost');
  if (url?.pathname === '/token') {
    const [status, body] = token(url.searchParams);
    res.writeHead(status, {
      'content-type': status === 200 ? 'application/json' : 'text/plain; charset=utf-8',
      'access-control-allow-origin': '*', // the apps load the page from inside the app, not from here
    });
    return res.end(body);
  }
  const file = url && join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname);
  const data = file?.startsWith(ROOT + '/') && await readFile(file).catch(() => null);
  if (!data) {
    res.writeHead(404);
    return res.end('Not found');
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(data);
}).listen(PORT, () => console.log(`OpenTelecast: ${PUBLIC_URL}
Crew link (camera, commentary): ${PUBLIC_URL}/#crew=${CREW_KEY}
LiveKit: ${LIVEKIT_URL}${LIVEKIT_API_SECRET === 'secret' ? ' with dev keys (fine on this computer, never online)' : ''}`));
