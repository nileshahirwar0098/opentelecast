// The whole app: home screen, the four roles, and the viewer's editor. Loaded by index.html.
import { pick, weigh } from './director.js';
import { highlight, summary, valid } from './score.js';
import { named, safety, site } from './site.js';

const { Room, RoomEvent, Track, VideoPresets, ConnectionQuality, DisconnectReason, createAudioAnalyser } = LivekitClient;
const $ = (s) => document.querySelector(s);
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
// Rotation in degrees a second, averaged: below this a camera counts as steady (on a tripod or resting on something).
// ponytail: a first guess; tune it with real phones on tripods and in hands.
const STEADY = 2;

// In a browser, the page's own server hands out tokens. In the app, the pasted event link says where that server is.
const inApp = !!window.Capacitor?.isNativePlatform();
let server = inApp ? '' : location.origin;
let leaving = false, joining = false;
const liker = (localStorage.liker ||= hex(16)); // one per browser or app, so a reload can't like a camera twice

const viewerLink = () => `${server}/#e=${encodeURIComponent($('#event').value.trim())}`;

function readLink(href) {
  const u = new URL(href), h = new URLSearchParams(u.hash.slice(1));
  if (inApp) server = u.origin;
  if (h.get('e')) $('#event').value = h.get('e');
  if (h.get('crew')) {
    $('#crew').value = h.get('crew');
    $('#crew-box').open = true;
  }
  showShare();
}

function showShare() {
  $('#share').textContent = server ? viewerLink() : '';
  $('#share-btn').hidden = !server;
}

$('#share-btn').onclick = async () => {
  const url = viewerLink();
  if (navigator.share) return navigator.share({ title: 'Watch live', url }).catch(() => {});
  const copied = await navigator.clipboard?.writeText(url).then(() => true, () => false);
  $('#share-btn span').textContent = copied ? 'Link copied' : 'Copy the link below';
};

$('#event').value = localStorage.event || 'main';
$('#app-link').hidden = !inApp;
$('#link').onchange = () => {
  try {
    readLink($('#link').value);
    localStorage.link = $('#link').value;
    $('#error').textContent = '';
  } catch {
    server = '';
    showShare();
    $('#error').textContent = 'Paste the whole link, starting with https://';
  }
};
if (!inApp) readLink(location.href);
else if (localStorage.link) {
  $('#link').value = localStorage.link;
  readLink(localStorage.link);
}
$('#event').oninput = showShare;
$('#name').value = localStorage.name || '';
$('#ad').value = localStorage.ad || '';
$('#error').textContent = sessionStorage.msg || '';
sessionStorage.removeItem('msg');

for (const role of ['viewer', 'camera', 'commentary', 'scorer']) {
  $(`#join-${role}`).onclick = async () => {
    if (joining) return;
    if (role === 'camera') window.DeviceMotionEvent?.requestPermission?.().catch(() => {}); // iPhones ask, and only on a tap
    joining = true;
    await join(role).catch((e) => { $('#error').textContent = e.message; });
    joining = false;
  };
}
for (const b of document.querySelectorAll('.leave')) b.onclick = () => { leaving = true; location.reload(); };
// On an OpenTelecast website people sign in and pick an event from a list; site() is null on a server.js host.
const online = inApp ? null : await site().catch((e) => { console.warn(e); return null; });
$('#home').hidden = false;

async function join(role) {
  if (!server) {
    $('#error').textContent = 'Paste the event link first. It starts with https://';
    return;
  }
  Object.assign(localStorage, { name: $('#name').value, ad: $('#ad').value, event: $('#event').value.trim() });
  const q = new URLSearchParams({ role, event: $('#event').value.trim(), name: $('#name').value, crew: $('#crew').value.trim(), ad: $('#ad').value });
  const res = await fetch(`${server}/token?${q}`).catch(() => null);
  const notOurs = 'That link doesn\'t lead to an OpenTelecast server. Check the event link.';
  if (!res) {
    $('#error').textContent = 'Can\'t reach the server. Check that the event link starts with https:// and that you\'re online.';
    return;
  }
  if (!res.ok) {
    // Our server explains itself in plain text (wrong crew key, bad event name). Anything else isn't ours.
    $('#error').textContent = res.headers.get('content-type')?.startsWith('text/plain') ? await res.text() : notOurs;
    return;
  }
  const { url, token } = await res.json().catch(() => ({}));
  if (!token) {
    $('#error').textContent = notOurs;
    return;
  }
  const room = new Room({ adaptiveStream: true, dynacast: true });
  await room.connect(url, token, { autoSubscribe: false }).catch((e) => {
    console.warn(e);
    throw new Error('Can\'t connect to the event right now. Check your signal, then try again.');
  });
  room.on(RoomEvent.Disconnected, (why) => leaving || ended(GOODBYE[why] || 'Lost the connection to the event.'));
  netWatch(room);
  $('#home').hidden = true;
  $(`#${role}-screen`).hidden = false;
  try {
    await { camera, commentary, scorer, viewer: watch }[role](room);
  } catch (e) {
    bail(e.name === 'NotAllowedError' ? 'Allow camera and microphone access, then try again.' : e.message);
  }
}

