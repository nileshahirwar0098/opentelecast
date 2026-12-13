// End to end: a real LiveKit, the app server and six phones in headless Chrome, through one cricket match.
// Run: npm run e2e (needs livekit-server and Google Chrome).
import http from 'node:http';
import { APP, browser, done, endEvent, expect, join, phone, start, wait } from './harness.js';

const stop = await start();
const b = await browser();
const event = `e2e${Date.now()}`; // fresh each run, so nothing carries over

// The server: who may join as what, and what it lets through.
const get = (path, init) => fetch(`${APP}${path}`, init);
const claims = async (q) => JSON.parse(Buffer.from((await (await get(`/token?${q}`)).json()).token.split('.')[1], 'base64url'));
await expect('anyone may watch', async () => (await get(`/token?role=viewer&event=${event}`)).status, 200);
await expect('a camera needs the crew key', async () => (await get(`/token?role=camera&event=${event}`)).text(), 'Wrong crew key.');
await expect('viewers are hidden and can only watch', async () => {
  const { video } = await claims(`role=viewer&event=${event}`);
  return video.hidden && !video.canPublish && !video.canPublishData && !video.canUpdateOwnMetadata;
}, true);
await expect('names and sponsor lines lose control and direction characters, and are cut to 40', async () => {
  const c = await claims(`role=camera&event=${event}&crew=testcrew&name=${encodeURIComponent('Cam\u0007 One')}&ad=${encodeURIComponent('‮Sharma Sports\nMain Bazar, open every day till late night')}`);
  return `${c.name}|${c.attributes.ad}`;
}, 'Cam One|Sharma Sports Main Bazar, open every day');
await expect('only cameras get a sponsor line', async () => (await claims(`role=viewer&event=${event}&ad=x`)).attributes, undefined);
await expect('bad event names are refused', async () => (await get('/token?role=viewer&event=a/b')).status, 400);
const by = 'ab'.repeat(16);
await get(`/token?role=camera&event=${event}x&crew=testcrew&name=Gate`);
await expect('a like counts once, however often it is sent', async () => {
  for (let i = 0; i < 3; i++) await get(`/likes?event=${event}x&cam=Gate&by=${by}`, { method: 'POST' });
  return (await get(`/likes?event=${event}x`)).text();
}, '{"Gate":1}');
await expect('and can be taken back', async () => (await get(`/likes?event=${event}x&cam=Gate&by=${by}&on=0`, { method: 'POST' })).text(), '{}');
await expect('only cameras that joined can be liked', async () => (await get(`/likes?event=${event}x&cam=Nobody&by=${by}`, { method: 'POST' })).status, 400);
// fetch() would tidy these paths up before sending them, so they go out raw.
const raw = (path) => new Promise((r) => http.get(`${APP}${path}`, (res) => r(res.resume().statusCode)).on('error', () => r(0)));
await expect('files outside public/ stay out of reach', async () => [await raw('/../server.js'), await raw('/%2e%2e/server.js'), await raw('/..%2fserver.js')].join(), '404,404,404');
await expect('pages only run the server\'s own scripts', async () => (await get('/')).headers.get('content-security-policy'), /^default-src 'self';/);

// The crew: two cameras, a commentator and a scorer.
const text = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  return el && !el.closest('[hidden]') ? el.innerText.replace(/\s+/g, ' ').trim() : null;
}, sel);
const tiles = (page) => page.evaluate(() => [...document.querySelectorAll('.tile')].map((t) => ({
  name: t.querySelector('span').textContent,
  on: t.classList.contains('on'),
  out: t.classList.contains('out'),
  likes: Number(t.querySelector('.like b').textContent),
  mine: t.querySelector('.like').getAttribute('aria-pressed') === 'true',
})));
const tile = async (page, name) => (await tiles(page)).find((t) => t.name === name);
const onAir = async (page) => (await tiles(page)).find((t) => t.on)?.name ?? null;
const checks = (page) => page.evaluate(() => [...document.querySelectorAll('#checks li')]
  .map((li) => `${li.dataset.check}:${li.className || '?'}`).join(' ') + ` | ${document.querySelector('#checks-note').textContent}`);
const badge = (page) => page.evaluate(() => document.querySelector('#badge-word').textContent);

const square = await join(await phone(b, 'Square leg', { camera: 'still' }), 'camera', { event, name: 'Square leg' });
const bowler = await join(await phone(b, "Bowler's end"), 'camera', { event, name: "Bowler's end", ad: 'Sharma Sports' });
// On a tripod: the gyroscope reports almost no rotation.
await bowler.evaluate(() => setInterval(() => dispatchEvent(new DeviceMotionEvent('devicemotion', { rotationRate: { alpha: 0.3, beta: 0.2, gamma: 0.1 }, interval: 16 })), 50));
const ana = await join(await phone(b, 'Ana'), 'commentary', { event, name: 'Ana' });
const scorer = await join(await phone(b, 'Scorer'), 'scorer', { event, name: 'Scorer' });
await scorer.fill('#team1', 'Rangers');
await scorer.fill('#team2', 'Strikers');
await scorer.fill('#overs', '6');
await scorer.click('#setup button');

