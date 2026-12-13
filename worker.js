// The OpenTelecast website, on Cloudflare Workers: Google sign-in, the event list, a LiveKit token for each role,
// likes, and the safety tools (reports, the organiser removing people, ending an event, bans). Cloudflare serves
// public/ as it is; this script answers everything else. Data lives in D1, video goes through LiveKit Cloud.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sign } from './jwt.js';
import { ROLES, clean } from './rules.js';

const SETTINGS = ['SECRET', 'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
const DAY = 86_400_000;
// Reports from this many people take someone off an event, or an event off the list, until a moderator looks.
// ponytail: a fixed count; make it a share of the audience if big events get brigaded.
const REPORTS = 3;
const EVENT_ID = /^[a-z2-7]{10}$/;

// Created on first use, so a new site needs no migration step.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, name TEXT NOT NULL, place TEXT NOT NULL, starts INTEGER NOT NULL,
    owner TEXT NOT NULL, listed INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, ended INTEGER, created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS events_by_start ON events (starts)',
  'CREATE INDEX IF NOT EXISTS events_by_owner ON events (owner, created)',
  // Who is behind each camera, commentator and scorer, so reports and removals reach the person. Viewers aren't kept.
  'CREATE TABLE IF NOT EXISTS crew (event TEXT, identity TEXT, uid TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (event, identity))',
  'CREATE INDEX IF NOT EXISTS crew_by_person ON crew (uid)',
  'CREATE TABLE IF NOT EXISTS likes (event TEXT, cam TEXT, uid TEXT, PRIMARY KEY (event, cam, uid))',
  // Kept by the database, so a viewer's poll every 5 seconds reads one row per camera instead of every like.
  'CREATE TABLE IF NOT EXISTS like_counts (event TEXT, cam TEXT, n INTEGER NOT NULL, PRIMARY KEY (event, cam))',
  `CREATE TRIGGER IF NOT EXISTS like_added AFTER INSERT ON likes BEGIN
    INSERT INTO like_counts VALUES (new.event, new.cam, 1) ON CONFLICT (event, cam) DO UPDATE SET n = n + 1; END`,
  `CREATE TRIGGER IF NOT EXISTS like_removed AFTER DELETE ON likes BEGIN
    UPDATE like_counts SET n = n - 1 WHERE event = old.event AND cam = old.cam; END`,
  'CREATE TABLE IF NOT EXISTS reports (event TEXT, who TEXT, uid TEXT, at INTEGER NOT NULL, PRIMARY KEY (event, who, uid))', // who: '' is the event
  'CREATE TABLE IF NOT EXISTS removed (event TEXT, uid TEXT, PRIMARY KEY (event, uid))',
  'CREATE TABLE IF NOT EXISTS banned (uid TEXT PRIMARY KEY, at INTEGER NOT NULL)',
];
let made;
const ready = (db) => (made ||= db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { made = null; throw e; }));

const one = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first();
const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
const run = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).run();

const NO_STORE = { 'cache-control': 'no-store' };
const text = (status, body) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...NO_STORE } });
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', ...NO_STORE } });
function redirect(location, ...cookies) {
  const headers = new Headers({ location, ...NO_STORE });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
}

// Keyed hashes: account ids, sign-in cookies and room identities can't be made or traced back without SECRET.
const hash = (env, s) => createHmac('sha256', env.SECRET).update(s).digest('base64url');
function same(a, b) {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}
const cookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const admins = (env) => (env.ADMINS || '').split(',').map((s) => s.trim()).filter(Boolean);

const KEEP = 30 * 86400; // seconds a sign-in lasts
function session(env, uid) {
  const value = `${uid}.${Math.floor(Date.now() / 1000) + KEEP}`;
  return `s=${value}.${hash(env, `session:${value}`)}; Path=/; Max-Age=${KEEP}; HttpOnly; Secure; SameSite=Lax`;
}
function signedIn(env, req) {
  const [uid, exp, sig] = (cookie(req, 's') || '').split('.');
  return sig && Number(exp) > Date.now() / 1000 && same(sig, hash(env, `session:${uid}.${exp}`)) ? uid : null;
}

// Where to go after signing in: only a place on this page (#e=…), never another site. Checked again on the way back.
const BACK = /^#[\w=&-]{0,80}$/;

// Sign-in: Google's authorization-code flow. Only an id comes back that we keep, hashed: no name, email or photo.
function login(env, url) {
  const to = url.searchParams.get('to') || '';
  const state = crypto.randomUUID();
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/google`,
    response_type: 'code',
    scope: 'openid profile', // Google's minimum; the profile in the reply is thrown away
    state,
    prompt: 'select_account',
  });
  return redirect(`${env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth'}?${q}`,
    `st=${state}|${BACK.test(to) ? to : ''}; Path=/auth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`);
}

