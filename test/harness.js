// Test harness: starts LiveKit and the app server (server.js, or the website in wrangler dev) on this machine and
// opens phones in headless Chrome with fake cameras. Needs livekit-server on the PATH and Google Chrome (or
// CHROME=/path/to/chrome).
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { sign } from '../jwt.js';

export const APP = 'http://localhost:8090'; // not 8080, so a copy you are running doesn't get in the way
export const SITE = 'http://localhost:8091'; // the website
export const GOOGLE = 'http://127.0.0.1:8099'; // stands in for Google's sign-in
const LIVEKIT = 'http://127.0.0.1:7880';
const errors = [];
let failed = 0, ending = false; // once the event ends, LiveKit logs its connections closing: expected
export const goodbyes = () => { ending = true; }; // call just before the event ends
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Polls get() until want matches what it returns (a value, a RegExp or a test function), then prints ok or not ok.
export async function expect(name, get, want, ms = 10000) {
  const ok = typeof want === 'function' ? want : want instanceof RegExp ? (v) => want.test(String(v)) : (v) => v === want;
  const end = Date.now() + ms;
  let got;
  do {
    got = await Promise.resolve().then(get).catch((e) => `error: ${e.message.split('\n')[0]}`);
    if (ok(got)) return console.log(`ok - ${name}`);
    await wait(200);
  } while (Date.now() < end);
  failed++;
  console.log(`not ok - ${name}\n  got: ${JSON.stringify(got)}`);
}

export async function until(get, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await Promise.resolve().then(get).catch(() => false)) return;
    await wait(200);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const livekit = () => spawn('livekit-server', ['--dev', '--bind', '127.0.0.1'], { stdio: 'ignore' }); // keys devkey/secret

// A copy left running would answer in place of ours, so the tests refuse to start over one. They give it 5 seconds
// first: the suite before (npm run e2e runs two) may still be stopping its LiveKit.
async function vacant(...urls) {
  for (const url of urls) {
    for (let tries = 0; await fetch(url).then(() => true, () => false); tries++) {
      if (tries === 20) {
        console.error(`Something is already running at ${url}. Stop it first.`);
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

// LiveKit in dev mode (this machine only) and the app server, with crew key testcrew.
export const start = async () => await vacant(LIVEKIT, APP) || boot([
  livekit(),
  spawn(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: '8090', LIVEKIT_URL: 'ws://127.0.0.1:7880', CREW_KEY: 'testcrew' },
    stdio: 'ignore',
  }),
], APP);

// The website: worker.js in wrangler dev with a fresh local database, LiveKit, and a stand-in for Google that
// signs in whoever the browser's "who" cookie names (see signIn). admins: those names become moderators.
const SECRET = 'e2e-secret';
export const uidOf = (who) => createHmac('sha256', SECRET).update(`google:${who}`).digest('base64url').slice(0, 16);
export async function startSite(admins = []) {
  await vacant(LIVEKIT, SITE, GOOGLE);
  const dir = mkdtempSync(path(tmpdir(), 'opentelecast-'));
  writeFileSync(path(dir, 'env'), Object.entries({
    LIVEKIT_URL: 'ws://127.0.0.1:7880',
    LIVEKIT_API_KEY: 'devkey',
    LIVEKIT_API_SECRET: 'secret',
    GOOGLE_CLIENT_ID: 'e2e-client',
    GOOGLE_CLIENT_SECRET: 'e2e-client-secret',
    GOOGLE_AUTH_URL: `${GOOGLE}/auth`,
    GOOGLE_TOKEN_URL: `${GOOGLE}/token`,
    SECRET,
    ADMINS: admins.map(uidOf).join(','),
  }).map(([k, v]) => `${k}=${v}`).join('\n'));
  const google = fakeGoogle();
  const stop = await boot([
    livekit(),
    spawn(process.execPath, [fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url)), 'dev',
      '--port', '8091', '--ip', '127.0.0.1', '--env-file', path(dir, 'env'), '--persist-to', path(dir, 'state'), '--show-interactive-dev-session=false'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
      stdio: 'ignore',
    }),
  ], SITE);
  return () => {
    stop();
    google.close();
    rmSync(dir, { recursive: true, force: true });
  };
}

// Google's two steps, as the site uses them: the sign-in page sends the browser back with a code, and the site
// swaps the code (here, the person's name) for an ID token. Checks the client secret like Google does.
function fakeGoogle() {
  return http.createServer((req, res) => {
    const u = new URL(req.url, GOOGLE);
    if (u.pathname === '/auth') {
      const back = new URL(u.searchParams.get('redirect_uri'));
      const who = /(?:^|; )who=([^;]+)/.exec(req.headers.cookie || '')?.[1];
      back.search = new URLSearchParams(who ? { code: who, state: u.searchParams.get('state') } : { error: 'access_denied', state: u.searchParams.get('state') });
      return res.writeHead(302, { location: back.href }).end();
    }
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const q = new URLSearchParams(body), b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      if (q.get('client_secret') !== 'e2e-client-secret') return res.writeHead(401).end('{}');
      const claims = { iss: 'https://accounts.google.com', aud: q.get('client_id'), sub: q.get('code'), exp: Math.floor(Date.now() / 1000) + 3600 };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id_token: `${b64({ alg: 'RS256' })}.${b64(claims)}.sig` }));
    });
  }).listen(8099, '127.0.0.1');
}

