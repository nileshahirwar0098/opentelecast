// Host an event with one command, on a computer or on an Android phone in Termux: `npm run host -- final`.
// Starts LiveKit with fresh keys, the app server, and free Cloudflare quick tunnels that give it HTTPS links.
// With LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET set (LiveKit Cloud), it uses that instead of a local LiveKit.
// Needs cloudflared, and livekit-server unless you use LiveKit Cloud. Ctrl-C ends the event.
import { spawn } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sign } from './jwt.js';

const quit = (msg) => {
  console.error(msg);
  process.exit(1);
};
const event = process.argv[2] || 'main';
if (!/^[\w-]{1,64}$/.test(event)) quit('Event names use letters, digits, - and _ only.');
const { LIVEKIT_URL: cloud, PORT: port = '8080' } = process.env;
const keys = cloud
  ? { key: process.env.LIVEKIT_API_KEY, secret: process.env.LIVEKIT_API_SECRET }
  : { key: `API${randomBytes(6).toString('hex')}`, secret: randomBytes(24).toString('hex') };
if (!keys.key || !keys.secret) quit('With LIVEKIT_URL, set LIVEKIT_API_KEY and LIVEKIT_API_SECRET too.');

const kids = [];
let stopping = false, dir;

// Ends the event for everyone in it, so their phones say so instead of freezing on the last picture.
function endEvent() {
  const api = (cloud || 'http://127.0.0.1:7880').replace(/^ws/, 'http');
  const auth = sign({ iss: keys.key, exp: Math.floor(Date.now() / 1000) + 60, video: { roomCreate: true } }, keys.secret);
  return fetch(`${api}/twirp/livekit.RoomService/DeleteRoom`, {
    method: 'POST',
    headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
    body: JSON.stringify({ room: event }),
    signal: AbortSignal.timeout(2000),
  }).catch(() => {});
}

// Ctrl-C ends the event; a crash doesn't, so restarting this after one leaves a LiveKit Cloud event running.
// In a terminal, Ctrl-C reaches LiveKit and cloudflared as well. Both keep open connections going when told to stop,
// and a second signal ends cloudflared at once. So the goodbyes get a second to reach the phones before that signal,
// and anything still running 3 s later is killed.
async function stop(code = 0, end = false) {
  if (stopping) return;
  stopping = true;
  if (end) {
    await endEvent();
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (dir) rmSync(dir, { recursive: true, force: true }); // the LiveKit keys
  const left = kids.filter((k) => k.exitCode === null && k.signalCode === null);
  for (const k of left) k.kill();
  const force = setTimeout(() => {
    for (const k of left) k.kill('SIGKILL');
    process.exit(code);
  }, 3000);
  Promise.all(left.map((k) => new Promise((r) => k.once('exit', r)))).then(() => {
    clearTimeout(force);
    process.exit(code);
  });
}
process.on('SIGINT', () => stop(0, true)).on('SIGTERM', () => stop(0, true));

// stdio: where the program's output goes. A pipe must be read, or a chatty program stalls.
function run(cmd, args, { env = {}, stdio = ['ignore', 'inherit', 'inherit'] } = {}) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio });
  p.on('error', () => {
    console.error(`Can't run ${cmd}. Install it first: see docs/at-the-ground.md`);
    stop(1);
  });
  p.on('exit', (code) => stopping || (console.error(`${cmd} stopped (exit ${code}).`), stop(1)));
  kids.push(p);
  return p;
}

// A free https://….trycloudflare.com address for a local port, once cloudflared has connected it. The link from
// here to Cloudflare uses post-quantum key exchange; PQ=0 turns that off for networks that block it (it needs UDP).
// Nothing here looks the new name up: asked before Cloudflare creates it, this machine caches "not found" for minutes.
function tunnel(to) {
  const p = run('cloudflared', ['tunnel', '--no-autoupdate', ...(process.env.PQ === '0' ? [] : ['--post-quantum']), '--url', to], { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((resolve) => {
    let log = '';
    setTimeout(() => {
      if (log === null) return;
      console.error(`cloudflared couldn't connect to Cloudflare.${process.env.PQ === '0' ? '' : ' If this network blocks UDP, try again with PQ=0.'}`);
      stop(1);
    }, 45000);
    p.stderr.on('data', (d) => {
      if (log === null) return; // done; keep reading so cloudflared never stalls
      log += d;
      const url = log.match(/https:\/\/[-a-z0-9]+\.trycloudflare\.com/)?.[0];
      if (url && log.includes('Registered tunnel connection')) {
        log = null;
        resolve(url);
      }
    });
  });
}

// A new name takes a few seconds to reach DNS, and a phone that asks too early can be told "no such site" for
// minutes. So the links are shown once Cloudflare's public resolver knows the name. Asking it directly keeps a miss
// out of this machine's cache. Some networks block outside DNS: then this gives up after about 20 s.
async function published(url) {
  const dns = new Resolver({ timeout: 1000, tries: 1 });
  dns.setServers(['1.1.1.1']);
  const end = Date.now() + 20000;
  while (Date.now() < end && !(await dns.resolve4(new URL(url).hostname).then(() => true, () => false))) {
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Waits for a local service to answer.
async function ready(url) {
  for (let i = 0; i < 30; i++) {
    if (await fetch(url).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.error(`${url} isn't answering.`);
  stop(1);
}

if (!cloud) {
  // Signalling only through the tunnel; media goes straight to this machine's own addresses on UDP 7882 or TCP 7881.
  // Quiet logs: the WebRTC library reports every network it can't reach (a VPN, say) as an error with a stack trace.
  dir = mkdtempSync(join(tmpdir(), 'opentelecast-'));
  const config = join(dir, 'livekit.yaml');
  writeFileSync(config, `port: 7880\nbind_addresses: ["127.0.0.1"]\nrtc:\n  tcp_port: 7881\n  udp_port: 7882\nkeys:\n  ${keys.key}: ${keys.secret}\nlogging:\n  level: warn\n  pion_level: fatal\n`, { mode: 0o600 });
  run('livekit-server', ['--config', config]);
}

const [app, media] = await Promise.all([tunnel(`http://127.0.0.1:${port}`), cloud || tunnel('http://127.0.0.1:7880')]);
const crew = randomBytes(6).toString('hex');
run(process.execPath, [join(import.meta.dirname, 'server.js')], {
  stdio: ['ignore', 'ignore', 'inherit'], // it prints its own links; the ones below are the public ones
  env: { PORT: port, PUBLIC_URL: app, LIVEKIT_URL: cloud || media.replace('https:', 'wss:'), LIVEKIT_API_KEY: keys.key, LIVEKIT_API_SECRET: keys.secret, CREW_KEY: crew },
});
await Promise.all([ready(`http://127.0.0.1:${port}/`), cloud || ready('http://127.0.0.1:7880/')]);
await Promise.all([published(app), cloud || published(media)]);

if (!stopping) console.log(`
OpenTelecast is live. Keep this running; Ctrl-C ends the event.

Viewers: ${app}/#e=${event}
Crew:    ${app}/#e=${event}&crew=${crew}
         (camera, commentary and scorer: share it only with your crew)
New links can take a minute to start working everywhere.
${cloud ? '' : `
Video goes straight to this machine, so cameras and viewers must be on its Wi-Fi or hotspot.
For viewers anywhere else, use LiveKit Cloud: see docs/at-the-ground.md.
`}`);