const GOODBYE = {
  [DisconnectReason.ROOM_DELETED]: 'The event has ended.',
  [DisconnectReason.PARTICIPANT_REMOVED]: 'You were removed from this event.',
  [DisconnectReason.DUPLICATE_IDENTITY]: 'You joined this event again from another tab or phone.',
};

function bail(msg) {
  leaving = true;
  sessionStorage.msg = msg;
  location.reload();
}

// Said over the last picture, not by reloading: when the host has stopped, its page can't load any more.
function ended(msg) {
  leaving = true;
  notice('');
  document.querySelector('dialog[open]')?.close();
  $('#ended-msg').textContent = msg;
  $('#ended').hidden = false;
}
$('#again').onclick = () => location.reload();

function keepAwake() {
  const lock = () => navigator.wakeLock?.request('screen').catch(() => {});
  lock();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && lock());
}

function clock(el) {
  const start = Date.now();
  setInterval(() => {
    const s = Math.floor((Date.now() - start) / 1000);
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 1000);
}

function notice(msg) {
  $('#net').textContent = msg;
  $('#net').hidden = !msg;
}

// Ground and venue networks drop out: say so instead of freezing silently.
function netWatch(room) {
  room
    .on(RoomEvent.SignalReconnecting, () => notice('Reconnecting…'))
    .on(RoomEvent.Reconnecting, () => notice('Reconnecting…'))
    .on(RoomEvent.Reconnected, () => notice(''))
    .on(RoomEvent.ConnectionQualityChanged, (quality, p) => {
      if (p !== room.localParticipant) return;
      if (quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost) notice('Weak signal');
      else if ($('#net').textContent === 'Weak signal') notice(''); // other notices stay until they are dealt with
    });
}

// Like counts for an event, { camera name: likes }. With a camera name, first sets my like for it on or off.
async function likes(event, cam, on) {
  const q = new URLSearchParams(cam ? { event, cam, by: liker, on: on ? '1' : '0' } : { event });
  const res = await fetch(`${server}/likes?${q}`, { method: cam ? 'POST' : 'GET' }).catch(() => null);
  return res?.ok ? res.json().catch(() => null) : null;
}

// The deliveries of the current over as little boxes, wickets red and boundaries green.
function balls(el, over) {
  el.replaceChildren(...over.map((b) => Object.assign(document.createElement('span'), { textContent: b, className: b === 'W' ? 'w' : b === '4' || b === '6' ? 'b' : '' })));
}

async function camera(room) {
  const me = room.localParticipant;
  await me.setCameraEnabled(true, { facingMode: 'environment', resolution: VideoPresets.h720.resolution });
  // Crowd noise is the point here, so the browser's voice filters go off.
  await me.setMicrophoneEnabled(true, { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  const track = me.getTrackPublication(Track.Source.Camera).videoTrack;
  const preview = $('#preview');
  track.attach(preview);
  let facing = 'environment';
  $('#flip').onclick = () => {
    facing = facing === 'user' ? 'environment' : 'user';
    track.restartTrack({ facingMode: facing, resolution: VideoPresets.h720.resolution }); // or it comes back at the default size
  };
  clock($('#cam-time'));
  keepAwake();

  const showLikes = async () => {
    const n = (await likes(room.name))?.[me.name];
    $('#cam-likes span').textContent = `${n} like${n === 1 ? '' : 's'}`;
    $('#cam-likes').hidden = !n;
  };
  showLikes();
  setInterval(showLikes, 10000);

  // Setup check. A camera that is steady, sideways, in HD and on a good signal gets its sponsor shown on air,
  // and viewers' editors favour steady sideways cameras.
  const ad = $('#ad').value.trim(), checks = { sideways: false, steady: null, hd: false, signal: true };
  let turned = 0, samples = 0, shake = null;
  addEventListener('devicemotion', ({ rotationRate: r }) => {
    if (r?.alpha == null) return; // no gyroscope
    turned += Math.hypot(r.alpha, r.beta, r.gamma);
    samples++;
  });
  function check() {
    if (samples) [shake, turned, samples] = [shake === null ? turned / samples : (shake + turned / samples) / 2, 0, 0];
    const { width = 0, height = 0 } = track.mediaStreamTrack.getSettings();
    Object.assign(checks, {
      sideways: preview.videoWidth > preview.videoHeight,
      steady: shake === null ? null : shake < STEADY, // null: this phone can't tell
      hd: Math.min(width, height) >= 720,
      signal: me.connectionQuality !== ConnectionQuality.Poor && me.connectionQuality !== ConnectionQuality.Lost,
    });
    for (const li of document.querySelectorAll('#checks li')) {
      const v = checks[li.dataset.check];
      li.className = v === true ? 'ok' : v === false ? 'bad' : '';
    }
    const ok = Object.values(checks).every((v) => v === true);
    $('#checks-note').textContent = ok ? (ad ? 'Your sponsor shows while you are on air.' : 'Editors favour this camera.')
      : Object.values(checks).includes(false) ? `Fix the crossed items ${ad ? 'to put your sponsor on air' : 'to get more air time'}.`
      : `This phone can't tell if it is steady${ad ? ', so no sponsor' : ''}.`;
    return ok;
  }

  // Motion score: how much a 32x18 copy of the picture changed in the last half second. Viewers' editors cut on it.
  const g = Object.assign(document.createElement('canvas'), { width: 32, height: 18 }).getContext('2d', { willReadFrequently: true });
  let last;
  setInterval(() => {
    g.drawImage(preview, 0, 0, 32, 18);
    const px = g.getImageData(0, 0, 32, 18).data;
    let diff = 0;
    if (last) for (let i = 1; i < px.length; i += 4) diff += Math.abs(px[i] - last[i]); // green channel, close enough to brightness
    last = px;
    const ok = check();
    const msg = { m: Number((diff / (32 * 18 * 255)).toFixed(4)), steady: checks.steady, ok };
    me.publishData(new TextEncoder().encode(JSON.stringify(msg)), { reliable: false, topic: 'motion' }).catch(() => {}); // lossy anyway
  }, 500);
}

async function commentary(room) {
  const me = room.localParticipant;
  await me.setMicrophoneEnabled(true); // voice filters stay on: they push the crowd down under your voice
  const mic = $('#mute');
  const { calculateVolume } = createAudioAnalyser(me.getTrackPublication(Track.Source.Microphone).audioTrack);
  setInterval(() => mic.style.setProperty('--level', calculateVolume().toFixed(3)), 150);
  mic.onclick = async () => {
    await me.setMicrophoneEnabled(!me.isMicrophoneEnabled);
    const on = me.isMicrophoneEnabled;
    mic.classList.toggle('muted', !on);
    mic.setAttribute('aria-label', on ? 'Mute' : 'Unmute');
    $('#mic-state').classList.toggle('off', !on);
    $('#mic-word').textContent = on ? 'ON AIR' : 'MUTED';
    $('#mic-hint').textContent = on ? 'Tap to mute' : 'Muted. Tap to talk again.';
  };
  clock($('#mic-time'));
  keepAwake();
}

// The scorer's pad. The match is saved on this phone, so the scorer can leave and come back, and every change
// goes out to viewers in this participant's attributes, which LiveKit also hands to anyone who joins later.
function scorer(room) {
  const me = room.localParticipant, key = `score:${room.name}`, FAIL = 'The score isn\'t reaching viewers.';
  let match = null, extra = '', chain = Promise.resolve();
  try {
    match = JSON.parse(localStorage[key]);
    if (!match.inns.flat().every(valid)) match = null;
  } catch {
    match = null;
  }
  $('#pad-event').textContent = named(room);
  keepAwake();

  function paint() {
    $('#setup').hidden = !!match;
    $('#board').hidden = !match;
    for (const b of document.querySelectorAll('[data-x]')) b.setAttribute('aria-pressed', b.dataset.x === extra);
    if (!match) return;
    const s = summary(match);
    $('#pad-bat').textContent = s.bat;
    $('#pad-runs').textContent = `${s.runs}/${s.wkts}`;
    $('#pad-overs').textContent = `${s.overs} overs${match.overs ? ` of ${match.overs}` : ''}`;
    $('#pad-note').textContent = s.note;
    balls($('#pad-over'), s.over);
    $('#end-inns').textContent = match.inns.length === 1 ? 'End innings' : 'End match';
    $('#end-inns').disabled = !!match.done;
  }
  // big asks viewers for a caption and a replay; t orders updates across scorer rejoins. One update at a time:
  // LiveKit confirms an update when its value comes back, and a newer one sent too soon would overtake it.
  function save(big = '') {
    if (match) localStorage[key] = JSON.stringify(match);
    else localStorage.removeItem(key);
    paint();
    const score = match ? JSON.stringify({ ...summary(match), t: Date.now(), big }) : '';
    chain = chain.then(() => me.setAttributes({ score }))
      .then(() => $('#net').textContent === FAIL && notice(''), () => notice(FAIL));
  }
  function add(code) {
    if (match.done) return;
    match.inns.at(-1).push(code);
    extra = '';
    save(highlight(code));
  }
  for (const b of document.querySelectorAll('[data-x]')) b.onclick = () => {
    extra = extra === b.dataset.x ? '' : b.dataset.x;
    paint();
  };
  for (const b of document.querySelectorAll('[data-r]')) b.onclick = () => add(extra + b.dataset.r);
  $('#out').onclick = () => add('W');
  $('#undo').onclick = () => {
    if (match.done) match.done = false;
    else if (match.inns.at(-1).length) match.inns.at(-1).pop();
    else if (match.inns.length > 1) match.inns.pop();
    save();
  };
  $('#end-inns').onclick = () => {
    if (!confirm(match.inns.length === 1 ? 'End this innings? The other team bats next.' : 'End the match?')) return;
    if (match.inns.length === 1) match.inns.push([]);
    else match.done = true;
    save();
  };
  $('#new-match').onclick = () => {
    if (!confirm('Start a new match? This score will be cleared.')) return;
    match = null;
    save();
  };
  $('#setup').onsubmit = (e) => {
    e.preventDefault();
    match = { teams: [$('#team1').value.trim(), $('#team2').value.trim()], overs: Number($('#overs').value) || 0, inns: [[]], done: false };
    save();
  };
  if (match) save(); // back after leaving: put the score up again
  else paint();
}

// Keeps the last seconds of a video element for replays: the picture is copied to a canvas and recorded in
// 4-second clips. Returns grab(), which ends the clip in progress and gives the last three, oldest first.
function recorder(video) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 540 });
  const type = window.MediaRecorder && ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type || !canvas.captureStream) return null;
  const g = canvas.getContext('2d');
  setInterval(() => {
    const { videoWidth: w, videoHeight: h } = video;
    if (!w) return;
    const s = Math.min(960 / w, 540 / h);
    g.fillRect(0, 0, 960, 540);
    g.drawImage(video, (960 - w * s) / 2, (540 - h * s) / 2, w * s, h * s);
  }, 33);
  const stream = canvas.captureStream(30);
  let clips = [], rec, stopped = () => {};
  function start() {
    const parts = [], r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_000_000 });
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = () => {
      clips = [...clips, new Blob(parts, { type })].slice(-3);
      stopped(r);
    };
    r.start();
    rec = r;
  }
  start();
  // Each clip starts on a fresh key frame, so it plays on its own: no seeking inside a recording, which browsers do badly.
  setInterval(() => {
    rec.stop();
    start();
  }, 4000);
  return () => new Promise((resolve) => {
    const r = rec;
    stopped = (s) => s === r && resolve(clips);
    setTimeout(() => resolve(clips), 1500); // a recorder that failed never reports
    r.stop();
    start();
  });
}

