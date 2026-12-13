// The OpenTelecast website: sign-in, the event list, an event's page, the moderators' list, and the crew and safety
// panel while watching. Runs only where worker.js answers; on a server.js host, site() returns null and nothing changes.
const $ = (s) => document.querySelector(s);
const el = (tag, props, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null && k !== false)); // strings go in as text, never as HTML
  return n;
};
const when = (t) => `${t <= Date.now() ? 'Started ' : ''}${new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
const fail = (e) => { $('#error').textContent = e.message; };
let me = null, current = null; // the account signed in; the event on screen

// The site's API: JSON back, or the site's own explanation as the error.
async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).catch(() => null);
  if (!res) throw new Error('Can\'t reach the site. Check that you\'re online.');
  if (!res.ok) throw new Error(res.headers.get('content-type')?.startsWith('text/plain') ? await res.text() : 'Something went wrong. Try again.');
  return res.json();
}

// One screen of the home page at a time: signin, events, event or admin. "self" parts are for server.js hosts only.
function show(view) {
  for (const n of document.querySelectorAll('[data-show]')) n.hidden = !n.dataset.show.split(' ').includes(view);
  $('#end-btn').hidden = true; // until the event says this person may end it
}

export async function site() {
  const res = await fetch('/api/me').catch(() => null);
  if (!res || res.status === 404) return null; // a server.js host, or offline
  const why = new URLSearchParams(location.search).get('signin');
  if (why) history.replaceState(null, '', location.pathname + location.hash);
  $('#google').onclick = () => { $('#google').href = `/auth/login?to=${encodeURIComponent(location.hash)}`; };
  $('#signout').onclick = async () => {
    await fetch('/auth/logout', { method: 'POST' }).catch(() => {});
    location.replace('/');
  };
  if (!res.ok) {
    show('signin');
    $('#error').textContent = why === 'banned' ? 'This Google account is banned from OpenTelecast.'
      : why === 'failed' ? 'Signing in didn\'t work. Try again.' : res.status === 401 ? '' : await res.text();
    return { me: null };
  }
  me = await res.json();
  $('#my-id').textContent = me.id;
  $('#admin-link').hidden = !me.admin;
  $('#share-btn span').textContent = 'Share this event';
  $('#new-event').onsubmit = create;
  $('#end-btn').onclick = () => end(current.id).then(route, fail);
  addEventListener('hashchange', () => {
    $('#error').textContent = '';
    route();
  });
  await route();
  return { me };
}

function route() {
  if (location.hash === '#admin' && me.admin) return admin();
  const id = new URLSearchParams(location.hash.slice(1)).get('e');
  return id ? open(id) : events();
}

async function events() {
  show('events');
  current = null;
  const start = $('#ev-starts');
  if (!start.value) start.value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16); // now, local
  try {
    const list = await api('/api/events');
    $('#event-list').replaceChildren(...list.map((e) => el('a', { className: 'event', href: `#e=${e.id}` },
      e.live > 0 && el('span', { className: 'live' }, el('i'), 'LIVE'),
      el('b', {}, e.name),
      el('span', {}, [e.place, e.live > 0 ? `${e.live} on air` : when(e.starts), e.mine && (e.listed ? 'Yours' : 'Yours, link only')].filter(Boolean).join(' · ')))));
    if (!list.length) $('#event-list').replaceChildren(el('p', { className: 'note' }, 'Nothing on right now. Organise an event below.'));
  } catch (e) {
    fail(e);
  }
}

async function create(e) {
  e.preventDefault();
  try {
    const { id } = await api('/api/events', {
      name: $('#ev-name').value,
      place: $('#ev-place').value,
      starts: new Date($('#ev-starts').value).getTime(),
      listed: $('#ev-listed').checked,
    });
    $('#new-event').reset();
    location.hash = `#e=${id}`;
  } catch (err) {
    fail(err);
  }
}

async function open(id) {
  show('event');
  $('#event').value = id; // app.js joins the event in this field
  $('#event').dispatchEvent(new Event('input')); // and shows its link to share
  $('#event-title').textContent = $('#event-when').textContent = '';
  current = null;
  try {
    current = await api(`/api/event?id=${encodeURIComponent(id)}`);
  } catch (e) {
    $('#join-card').hidden = $('#crew-box').hidden = true;
    return fail(e);
  }
  $('#event-title').textContent = current.name;
  $('#event-when').textContent = [current.place, current.ended ? 'Ended' : when(current.starts), !current.listed && 'Only people with the link can find it'].filter(Boolean).join(' · ');
  $('#join-card').hidden = $('#crew-box').hidden = current.ended;
  $('#end-btn').hidden = current.ended || !(current.mine || me.admin);
}

