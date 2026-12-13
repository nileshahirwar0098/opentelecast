// Test harness: starts LiveKit and the app server on this machine and opens phones in headless Chrome with fake
// cameras. Needs livekit-server on the PATH and Google Chrome (or CHROME=/path/to/chrome).
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { sign } from '../jwt.js';

export const APP = 'http://localhost:8090'; // not 8080, so a copy you are running doesn't get in the way
const LIVEKIT = 'http://127.0.0.1:7880';
const errors = [];
let failed = 0, ending = false; // once the host ends the event, LiveKit logs its connections closing: expected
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

// LiveKit in dev mode (keys devkey/secret, this machine only) and the app server, with crew key testcrew.
export async function start() {
  const kids = [
    spawn('livekit-server', ['--dev', '--bind', '127.0.0.1'], { stdio: 'ignore' }),
    spawn(process.execPath, ['server.js'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, PORT: '8090', LIVEKIT_URL: 'ws://127.0.0.1:7880', CREW_KEY: 'testcrew' },
      stdio: 'ignore',
    }),
  ];
  let up = false;
  for (const k of kids) {
    k.on('error', (e) => {
      console.error(`Can't start ${k.spawnfile}: ${e.message}`);
      process.exit(1);
    });
    k.on('exit', (code) => {
      if (up) return;
      console.error(`${k.spawnargs.join(' ')} stopped (exit ${code}). Is something else using port 7880 or 8090?`);
      process.exit(1);
    });
  }
  process.on('exit', () => kids.forEach((k) => k.kill())); // also when a test throws
  await until(() => fetch(LIVEKIT).then(() => true), 'LiveKit');
  await until(() => fetch(APP).then(() => true), 'the app server');
  await wait(300); // a copy left running elsewhere answers too; ours would have exited by now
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
  page.on('console', (m) => m.type() === 'error' && !ending && errors.push(`${label}: ${m.text()}`));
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
  ending = true;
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
