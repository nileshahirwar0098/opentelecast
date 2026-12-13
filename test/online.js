// End to end for the website: worker.js in wrangler dev with a fresh database, a real LiveKit, a stand-in for Google's
// sign-in and phones in headless Chrome. An organiser lists an event, crew and viewers join it from the list, and
// then the safety tools: reports, the organiser removing someone, a moderator clearing and banning, ending the event.
// Run: npm run e2e (needs livekit-server and Google Chrome).
import http from 'node:http';
import { SITE, browser, done, expect, goodbyes, phone, signIn, startSite, take, uidOf } from './harness.js';

const stop = await startSite(['ada']); // Ada moderates
const b = await browser();

// Calls the site from inside a page, with that phone's sign-in, the way the app's own requests go.
const call = (page, path, body) => page.evaluate(async ([p, data]) => {
  const res = await fetch(p, data ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {});
  return { status: res.status, text: await res.text() };
}, [path, body]);
const claims = async (page, q) => JSON.parse(Buffer.from(JSON.parse((await call(page, `/token?${q}`)).text).token.split('.')[1], 'base64url'));
const text = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  return el && !el.closest('[hidden]') ? el.innerText.replace(/\s+/g, ' ').trim() : null;
}, sel);
const tiles = (page) => page.evaluate(() => [...document.querySelectorAll('.tile span')].map((t) => t.textContent).sort().join());
const crew = (page) => page.evaluate(() => [...document.querySelectorAll('#crew-list li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()).sort().join(' | '));
const button = (page, list, row, label) => page.locator(`${list} > *`, { hasText: row }).locator('button', { hasText: label });
const goodbye = (page) => text(page, '#ended-msg');
const named = async (page) => JSON.parse((await call(page, '/api/events')).text).map((e) => e.name).join();

// Before signing in. fetch() can't send a browser's Sec-Fetch-Site header, so that request goes out raw.
await expect('everything but the page needs a sign-in', async () => (await Promise.all(['/api/me', '/api/events', '/token?role=viewer&event=aaaaaaaaaa', '/likes?event=aaaaaaaaaa']
  .map(async (p) => (await fetch(SITE + p)).status))).join(), '401,401,401,401');
await expect('a sign-in that comes back with the wrong state is refused', async () => (await fetch(`${SITE}/auth/google?code=mallory&state=forged`,
  { redirect: 'manual', headers: { cookie: 'st=real|#e=abc' } })).headers.get('location'), '/?signin=failed#e=abc');
await expect('a return address changed in the cookie is dropped', async () => (await fetch(`${SITE}/auth/google?code=mallory&state=real`,
  { redirect: 'manual', headers: { cookie: 'st=real|//evil.example' } })).headers.get('location'), '/');
await expect('after sign-in it only sends people to a place on the page, never another site', async () => {
  const res = await fetch(`${SITE}/auth/login?to=${encodeURIComponent('//evil.example')}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').match(/^st=[^|;]+\|([^;]*);/)[1];
}, '');
const raw = (path, headers) => new Promise((r) => http.get(SITE + path, { headers }, (res) => r(res.resume().statusCode)).on('error', () => r(0)));
await expect('pages on other sites can\'t use a visitor\'s sign-in', () => raw('/api/events', { 'sec-fetch-site': 'cross-site' }), 403);
await expect('the page only runs its own scripts', async () => (await fetch(SITE)).headers.get('content-security-policy'), /^default-src 'self';/);

// The organiser lists an event, and one that only people with the link can find.
const olga = await signIn(await phone(b, 'Olga'), 'olga');
await expect('signing in keeps an HttpOnly, Secure, SameSite cookie', async () => {
  const c = (await olga.context().cookies(SITE)).find((x) => x.name === 's');
  return `${c.httpOnly} ${c.secure} ${c.sameSite}`;
}, 'true true Lax');
await expect('a new site has no events', () => text(olga, '#event-list'), 'Nothing on right now. Organise an event below.');
await olga.evaluate(() => { document.querySelector('#new-event-box').open = true; });
await olga.fill('#ev-name', 'Sunday final');
await olga.fill('#ev-place', 'Kamla Park');
await olga.click('#new-event button');
await expect('creating an event opens its page', () => text(olga, '#event-title'), 'Sunday final');
const event = new URLSearchParams(new URL(olga.url()).hash.slice(1)).get('e');
const practice = JSON.parse((await call(olga, '/api/events', { name: 'Practice', listed: false })).text).id;

// Crew and viewers find it in the list.
const gate = await signIn(await phone(b, 'Gate'), 'gate');
await expect('other people see the listed event, not the link-only one', () => named(gate), 'Sunday final');
await expect('the organiser sees both', () => named(olga), 'Sunday final,Practice');
await gate.click('#event-list .event');
await expect('tapping an event opens it', () => text(gate, '#event-title'), 'Sunday final');
await take(gate, 'camera', { name: 'Gate' });
const pav = await take(await signIn(await phone(b, 'Pavilion', { camera: 'still' }), 'pav', `#e=${event}`), 'camera', { name: 'Pavilion' });
const ana = await take(await signIn(await phone(b, 'Ana'), 'ana', `#e=${event}`), 'commentary', { name: 'Ana' });
const troll = await take(await signIn(await phone(b, 'Troll'), 'troll', `#e=${event}`), 'commentary', { name: 'Free crypto' });

const v1 = await signIn(await phone(b, 'viewer 1'), 'v1');
await expect('the list counts who is on air', async () => JSON.parse((await call(v1, '/api/events')).text)[0].live, 4);
await v1.reload();
await expect('and marks the event live', () => text(v1, '#event-list .event'), 'LIVE Sunday final Kamla Park · 4 on air');
await v1.click('#event-list .event');
await take(v1, 'viewer');
await expect('a viewer sees both cameras', () => tiles(v1), 'Gate,Pavilion');
await expect('under the event\'s name', () => text(v1, '#event-name'), 'Sunday final');

// What tokens allow.
await expect('viewers are hidden and can only watch', async () => {
  const { video } = await claims(v1, `role=viewer&event=${event}`);
  return video.hidden && !video.canPublish && !video.canPublishData && !video.canUpdateOwnMetadata;
}, true);
await expect('a token is only good for ten minutes', async () => (await claims(v1, `role=viewer&event=${event}`)).exp - Date.now() / 1000, (s) => s > 590 && s <= 600);
await expect('an identity stays the same for the same person and name, but differs between events and hides the account', async () => {
  const sub = async (ev) => (await claims(gate, `role=camera&event=${ev}&name=Gate`)).sub;
  const [a, again, other] = [await sub(event), await sub(event), await sub(practice)];
  return a === again && a !== other && a.startsWith('camera-') && !a.includes(uidOf('gate'));
}, true);

// Likes: one per account, whatever id the browser sends.
await v1.click('.tile:has-text("Gate") .like');
await expect('a like counts once per account', async () => {
  for (const by of ['a'.repeat(32), 'b'.repeat(32)]) await call(v1, `/likes?event=${event}&cam=Gate&by=${by}`, {});
  return (await call(v1, `/likes?event=${event}`)).text;
}, '{"Gate":1}');
await expect('taking a like back takes it off the count', async () => {
  await call(v1, `/likes?event=${event}&cam=Gate&on=0`, {});
  const off = (await call(v1, `/likes?event=${event}`)).text;
  await call(v1, `/likes?event=${event}&cam=Gate`, {});
  return `${off} ${(await call(v1, `/likes?event=${event}`)).text}`;
}, '{} {"Gate":1}');

// Reports. Three people report Pavilion from the safety panel; the first two leave it on air.
await v1.click('#safety');
await expect('the safety panel lists everyone on air, with Report and no Remove for a viewer', () => crew(v1),
  'Ana commentary Report | Free crypto commentary Report | Gate camera Report | Pavilion camera Report');
await button(v1, '#crew-list', 'Pavilion', 'Report').click();
await expect('a report is taken', () => button(v1, '#crew-list', 'Pavilion', 'Report').textContent(), 'Reported');
const v2 = await take(await signIn(await phone(b, 'viewer 2'), 'v2', `#e=${event}`), 'viewer');
const v3 = await take(await signIn(await phone(b, 'viewer 3'), 'v3', `#e=${event}`), 'viewer');
await v2.click('#safety');
await button(v2, '#crew-list', 'Pavilion', 'Report').click();
await expect('two reports leave a camera on', () => button(v2, '#crew-list', 'Pavilion', 'Report').textContent(), 'Reported');
await expect('still on the strip', () => tiles(v1), 'Gate,Pavilion', 0);
await v3.click('#safety');
await button(v3, '#crew-list', 'Pavilion', 'Report').click();
await expect('the third takes it off the event', () => goodbye(pav), 'You were removed from this event.');
await expect('and off every viewer\'s strip', () => tiles(v1), 'Gate');
await pav.click('#again');
await pav.waitForSelector('#join-card:not([hidden])');
await pav.evaluate(() => { document.querySelector('#crew-box').open = true; });
await pav.click('#join-camera');
await expect('it can\'t come back, not even to watch', async () => `${await text(pav, '#error')} ${(await call(pav, `/token?role=viewer&event=${event}`)).status}`,
  'You were removed from this event. 403');

// The organiser removes someone; nobody else can.
await expect('only the organiser can remove people or end the event', async () => [(await call(v1, '/api/remove', { event, who: 'x' })).text,
  (await call(v1, '/api/end', { event })).text, (await call(v1, '/api/reports')).text].join(' | '),
'Only the organiser can remove people. | Only the organiser can end the event. | For moderators only.');
await olga.click('#join-viewer');
await olga.waitForSelector('#viewer-screen:not([hidden])');
await olga.click('#safety');
await expect('the organiser gets Remove buttons', () => olga.locator('#crew-list button', { hasText: 'Remove' }).count(), 3);
await button(olga, '#crew-list', 'Ana', 'Remove').click();
await expect('and the person removed is told', () => goodbye(ana), 'You were removed from this event.');

// The event itself, reported by three people, leaves the list but still works by link.
for (const v of [v1, v2, v3]) await call(v, '/api/report', { event, who: '' });
await expect('a reported event leaves the list for everyone but its organiser', async () => `${await named(gate)} / ${await named(olga)}`, ' / Sunday final,Practice');
await expect('but its link still works', async () => (await call(gate, `/api/event?id=${event}`)).status, 200);

// A moderator sees the reports, clears one and bans someone.
await button(v1, '#crew-list', 'Free crypto', 'Report').click();
const ada = await signIn(await phone(b, 'Ada'), 'ada', '#admin');
await expect('a moderator sees what was reported', () => ada.evaluate(() => [...document.querySelectorAll('#report-list .event')]
  .map((r) => r.innerText.replace(/\s+/g, ' ').replace(/ · [^·]*?\d{1,2}:\d{2}(\s?[ap]m)?/i, '').trim()).sort().join(' | ')), // without the time
'Free crypto, commentary Sunday final · 1 report Open Clear Ban this person End event | '
  + 'Pavilion, camera Sunday final · 3 reports · off the event Open Clear Ban this person End event | '
  + 'The event itself Sunday final · 3 reports · off the list Open Clear Ban the organiser End event');
await button(ada, '#report-list', 'Pavilion', 'Clear').click();
await expect('clearing lets that person back', async () => (await call(pav, `/token?role=camera&event=${event}&name=Pavilion`)).status, 200);
await button(ada, '#report-list', 'Free crypto', 'Ban').click();
await expect('a ban takes the person off air at once', () => goodbye(troll), 'You were removed from this event.');
await expect('and out of the site', async () => (await call(troll, '/api/me')).text, 'This account is banned from OpenTelecast.');
await troll.context().clearCookies({ name: 's' });
await troll.goto(SITE);
await troll.click('#google');
await expect('signing in again doesn\'t help', () => text(troll, '#error'), 'This Google account is banned from OpenTelecast.');

// Limits, and text from people shown as text.
await expect('five new events a day per person', async () => {
  for (let i = 0; i < 3; i++) await call(olga, '/api/events', { name: `Net session ${i}` });
  return (await call(olga, '/api/events', { name: 'One too many' })).text;
}, 'You can create 5 events a day. Try again tomorrow.');
await call(ada, '/api/events', { name: '<img src=x onerror=alert(1)>' });
await ada.evaluate(() => { location.hash = ''; });
await expect('names are shown as text, never run', () => ada.evaluate(() => {
  const b = [...document.querySelectorAll('#event-list .event b')].find((x) => x.textContent.startsWith('<img'));
  return b && !document.querySelector('#event-list img') ? b.textContent : null;
}), '<img src=x onerror=alert(1)>');

// The organiser ends the event.
goodbyes();
await olga.click('#end-event');
for (const [who, page] of [['camera', gate], ['viewer', v1], ['organiser', olga]]) {
  await expect(`the ${who} is told the event has ended`, () => goodbye(page), 'The event has ended.');
}
await expect('nobody can join it any more', async () => (await call(v2, `/token?role=viewer&event=${event}`)).text, 'This event has ended.');
await gate.click('#again');
await expect('its page says it ended and offers no buttons', async () => `${await text(gate, '#event-when')} ${await text(gate, '#join-card')}`, 'Kamla Park · Ended null');
await expect('and it is off the list', () => named(v2), (s) => !s.includes('Sunday final'));

await b.close();
stop();
process.exit(done() ? 1 : 0);