const v1 = await join(await phone(b, 'viewer 1'), 'viewer', { event });
await expect('a viewer sees both cameras', async () => (await tiles(v1)).map((t) => t.name).sort().join(), "Bowler's end,Square leg");
await expect('the editor puts the busier camera on air', () => onAir(v1), "Bowler's end");
await expect('the main picture plays', () => v1.evaluate(() => document.querySelector('#program').videoWidth > 0), true);
await expect('the commentator is in the sound menu', () => v1.evaluate(() => [...document.querySelectorAll('#sound option')].map((o) => o.textContent).join()), 'Event sound,Commentary: Ana');
await expect('a camera on a tripod passes every setup check', () => checks(bowler), 'sideways:ok steady:ok hd:ok signal:ok | Your sponsor shows while you are on air.');
await expect('a low-res camera with no gyroscope is told what to fix', () => checks(square), 'sideways:ok steady:? hd:bad signal:ok | Fix the crossed items to get more air time.');
await expect('the sponsor of a camera that passes shows while it is on air', () => text(v1, '#sponsor-name'), 'Sharma Sports');

// The match.
await scorer.click('[data-r="1"]');
await scorer.click('[data-r="4"]');
await expect('a four reaches the score bug', () => text(v1, '#score'), /^Rangers 5\/0 0\.2/);
await expect('and gets a caption', () => text(v1, '#flash'), 'FOUR', 3000);
await expect('then a slow-motion replay', () => badge(v1), 'SLOW-MO', 5000);
await wait(300); // let it start playing
const speed = () => v1.evaluate(() => document.querySelector('#replay').currentTime);
const t0 = await speed();
await wait(1000);
await expect('at half speed', async () => (await speed()) - t0, (d) => d > 0.3 && d < 0.7, 0);
await v1.click('#back');
await expect('"Back to live" ends it', () => badge(v1), 'LIVE');

// Quick taps, the way a scorer makes them: a wide, then a wicket.
await scorer.click('[data-x="wd"]');
await scorer.click('[data-r="0"]');
await scorer.click('#out');
await expect('extras and wickets add up', () => text(v1, '#score'), /^Rangers 6\/1 0\.3/);
await expect('the wicket gets a caption', () => text(v1, '#flash'), 'WICKET', 3000);
await wait(3000);
await expect('quick taps leave the scorer without a false warning', () => scorer.evaluate(() => document.querySelector('#net').hidden), true, 0);
await v1.evaluate(() => document.querySelector('#back').click());

await scorer.click('#scorer-screen .leave');
await expect('the score bug goes when the scorer leaves', () => text(v1, '#score'), null);
await scorer.click('#join-scorer');
await expect('a scorer who comes back gets the match back', () => text(scorer, '#pad-runs'), '6/1', 15000);
await expect('and viewers see it again', () => text(v1, '#score'), /^Rangers 6\/1 0\.3/);

// Likes, and editing with them.
await v1.click('.tile:has-text("Square leg") .like');
await expect('a like counts at once', async () => { const t = await tile(v1, 'Square leg'); return t.likes === 1 && t.mine; }, true);
await v1.selectOption('#top', '1');
await expect('"Most liked only" puts the liked camera on air', () => onAir(v1), 'Square leg');
await expect('and drops the other from the edit', async () => (await tile(v1, "Bowler's end")).out, true);
await v1.selectOption('#top', '0');
await expect('with every camera back, the busier one returns', () => onAir(v1), "Bowler's end", 25000);
await v1.click('#replay-btn');
await expect('a replay on request plays at full speed', () => v1.evaluate(() => {
  const r = document.querySelector('#replay');
  return !r.hidden && r.playbackRate === 1 && !r.paused && document.querySelector('#badge-word').textContent === 'REPLAY';
}), true, 5000);
await v1.click('#back');

const v2 = await join(await phone(b, 'viewer 2', { viewport: { width: 844, height: 390 } }), 'viewer', { event });
await expect('a late joiner gets the score with this over\'s balls', () => text(v2, '#score'), 'Rangers 6/1 0.3 1 4 Wd W');
await expect('and the likes', async () => (await tile(v2, 'Square leg'))?.likes, 1);
await v1.click('.tile:has-text("Square leg") .pick');
await expect('tapping a camera puts it on air and switches to Manual', async () => `${await onAir(v1)}|${await v1.evaluate(() => document.body.dataset.style)}`, 'Square leg|manual');
await v1.click('[data-edit=grid]');
await expect('grid view shows the score as one line', () => text(v1, '#grid-score'), 'Rangers 6/1 (0.3 overs)');
await expect('a camera sees how many people like it', () => text(square, '#cam-likes'), '1 like', 15000);
await scorer.click('#undo');
await expect('undo takes the wicket back', () => text(v2, '#score'), /^Rangers 6\/0 0\.2/);
await square.click('#camera-screen .leave');
await expect('a camera that leaves drops off the strip', async () => (await tiles(v2)).map((t) => t.name).join(), "Bowler's end");

// The host ends the event.
await endEvent(event);
for (const [who, page] of [['camera', bowler], ['commentator', ana], ['scorer', scorer], ['viewer', v1], ['late viewer', v2]]) {
  await expect(`the ${who} is told the event has ended`, () => text(page, '#ended-msg'), 'The event has ended.');
}

await b.close();
stop();
process.exit(done() ? 1 : 0);