const ABOUT = {
  action: 'Cuts to the camera with the most movement.',
  fast: 'Quick cuts between the busiest cameras.',
  calm: 'Holds each shot and cuts only for big moments.',
  manual: 'Stays on the camera you tap.',
  grid: 'Shows every camera at once.',
};

async function watch(room) {
  const scores = {}, info = {}, skipped = new Set(), tiles = new Map(), adAt = {};
  let program = null, cutAt = 0, onMain = null, edit = 'action', top = 0, counts = {}, scoreAt = null;
  let mine = new Set();
  try { mine = new Set(JSON.parse(localStorage[`likes:${room.name}`] || '[]')); } catch {}
  const sound = $('#sound'), main = $('#program');
  const people = () => [...room.remoteParticipants.values()];
  const cams = () => people().filter((p) => p.identity.startsWith('camera-') && p.getTrackPublication(Track.Source.Camera));
  const upright = (id) => {
    const v = tiles.get(id)?.querySelector('video');
    return v?.videoHeight > v?.videoWidth;
  };
  $('#event-name').textContent = named(room);
  if (online) safety(room);

  function setEdit(name) {
    edit = name;
    document.body.dataset.style = name;
    for (const b of document.querySelectorAll('[data-edit]')) b.setAttribute('aria-checked', b.dataset.edit === name);
    $('#edit-note').textContent = ABOUT[name];
  }
  for (const b of document.querySelectorAll('[data-edit]')) b.onclick = () => setEdit(b.dataset.edit);
  $('#top').onchange = () => { top = Number($('#top').value); };
  $('#auto').checked = localStorage.auto !== '0';
  $('#auto').onchange = () => { localStorage.auto = $('#auto').checked ? '1' : '0'; };

  room.on(RoomEvent.DataReceived, (data, p, _kind, topic) => {
    if (topic !== 'motion' || !p) return;
    let msg;
    try {
      const text = new TextDecoder().decode(data);
      msg = text.startsWith('{') ? JSON.parse(text) : { m: Number(text) }; // version 0.1 cameras send only the number
    } catch {
      return;
    }
    const v = Math.min(1, Math.max(0, Number(msg.m) || 0)); // a camera can send anything
    scores[p.identity] = 0.6 * (scores[p.identity] || 0) + 0.4 * v; // smoothed over about a second
    info[p.identity] = { steady: typeof msg.steady === 'boolean' ? msg.steady : null, ok: msg.ok === true };
  });

  function paintLikes() {
    for (const [id, t] of tiles) {
      const name = room.remoteParticipants.get(id)?.name, b = t.querySelector('.like');
      b.setAttribute('aria-pressed', mine.has(name));
      b.querySelector('b').textContent = counts[name] || 0;
    }
  }
  const pollLikes = async () => {
    counts = (await likes(room.name)) || counts;
    paintLikes();
  };
  setInterval(pollLikes, 5000);

  // The score bug, from the scorer's attributes; with two scorers (or one that dropped and came back) the latest
  // update wins. A new four, six or wicket gets a caption and, if wanted, a replay.
  function showScore() {
    const read = (p) => {
      try { return JSON.parse(p.attributes.score); } catch { return null; }
    };
    const s = people().filter((p) => p.identity.startsWith('scorer-') && p.attributes.score).map(read)
      .filter((x) => Number.isFinite(x?.t)).sort((a, b) => b.t - a.t)[0];
    $('#score').hidden = $('#grid-score').hidden = $('#auto-box').hidden = !s;
    if (!s) return;
    $('#sc-bat').textContent = s.bat;
    $('#sc-runs').textContent = `${s.runs}/${s.wkts}`;
    $('#sc-overs').textContent = s.overs;
    $('#sc-note').textContent = s.note;
    $('#sc-note').hidden = !s.note;
    balls($('#sc-over'), s.over);
    $('#grid-score').textContent = `${s.bat} ${s.runs}/${s.wkts} (${s.overs} overs)${s.note ? `. ${s.note}` : ''}`;
    if (scoreAt !== null && s.t > scoreAt && s.big) caption(s.big);
    scoreAt = s.t;
  }

  let captionTimer;
  function caption(word) {
    $('#flash').textContent = word;
    $('#flash').hidden = false;
    clearTimeout(captionTimer);
    captionTimer = setTimeout(() => {
      $('#flash').hidden = true;
      if ($('#auto').checked && edit !== 'grid') replay(0.5);
    }, 1800);
  }

  // Instant replays of the main picture: the last 8 to 12 seconds, at full or half speed.
  const grab = recorder(main);
  $('#replays').hidden = !grab;
  let replaying = false, busy = false, endClip = () => {}; // busy lasts until the live picture is back
  function badge(word) {
    $('#badge-word').textContent = word;
    $('#badge').classList.toggle('replay', word !== 'LIVE');
  }
  async function replay(rate) {
    if (busy || !grab) return;
    busy = replaying = true;
    const v = $('#replay');
    v.hidden = $('#back').hidden = false;
    $('#sponsor').hidden = true;
    badge(rate < 1 ? 'SLOW-MO' : 'REPLAY');
    for (const clip of (await grab()).filter((c) => c.size)) {
      if (!replaying) break;
      const url = URL.createObjectURL(clip);
      v.src = url;
      v.defaultPlaybackRate = v.playbackRate = rate;
      const done = new Promise((r) => { v.onended = v.onerror = endClip = r; });
      v.play().catch(endClip);
      await done;
      URL.revokeObjectURL(url);
    }
    replaying = false;
    await new Promise((r) => { main.requestVideoFrameCallback?.(r); setTimeout(r, 300); }); // live picture ready first
    v.hidden = $('#back').hidden = true;
    v.removeAttribute('src');
    badge('LIVE');
    busy = false;
  }
  $('#replay-btn').onclick = () => replay(1);
  $('#slow-btn').onclick = () => replay(0.5);
  $('#back').onclick = () => {
    replaying = false;
    endClip();
  };

  // Bring the page in line with the room: sound menu, camera tiles, subscriptions, main picture, score.
  function sync() {
    const voices = people().filter((p) => p.identity.startsWith('commentary-'));
    if (['', ...voices.map((p) => p.identity)].join() !== [...sound.options].map((o) => o.value).join()) {
      const picked = sound.value;
      sound.replaceChildren(new Option('Event sound', ''), ...voices.map((p) => new Option(`Commentary: ${p.name}`, p.identity)));
      sound.value = voices.some((p) => p.identity === picked) ? picked : '';
    }

    for (const p of cams()) {
      if (tiles.has(p.identity)) continue;
      const t = document.createElement('div');
      t.className = 'tile';
      t.innerHTML = '<button class="pick"><video muted playsinline></video><span></span><i></i></button>'
        + '<input type="checkbox" checked aria-label="Use in my edit">'
        + '<button class="like" aria-pressed="false" aria-label="Like this camera"><svg class="ic" aria-hidden="true"><use href="#i-heart"/></svg><b>0</b></button>';
      t.querySelector('span').textContent = p.name;
      t.querySelector('.pick').onclick = () => {
        if (skipped.delete(p.identity)) t.querySelector('input').checked = true; // tapping a camera you dropped brings it back
        setEdit('manual');
        cut(p.identity);
      };
      t.querySelector('input').onchange = (e) => {
        if (e.target.checked) skipped.delete(p.identity);
        else skipped.add(p.identity);
        sync();
      };
      t.querySelector('.like').onclick = async () => {
        const on = !mine.has(p.name);
        if (on) mine.add(p.name);
        else mine.delete(p.name);
        localStorage[`likes:${room.name}`] = JSON.stringify([...mine]);
        counts = { ...counts, [p.name]: Math.max(0, (counts[p.name] || 0) + (on ? 1 : -1)) }; // show it at once
        paintLikes();
        counts = (await likes(room.name, p.name, on)) || counts;
        paintLikes();
      };
      tiles.set(p.identity, t);
      $('#strip').append(t);
      pollLikes();
    }
    for (const [id, t] of tiles) {
      if (room.remoteParticipants.has(id)) continue;
      t.remove();
      tiles.delete(id);
    }

    // Pictures of every camera in my edit; sound from the commentator I picked, or else from the camera on air.
    for (const p of people()) {
      for (const pub of p.trackPublications.values()) {
        const want = pub.kind === Track.Kind.Video ? !skipped.has(p.identity) : p.identity === (sound.value || program);
        if (pub.isDesired !== want) pub.setSubscribed(want);
      }
    }

    const onAir = room.remoteParticipants.get(program);
    const track = onAir?.getTrackPublication(Track.Source.Camera)?.videoTrack;
    if (track !== onMain) {
      hold();
      onMain?.detach(main);
      track?.attach(main);
      onMain = track;
    }
    for (const [id, t] of tiles) t.classList.toggle('on', id === program);
    $('#on-air').textContent = onAir?.name ?? '';
    $('#on-air').hidden = !onAir;
    $('#status').hidden = tiles.size > 0;
    showScore();
  }

  // A new picture takes a frame or two to arrive, so the old one stays up until it does: no black flash on a cut.
  const still = $('#still');
  function hold() {
    if (!main.videoWidth) return;
    Object.assign(still, { width: main.videoWidth, height: main.videoHeight });
    still.getContext('2d').drawImage(main, 0, 0);
    still.hidden = false;
    const done = () => { still.hidden = true; };
    main.requestVideoFrameCallback?.(done);
    setTimeout(done, 1000);
  }

  function cut(id) {
    if (id === program) return;
    program = id;
    cutAt = performance.now();
    $('#sponsor').hidden = true;
    sync();
  }

  room
    .on(RoomEvent.ParticipantConnected, sync)
    .on(RoomEvent.ParticipantDisconnected, sync)
    .on(RoomEvent.ParticipantAttributesChanged, showScore)
    .on(RoomEvent.TrackPublished, sync)
    .on(RoomEvent.TrackUnpublished, sync)
    .on(RoomEvent.TrackSubscribed, (track, _pub, p) => {
      if (track.kind === Track.Kind.Audio) document.body.append(track.attach());
      else {
        const v = tiles.get(p.identity)?.querySelector('video');
        if (v) track.attach(v);
      }
      sync();
    })
    .on(RoomEvent.TrackUnsubscribed, () => {
      for (const a of document.querySelectorAll('audio')) if (!a.srcObject) a.remove(); // LiveKit has already detached it
      sync();
    })
    .on(RoomEvent.AudioPlaybackStatusChanged, () => { $('#unmute').hidden = room.canPlaybackAudio; });
  $('#unmute').onclick = () => room.startAudio();
  $('#unmute').hidden = room.canPlaybackAudio;
  sound.onchange = sync;
  setEdit('action');
  sync();

  // Full screen where the browser allows it (iPhones don't), turned sideways on phones.
  const fs = $('#fullscreen');
  fs.hidden = !document.fullscreenEnabled;
  fs.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await $('#viewer-screen').requestFullscreen();
        await screen.orientation?.lock?.('landscape');
      }
    } catch {} // both are extras; some devices refuse them
  };

  // Sideways, the controls float over the picture: fade them out when nobody touches the screen.
  let idle;
  const wake = () => {
    document.body.classList.remove('idle');
    clearTimeout(idle);
    idle = setTimeout(() => document.body.classList.add('idle'), 3500);
  };
  for (const type of ['pointermove', 'pointerdown', 'keydown']) addEventListener(type, wake);
  wake();
  keepAwake();

  // The editor: every half second, the chosen style says which camera should be on air. "Top N liked" narrows the
  // cameras it may use; a camera you tapped in manual stays until it leaves.
  let sponsorTimer;
  setInterval(() => {
    const ranked = cams().filter((p) => !skipped.has(p.identity)).sort((a, b) => (counts[b.name] || 0) - (counts[a.name] || 0));
    const pool = (top ? ranked.slice(0, top) : ranked)
      .map((p) => ({ id: p.identity, score: weigh(scores[p.identity] || 0, { steady: info[p.identity]?.steady, upright: upright(p.identity) }) }));
    if (edit !== 'manual' || !room.remoteParticipants.has(program)) cut(pick(edit, pool, program, (performance.now() - cutAt) / 1000));
    for (const [id, t] of tiles) {
      t.querySelector('i').style.width = `${Math.min(100, (scores[id] || 0) * 1000)}%`;
      t.classList.toggle('out', !pool.some((c) => c.id === id));
    }
    // A camera's sponsor goes on air for 8 seconds, at most once a minute, while its setup check passes.
    const ad = room.remoteParticipants.get(program)?.attributes?.ad;
    if (ad && edit !== 'grid' && info[program]?.ok && !upright(program) && !busy && Date.now() - (adAt[program] || 0) > 60000) {
      adAt[program] = Date.now();
      $('#sponsor-name').textContent = ad;
      $('#sponsor').hidden = false;
      clearTimeout(sponsorTimer);
      sponsorTimer = setTimeout(() => { $('#sponsor').hidden = true; }, 8000);
    }
  }, 500);
}