function end(id) {
  return confirm('End the event for everyone? Nobody can join it after this.') ? api('/api/end', { event: id }) : Promise.resolve();
}

async function admin() {
  show('admin');
  const act = (r, label, path, ask) => el('button', {
    className: 'btn small',
    textContent: label,
    onclick: () => (!ask || confirm(ask)) && api(path, { event: r.event, who: r.who }).then(admin, fail),
  });
  try {
    const list = await api('/api/reports');
    $('#report-list').replaceChildren(...list.map((r) => el('div', { className: 'event' },
      el('b', {}, r.who ? `${r.name}, ${r.role}` : 'The event itself'),
      el('span', {}, [r.event_name, `${r.n} report${r.n === 1 ? '' : 's'}`, new Date(r.last).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
        r.ended ? 'event ended' : r.who ? r.removed && 'off the event' : r.hidden && 'off the list'].filter(Boolean).join(' · ')),
      el('div', { className: 'acts' },
        el('a', { className: 'btn small', href: `#e=${r.event}` }, 'Open'),
        act(r, 'Clear', '/api/restore'),
        act(r, r.who ? 'Ban this person' : 'Ban the organiser', '/api/ban', 'Ban this account from the whole site? Every event they run ends.'),
        !r.ended && act(r, 'End event', '/api/end', 'End this event for everyone?')))));
    if (!list.length) $('#report-list').replaceChildren(el('p', { className: 'note' }, 'No reports.'));
  } catch (e) {
    fail(e);
  }
}

// The event's own name on the live screens: the room is named by the event's id.
export const named = (room) => current?.name || room.name;

// While watching: everyone on air, with Report for everyone and Remove for the organiser and moderators.
export function safety(room) {
  const panel = $('#safety-panel'), boss = current?.mine || me?.admin, reported = new Set();
  const ROLE = { camera: 'camera', commentary: 'commentary', scorer: 'scorer' };
  const say = (msg) => { $('#safety-error').textContent = msg; };
  const ask = (q, path, who, then) => confirm(q) && api(path, { event: room.name, who }).then(then, (e) => say(e.message));
  function paint() {
    say('');
    const crew = [...room.remoteParticipants.values()].filter((p) => ROLE[p.identity.split('-')[0]]);
    $('#crew-list').replaceChildren(...crew.map((p) => el('li', {},
      el('span', {}, el('b', {}, p.name), ` ${ROLE[p.identity.split('-')[0]]}`),
      el('button', {
        className: 'btn small',
        textContent: reported.has(p.identity) ? 'Reported' : 'Report',
        disabled: reported.has(p.identity),
        onclick: () => ask(`Report ${p.name}? Reports from 3 people take them off this event.`, '/api/report', p.identity, () => { reported.add(p.identity); paint(); }),
      }),
      boss && el('button', {
        className: 'btn small danger',
        textContent: 'Remove',
        onclick: () => ask(`Remove ${p.name}? They can't come back to this event.`, '/api/remove', p.identity, paint),
      }))));
    if (!crew.length) $('#crew-list').replaceChildren(el('li', { className: 'note' }, 'Nobody is on air yet.'));
    $('#report-event').disabled = reported.has('');
    $('#report-event').textContent = reported.has('') ? 'Event reported' : 'Report this event';
  }
  $('#safety').hidden = false;
  $('#safety').onclick = () => {
    paint();
    panel.showModal();
  };
  $('#safety-close').onclick = () => panel.close();
  $('#report-event').hidden = !!current?.mine;
  $('#report-event').onclick = () => ask('Report this event? Reports from 3 people take it off the list.', '/api/report', '', () => { reported.add(''); paint(); });
  $('#end-event').hidden = !boss;
  $('#end-event').onclick = () => end(room.name).catch((e) => say(e.message));
  const { RoomEvent } = LivekitClient;
  room.on(RoomEvent.ParticipantConnected, () => panel.open && paint()).on(RoomEvent.ParticipantDisconnected, () => panel.open && paint());
}
