// OpenTelecast server: serves public/, hands out LiveKit tokens and counts likes. Node stdlib only.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { extname, join } from 'node:path';
import { sign } from './jwt.js';

const {
  PORT = '8080',
  PUBLIC_URL = `http://localhost:${PORT}`, // where people open the app
  LIVEKIT_URL = 'ws://localhost:7880', // where their phones reach LiveKit
  LIVEKIT_API_KEY = 'devkey', // the keys `livekit-server --dev` uses
  LIVEKIT_API_SECRET = 'secret',
  CREW_KEY = randomBytes(6).toString('hex'), // camera, commentary and scorer need it, watching doesn't
} = process.env;

// What each role may do in the LiveKit room.
const ROLES = {
  camera: { canPublish: true, canPublishSources: ['camera', 'microphone'], canPublishData: true, canSubscribe: false },
  commentary: { canPublish: true, canPublishSources: ['microphone'], canPublishData: false, canSubscribe: false },
  scorer: { canPublish: false, canPublishData: false, canSubscribe: false, canUpdateOwnMetadata: true }, // the score rides on its attributes
  viewer: { canPublish: false, canPublishData: false, canSubscribe: true, hidden: true },
};

const EVENT = /^[\w-]{1,64}$/;
const BAD_EVENT = [400, 'Event names use letters, digits, - and _ only.'];
// No invisible or direction-changing characters (joiners stay: emoji and Indian scripts need them); line breaks and
// other controls become one space. Cut by characters, not UTF-16 units, so an emoji is never split in half.
const clean = (s, max) => [...(s || '').replace(/(?![\u200c\u200d])\p{Cf}/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, max).join('').trimEnd();
function same(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function token(q) {
  const role = q.get('role'), room = q.get('event') || 'main';
  if (!Object.hasOwn(ROLES, role)) return [400, 'Unknown role.'];
  if (!EVENT.test(room)) return BAD_EVENT;
  if (role !== 'viewer' && !same(q.get('crew') || '', CREW_KEY)) return [403, 'Wrong crew key.'];
  const id = randomUUID(), name = clean(q.get('name'), 40) || `${role} ${id.slice(0, 4)}`;
  const ad = role === 'camera' && clean(q.get('ad'), 40); // a camera's sponsor line
  if (role === 'camera') cameras.set(room, (cameras.get(room) || new Set()).add(name));
  return [200, JSON.stringify({
    url: LIVEKIT_URL,
    token: sign({
      iss: LIVEKIT_API_KEY,
      sub: `${role}-${id}`,
      exp: Math.floor(Date.now() / 1000) + 6 * 3600,
      name,
      ...(ad && { attributes: { ad } }),
      video: { room, roomJoin: true, ...ROLES[role] },
    }, LIVEKIT_API_SECRET),
  })];
}

// Likes: event, then camera name, then the ids of the people who like it. Names survive a camera's app restarting.
// Only names this server gave a camera token can be liked, so made-up names can't pile up in every viewer's poll.
// In memory, so a restart clears both. ponytail: one cap for all events; per-event caps if one event crowds out the rest.
const likes = new Map(), cameras = new Map();
let stored = 0;

function like(q, change) {
  const room = q.get('event') || 'main';
  if (!EVENT.test(room)) return BAD_EVENT;
  const cams = likes.get(room);
  if (change) {
    const cam = clean(q.get('cam'), 40), by = q.get('by') || '', fans = cams?.get(cam);
    if (!cameras.get(room)?.has(cam) || !/^[a-f0-9]{16,64}$/.test(by)) return [400, 'Bad like.'];
    if (q.get('on') === '0') {
      if (fans?.delete(by)) stored--;
      if (fans?.size === 0) cams.delete(cam); // empty entries would pile up
      if (cams?.size === 0) likes.delete(room);
    } else if (!fans?.has(by)) {
      if (stored >= 200_000) return [503, 'Too many likes on this server.'];
      if (!cams) likes.set(room, new Map());
      const all = likes.get(room);
      if (!all.has(cam)) all.set(cam, new Set());
      all.get(cam).add(by);
      stored++;
    }
  }
  return [200, JSON.stringify(Object.fromEntries([...(likes.get(room) || [])].map(([cam, fans]) => [cam, fans.size])))];
}

const API = { '/token': (q) => token(q), '/likes': (q, req) => like(q, req.method === 'POST') };
const ROOT = join(import.meta.dirname, 'public');
// Only this server's own scripts run, even if someone gets text onto the page. Media servers can be anywhere.
const SAFE = {
  'content-security-policy': "default-src 'self'; connect-src 'self' https: wss: http: ws:; media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

http.createServer(async (req, res) => {
  const url = URL.parse(req.url, 'http://localhost');
  if (url && Object.hasOwn(API, url.pathname)) {
    const [status, body] = API[url.pathname](url.searchParams, req);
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
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', ...SAFE });
  res.end(data);
}).listen(PORT, () => console.log(`OpenTelecast: ${PUBLIC_URL}
Crew link (camera, commentary, scorer): ${PUBLIC_URL}/#crew=${CREW_KEY}
LiveKit: ${LIVEKIT_URL}${LIVEKIT_API_SECRET === 'secret' ? ' with dev keys (fine on this computer, never online)' : ''}`));