async function boot(kids, app) {
  let up = false;
  for (const k of kids) {
    k.on('error', (e) => {
      console.error(`Can't start ${k.spawnfile}: ${e.message}`);
      process.exit(1);
    });
    k.on('exit', (code) => {
      if (up) return;
      console.error(`${k.spawnargs.join(' ')} stopped (exit ${code}). Is something else using port 7880 or ${new URL(app).port}?`);
      process.exit(1);
    });
  }
  process.on('exit', () => kids.forEach((k) => k.kill())); // also when a test throws
  await until(() => fetch(LIVEKIT).then(() => true), 'LiveKit');
  await until(() => fetch(app).then(() => true), 'the app server', 30000);
  up = true;
  return () => kids.forEach((k) => k.kill());
}

export const browser = () => chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});

// A phone. camera: 'still' or 'clock' swaps Chrome's moving test camera for a drawing (see fakeCamera).
// spy: keep the page's WebRTC connections in window.pcs, for bandwidth stats.
export async function phone(b, label, { viewport = { width: 390, height: 844 }, scale = 1, camera, spy } = {}) {
  const page = await (await b.newContext({ viewport, deviceScaleFactor: scale })).newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  // Chrome also logs every HTTP error the app gets back; the app answers those itself (sign in first, wrong key).
  page.on('console', (m) => m.type() === 'error' && !ending && !m.text().startsWith('Failed to load resource') && errors.push(`${label}: ${m.text()}`));
  page.on('dialog', (d) => d.accept());
  if (camera) await page.addInitScript(fakeCamera, camera);
  if (spy) {
    await page.addInitScript(() => {
      const Real = RTCPeerConnection;
      window.pcs = [];
      window.RTCPeerConnection = class extends Real {
        constructor(...args) {
          super(...args);
          window.pcs.push(this);
        }
      };
    });
  }
  return page;
}

// 'still': a small picture that never changes, so it isn't HD and never moves.
// 'clock': 720p showing the time it was drawn as two rows of 24 black and white squares, so a viewer can read how
// old each frame is. Both browsers run on this machine, so they share one clock.
function fakeCamera(kind) {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (!c?.video) return real(c);
    const [w, h] = kind === 'still' ? [640, 360] : [1280, 720];
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = canvas.getContext('2d');
    setInterval(() => {
      g.fillStyle = '#3d6b35';
      g.fillRect(0, 0, w, h);
      if (kind !== 'clock') return;
      const t = Math.round(performance.timeOrigin + performance.now()) % 2 ** 24;
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < 24; i++) {
          g.fillStyle = (t >> (23 - i)) & 1 ? '#fff' : '#000';
          g.fillRect(((i + 1) * w) / 26, (0.2 + row * 0.35) * h, w / 26, 0.25 * h);
        }
      }
    }, kind === 'clock' ? 5 : 100);
    const stream = canvas.captureStream(30);
    if (c.audio) for (const t of (await real({ audio: c.audio })).getAudioTracks()) stream.addTrack(t);
    return stream;
  };
}

// Signs a phone in on the website as who (the stand-in for Google uses the name as the account), at the page hash.
export async function signIn(page, who, hash = '') {
  await page.context().addCookies([{ name: 'who', value: who, url: GOOGLE }]);
  await page.goto(`${SITE}/${hash}`);
  await page.click('#google');
  await page.waitForSelector('#signout', { state: 'visible' });
  return page;
}

// Joins the event on screen on the website. Crew roles fill in a name (and a sponsor) first.
export async function take(page, role, { name = '', ad = '' } = {}) {
  if (role !== 'viewer') {
    await page.evaluate(() => { document.querySelector('#crew-box').open = true; });
    await page.fill('#name', name);
    await page.fill('#ad', ad);
  }
  await page.click(`#join-${role}`);
  await page.waitForSelector(`#${role}-screen:not([hidden])`, { timeout: 15000 });
  return page;
}

export async function join(page, role, { event, name = '', ad = '' }) {
  await page.goto(`${APP}/#e=${event}${role === 'viewer' ? '' : '&crew=testcrew'}`);
  if (role !== 'viewer') {
    await page.fill('#name', name);
    await page.fill('#ad', ad);
  }
  await page.click(`#join-${role}`);
  await page.waitForSelector(`#${role}-screen:not([hidden])`, { timeout: 15000 });
  return page;
}

// What the host's Ctrl-C does: delete the room, which sends everyone in it away.
export function endEvent(room) {
  goodbyes();
  const auth = sign({ iss: 'devkey', exp: Math.floor(Date.now() / 1000) + 60, video: { roomCreate: true } }, 'secret');
  return fetch(`${LIVEKIT}/twirp/livekit.RoomService/DeleteRoom`, {
    method: 'POST',
    headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
    body: JSON.stringify({ room }),
  });
}

// Prints the total and returns the number of failures; page errors count as one.
export function done() {
  if (errors.length) {
    failed++;
    console.log(`not ok - no page errors\n  ${errors.join('\n  ')}`);
  } else console.log('ok - no page errors');
  console.log(failed ? `${failed} failed` : 'all passed');
  return failed;
}