async function google(req, env, url) {
  const [state, back = ''] = (cookie(req, 'st') || '').split('|');
  const to = BACK.test(back) ? back : '';
  const done = (why, ...cookies) => redirect(`/${why ? `?signin=${why}` : ''}${to}`, 'st=; Path=/auth; Max-Age=0', ...cookies);
  const code = url.searchParams.get('code');
  if (!state || !code || url.searchParams.get('state') !== state) return done('failed');
  const res = await fetch(env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${url.origin}/auth/google`, grant_type: 'authorization_code' }),
  }).catch(() => null);
  // The ID token comes straight from Google over HTTPS in exchange for our client secret, so, as Google's OpenID
  // Connect guide says, its signature needs no check here.
  let claims = null;
  try {
    claims = JSON.parse(Buffer.from((await res.json()).id_token.split('.')[1], 'base64url'));
  } catch {}
  if (!claims?.sub || claims.aud !== env.GOOGLE_CLIENT_ID) return done('failed');
  await ready(env.DB);
  const uid = hash(env, `google:${claims.sub}`).slice(0, 16);
  if (await one(env, 'SELECT 1 FROM banned WHERE uid = ?', uid)) return done('banned');
  return done('', session(env, uid));
}

const event = (env, id) => (EVENT_ID.test(id || '') ? one(env, 'SELECT * FROM events WHERE id = ?', id) : null);
const NO_EVENT = 'No such event. Check the link.';

// LiveKit's server API, for listing rooms, removing people and ending events.
async function livekit(env, method, body) {
  const auth = sign({
    iss: env.LIVEKIT_API_KEY,
    exp: Math.floor(Date.now() / 1000) + 60,
    video: { room: body.room, roomAdmin: true, roomCreate: true, roomList: true },
  }, env.LIVEKIT_API_SECRET);
  const res = await fetch(`${env.LIVEKIT_URL.replace(/^ws/, 'http')}/twirp/livekit.RoomService/${method}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  return res?.ok ? res.json() : null;
}

// Off an event for good: every connection the person has there drops, and they can't get back in.
async function kick(env, room, uid) {
  await run(env, 'INSERT OR IGNORE INTO removed (event, uid) VALUES (?, ?)', room, uid);
  const ids = await all(env, 'SELECT identity FROM crew WHERE event = ? AND uid = ?', room, uid);
  await Promise.all(ids.map((r) => livekit(env, 'RemoveParticipant', { room, identity: r.identity })));
}

async function end(env, id) {
  await run(env, 'UPDATE events SET ended = ? WHERE id = ? AND ended IS NULL', Date.now(), id);
  await livekit(env, 'DeleteRoom', { room: id }); // everyone in it is told the event has ended
}

const ROUTES = {
  'GET /api/me': ({ uid, admin }) => json({ id: uid, admin }),

  // Listed events from a day ago to a month ahead, live ones first, plus my own unlisted ones.
  async 'GET /api/events'({ env, uid }) {
    const now = Date.now();
    const [rows, live] = await Promise.all([
      all(env, `SELECT id, name, place, starts, listed, owner = ?1 AS mine FROM events
        WHERE ended IS NULL AND starts BETWEEN ?2 - ${DAY} AND ?2 + ${30 * DAY} AND ((listed AND NOT hidden) OR owner = ?1)
        ORDER BY starts LIMIT 100`, uid, now),
      livekit(env, 'ListRooms', {}),
    ]);
    const onAir = Object.fromEntries((live?.rooms || []).map((r) => [r.name, r.num_publishers || 0]));
    const list = rows.map((e) => ({ ...e, listed: !!e.listed, mine: !!e.mine, live: onAir[e.id] || 0 }));
    return json(list.sort((a, b) => (b.live > 0) - (a.live > 0) || a.starts - b.starts));
  },

  async 'POST /api/events'({ env, uid, body }) {
    const now = Date.now(), name = clean(body.name, 60), starts = Number.isFinite(body.starts) ? body.starts : now;
    if (!name) return text(400, 'Give the event a name.');
    if (starts < now - DAY || starts > now + 90 * DAY) return text(400, 'Pick a start time in the next 90 days.');
    if ((await one(env, 'SELECT COUNT(*) AS n FROM events WHERE owner = ? AND created > ?', uid, now - DAY)).n >= 5) {
      return text(429, 'You can create 5 events a day. Try again tomorrow.');
    }
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => 'abcdefghijklmnopqrstuvwxyz234567'[b & 31]).join('');
    await run(env, 'INSERT INTO events (id, name, place, starts, owner, listed, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, name, clean(body.place, 60), starts, uid, body.listed === false ? 0 : 1, now);
    return json({ id });
  },

  async 'GET /api/event'({ env, uid, q }) {
    const e = await event(env, q.get('id'));
    if (!e) return text(404, NO_EVENT);
    return json({ id: e.id, name: e.name, place: e.place, starts: e.starts, listed: !!e.listed, ended: !!e.ended, mine: e.owner === uid });
  },

  // A token for one role in one event, as server.js gives, with the person behind it on record for crew roles.
  async 'GET /token'({ env, uid, q }) {
    const role = q.get('role'), e = await event(env, q.get('event'));
    if (!Object.hasOwn(ROLES, role)) return text(400, 'Unknown role.');
    if (!e) return text(404, NO_EVENT);
    if (e.ended) return text(410, 'This event has ended.');
    if (await one(env, 'SELECT 1 FROM removed WHERE event = ? AND uid = ?', e.id, uid)) return text(403, 'You were removed from this event.');
    const typed = clean(q.get('name'), 40);
    // Same person, role and name, same identity: joining again replaces the old connection. Identities can't be
    // linked across events or back to an account.
    const identity = `${role}-${hash(env, `id:${e.id}:${uid}:${role}:${typed}`).slice(0, 16)}`;
    const name = typed || `${role} ${identity.slice(-4)}`;
    if (role !== 'viewer' && !(await one(env, 'SELECT 1 FROM crew WHERE event = ? AND identity = ?', e.id, identity))) {
      if ((await one(env, 'SELECT COUNT(*) AS n FROM crew WHERE event = ? AND uid = ?', e.id, uid)).n >= 10) {
        return text(429, 'That\'s 10 names at this event already. Join with one you used before.');
      }
      await run(env, 'INSERT INTO crew (event, identity, uid, role, name) VALUES (?, ?, ?, ?, ?)', e.id, identity, uid, role, name);
    }
    const ad = role === 'camera' && clean(q.get('ad'), 40);
    return json({
      url: env.LIVEKIT_URL,
      token: sign({
        iss: env.LIVEKIT_API_KEY,
        sub: identity,
        exp: Math.floor(Date.now() / 1000) + 600, // only for connecting: LiveKit renews it for phones that stay connected
        name,
        ...(ad && { attributes: { ad } }),
        video: { room: e.id, roomJoin: true, ...ROLES[role] },
      }, env.LIVEKIT_API_SECRET),
    });
  },

  // Likes as server.js counts them, but one per account instead of one per browser.
  'GET /likes': (c) => likes(c),
  'POST /likes': (c) => likes(c, true),

  // Anyone may report a camera, commentator or scorer (who: their identity), or the event itself (who: '').
  async 'POST /api/report'({ env, uid, body }) {
    const e = await event(env, body.event), who = String(body.who || '');
    if (!e) return text(404, NO_EVENT);
    const target = who && await one(env, 'SELECT uid FROM crew WHERE event = ? AND identity = ?', e.id, who);
    if (who && !target) return text(400, 'Nobody like that at this event.');
    await run(env, 'INSERT OR IGNORE INTO reports (event, who, uid, at) VALUES (?, ?, ?, ?)', e.id, who, uid, Date.now());
    if ((await one(env, 'SELECT COUNT(*) AS n FROM reports WHERE event = ? AND who = ?', e.id, who)).n >= REPORTS) {
      if (!who) await run(env, 'UPDATE events SET hidden = 1 WHERE id = ?', e.id);
      else if (target.uid !== e.owner) await kick(env, e.id, target.uid); // an organiser answers through their event
    }
    return json({ ok: true });
  },

  async 'POST /api/remove'({ env, uid, admin, body }) {
    const e = await event(env, body.event);
    if (!e) return text(404, NO_EVENT);
    if (e.owner !== uid && !admin) return text(403, 'Only the organiser can remove people.');
    const target = await one(env, 'SELECT uid FROM crew WHERE event = ? AND identity = ?', e.id, String(body.who || ''));
    if (!target) return text(400, 'Nobody like that at this event.');
    if (target.uid === e.owner) return text(400, 'That\'s the organiser. End the event instead.');
    await kick(env, e.id, target.uid);
    return json({ ok: true });
  },

  async 'POST /api/end'({ env, uid, admin, body }) {
    const e = await event(env, body.event);
    if (!e) return text(404, NO_EVENT);
    if (e.owner !== uid && !admin) return text(403, 'Only the organiser can end the event.');
    await end(env, e.id);
    return json({ ok: true });
  },

  // For moderators (ADMINS): what was reported, newest first.
  async 'GET /api/reports'({ env, admin }) {
    if (!admin) return text(403, 'For moderators only.');
    return json(await all(env, `SELECT r.event, e.name AS event_name, r.who, c.name, c.role, COUNT(*) AS n, MAX(r.at) AS last,
        e.hidden, e.ended IS NOT NULL AS ended, EXISTS (SELECT 1 FROM removed x WHERE x.event = r.event AND x.uid = c.uid) AS removed
      FROM reports r JOIN events e ON e.id = r.event LEFT JOIN crew c ON c.event = r.event AND c.identity = r.who
      GROUP BY r.event, r.who ORDER BY last DESC LIMIT 100`));
  },

  // Clears the reports: the person may come back, or the event goes back on the list.
  async 'POST /api/restore'({ env, admin, body }) {
    if (!admin) return text(403, 'For moderators only.');
    const e = await event(env, body.event), who = String(body.who || '');
    if (!e) return text(404, NO_EVENT);
    await run(env, 'DELETE FROM reports WHERE event = ? AND who = ?', e.id, who);
    if (!who) await run(env, 'UPDATE events SET hidden = 0 WHERE id = ?', e.id);
    else await run(env, 'DELETE FROM removed WHERE event = ? AND uid = (SELECT uid FROM crew WHERE event = ? AND identity = ?)', e.id, e.id, who);
    return json({ ok: true });
  },

  // Bans the person behind a crew identity, or an event's organiser: they can't sign in again, they drop off every
  // event they are in, and every event they run ends.
  async 'POST /api/ban'({ env, admin, body }) {
    if (!admin) return text(403, 'For moderators only.');
    const e = await event(env, body.event), who = String(body.who || '');
    const target = !e ? null : who ? await one(env, 'SELECT uid FROM crew WHERE event = ? AND identity = ?', e.id, who) : { uid: e.owner };
    if (!target) return text(400, 'Nobody like that at this event.');
    if (admins(env).includes(target.uid)) return text(400, 'That\'s a moderator.');
    await run(env, 'INSERT OR IGNORE INTO banned (uid, at) VALUES (?, ?)', target.uid, Date.now());
    const [crew, runs] = await Promise.all([
      all(env, 'SELECT c.event, c.identity FROM crew c JOIN events e ON e.id = c.event WHERE c.uid = ? AND e.ended IS NULL', target.uid),
      all(env, 'SELECT id FROM events WHERE owner = ? AND ended IS NULL', target.uid),
    ]);
    await Promise.all([
      ...crew.map((c) => livekit(env, 'RemoveParticipant', { room: c.event, identity: c.identity })),
      ...runs.map((r) => end(env, r.id)),
    ]);
    return json({ ok: true });
  },
};

async function likes({ env, uid, q }, change) {
  const e = await event(env, q.get('event'));
  if (!e) return text(404, NO_EVENT);
  if (change) {
    const cam = clean(q.get('cam'), 40);
    if (!(await one(env, 'SELECT 1 FROM crew WHERE event = ? AND role = \'camera\' AND name = ?', e.id, cam))) return text(400, 'Bad like.');
    if (q.get('on') === '0') await run(env, 'DELETE FROM likes WHERE event = ? AND cam = ? AND uid = ?', e.id, cam, uid);
    else await run(env, 'INSERT OR IGNORE INTO likes (event, cam, uid) VALUES (?, ?, ?)', e.id, cam, uid);
  }
  const rows = await all(env, 'SELECT cam, n FROM like_counts WHERE event = ? AND n > 0', e.id);
  return json(Object.fromEntries(rows.map((r) => [r.cam, r.n])));
}

export default {
  async fetch(req, env) {
    const missing = SETTINGS.filter((k) => !env[k]);
    if (missing.length) return text(500, `This site is missing settings: ${missing.join(', ')}. See docs/website.md.`);
    const url = new URL(req.url);
    try {
      if (url.pathname === '/auth/login') return login(env, url);
      if (url.pathname === '/auth/google') return await google(req, env, url);
      // The rest only answers this site's own pages, so a page elsewhere can't act with a visitor's sign-in.
      if (req.headers.get('sec-fetch-site') === 'cross-site') return text(403, 'This event is on an OpenTelecast website: open its link in your browser.');
      if (url.pathname === '/auth/logout' && req.method === 'POST') return redirect('/', 's=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
      const route = ROUTES[`${req.method} ${url.pathname}`];
      if (!route) return text(404, 'Not found');
      await ready(env.DB);
      const uid = signedIn(env, req);
      if (!uid) return text(401, 'Sign in first.');
      if (await one(env, 'SELECT 1 FROM banned WHERE uid = ?', uid)) return text(403, 'This account is banned from OpenTelecast.');
      const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
      return await route({ env, uid, admin: admins(env).includes(uid), q: url.searchParams, body: body || {} });
    } catch (e) {
      console.error(e);
      return text(500, 'Something went wrong on the site. Try again in a minute.');
    }
  },
};
