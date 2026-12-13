// Measures what viewers get, with every phone on this machine (so no network delay): how old the picture is when
// it reaches the screen, how long Watch takes to show a picture, how long a cut takes to turn sharp, and the
// bandwidth each phone uses. Run: npm run bench (needs livekit-server and Google Chrome).
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { APP, browser, join, phone, start, until, wait } from './harness.js';

const stop = await start();
const b = await browser();
const event = `bench${Date.now()}`;
const median = (xs) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)];
const pct = (xs, p) => [...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
const SIDEWAYS = { viewport: { width: 844, height: 390 }, scale: 3 }; // a phone turned sideways, 2532 pixels wide

const clock = await join(await phone(b, 'clock', { camera: 'clock', spy: true }), 'camera', { event, name: 'Clock' });
for (const name of ['Gate', 'Pavilion']) await join(await phone(b, name), 'camera', { event, name });

// Time to first picture: from pressing Watch to the main picture showing, five fresh viewers.
const firsts = [];
for (let i = 0; i < 5; i++) {
  const v = await phone(b, `first ${i}`, SIDEWAYS);
  await v.goto(`${APP}/#e=${event}`);
  const t = Date.now();
  await v.click('#join-viewer');
  await v.waitForFunction(() => document.querySelector('#program').videoWidth > 0, null, { timeout: 15000 });
  firsts.push(Date.now() - t);
  await v.context().close();
}

const v = await join(await phone(b, 'viewer', { ...SIDEWAYS, spy: true }), 'viewer', { event });
await until(() => v.evaluate(() => document.querySelectorAll('.tile').length === 3), 'three cameras');

// A cut: tap a camera, then time its first frame on the main picture and its first 720p frame.
const cut = (name) => v.evaluate((name) => new Promise((resolve) => {
  const main = document.querySelector('#program');
  const t = performance.now();
  [...document.querySelectorAll('.tile')].find((x) => x.querySelector('span').textContent === name).querySelector('.pick').click();
  let first = null;
  const frame = (now, meta) => {
    first ??= now - t;
    if (meta.width >= 1280) resolve({ first, sharp: now - t });
    else main.requestVideoFrameCallback(frame);
  };
  main.requestVideoFrameCallback(frame);
  setTimeout(() => resolve({ first, sharp: null }), 10000);
}), name);
const cuts = [];
for (const name of ['Gate', 'Pavilion', 'Gate', 'Pavilion', 'Gate', 'Pavilion']) {
  await wait(4000); // long enough for the camera to drop back to a small picture
  cuts.push(await cut(name));
}

// Bits a second per video stream, over five seconds. dir: 'inbound-rtp' (downloads) or 'outbound-rtp' (uploads).
const rates = async (page, dir) => {
  const snap = () => page.evaluate(async (dir) => {
    const out = {};
    for (const pc of window.pcs) {
      for (const s of (await pc.getStats()).values()) {
        if (s.type === dir && s.kind === 'video') out[s.id] = { bytes: s.bytesReceived ?? s.bytesSent, w: s.frameWidth ?? 0 };
      }
    }
    return out;
  }, dir);
  const a = await snap();
  await wait(5000);
  const z = await snap();
  return Object.entries(z).map(([id, s]) => ({ kbps: Math.round(((s.bytes - (a[id]?.bytes ?? 0)) * 8) / 5000), w: s.w }));
};
const sum = (xs) => xs.reduce((n, x) => n + x.kbps, 0);
const sizes = (xs) => xs.filter((s) => s.kbps > 0).sort((x, y) => x.w - y.w).map((s) => `${s.w} wide ${s.kbps}`).join(', ');

// Clock on air: how old each frame is when shown, read from the time drawn into it.
await cut('Clock');
await until(() => v.evaluate(() => document.querySelector('#program').videoWidth >= 1280), 'a sharp picture');
const ages = await v.evaluate(() => new Promise((resolve) => {
  const main = document.querySelector('#program'), out = [];
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  let seen = 0;
  const frame = (now, meta) => {
    seen++;
    c.width = meta.width;
    c.height = meta.height;
    g.drawImage(main, 0, 0, c.width, c.height);
    const row = (r) => {
      let n = 0;
      for (let i = 0; i < 24; i++) {
        const px = g.getImageData(Math.floor(((i + 1.5) * c.width) / 26), Math.floor((0.325 + r * 0.35) * c.height), 1, 1).data;
        n = n * 2 + (px[1] > 128 ? 1 : 0);
      }
      return n;
    };
    const drawn = row(0);
    if (drawn === row(1)) { // both rows agree: the frame came through clean
      const age = (Math.round(performance.timeOrigin + meta.expectedDisplayTime) - drawn + 2 ** 24) % 2 ** 24;
      if (age < 5000) out.push(age);
    }
    if (out.length < 300 && seen < 1000) main.requestVideoFrameCallback(frame);
    else resolve({ ages: out, seen });
  };
  main.requestVideoFrameCallback(frame);
}));
const [down, upOn] = await Promise.all([rates(v, 'inbound-rtp'), rates(clock, 'outbound-rtp')]); // same five seconds
await cut('Gate');
await wait(5000); // the camera notices nobody wants its big picture any more
const upOff = await rates(clock, 'outbound-rtp');

const big = down.filter((s) => s.w >= 1280), small = down.filter((s) => s.w > 0 && s.w < 1280);
const cpu = os.cpus()[0].model.trim(), gb = Math.round(os.totalmem() / 2 ** 30);
const lk = execFileSync('livekit-server', ['--version']).toString().trim().replace('livekit-server version ', '');
console.log(`
${cpu}, ${gb} GB, ${os.platform()} ${os.release()}, Chrome ${b.version()}, LiveKit ${lk}. Every phone on this machine.

| Measure | Result |
|---|---|
| Picture age when shown, camera to screen (${ages.ages.length} of ${ages.seen} frames read) | median ${median(ages.ages)} ms, 95% under ${pct(ages.ages, 0.95)} ms |
| Watch pressed to first picture (5 viewers) | median ${median(firsts)} ms, slowest ${Math.max(...firsts)} ms |
| Cut: new camera's first frame | median ${Math.round(median(cuts.map((c) => c.first)))} ms |
| Cut: first 720p frame | median ${Math.round(median(cuts.map((c) => c.sharp ?? Infinity)))} ms |
| Viewer download, main picture (720p) | ${sum(big)} kb/s |
| Viewer download, each small picture | ${small.length ? Math.round(sum(small) / small.length) : 0} kb/s (${small.length} pictures) |
| Camera upload while on air | ${sum(upOn)} kb/s (${sizes(upOn)}) |
| Camera upload while off air | ${sum(upOff)} kb/s (${sizes(upOff)}) |
`);
await b.close();
stop();
process.exit(0);
