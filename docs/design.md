# How OpenTelecast works, and why

This is the design record: the problem, the decisions and what they cost, what was measured, how it fails, and what is left. Setup steps live in [website.md](website.md), [at-the-ground.md](at-the-ground.md) and [advanced-setup.md](advanced-setup.md).

## The problem

A local cricket match has an audience that isn't at the ground: family, players who are out of town, the other club. The usual answer is one phone on a tripod streaming one angle all afternoon. Meanwhile the ground is full of phones in good hands.

Multi-camera tools exist, but they assume a director. Switcher Studio cuts between iPhone cameras from an iPhone or iPad, on a subscription of about $55 to $65 a month. VDO.Ninja sends phone cameras into OBS, where someone at a laptop does the cutting. Nobody at a village match wants that job.

So the question was: can the phones at the ground make a watchable broadcast with nobody directing, at no cost, with less than a second of delay?

## Goals and non-goals

Goals:

- Anyone at the ground becomes a camera, a commentator or the scorer in under a minute, with no app install: sign in, pick the event, pick the role.
- Strangers can share an event safely: nobody can contact or identify anyone, and abuse comes off without waiting for a moderator.
- Each viewer gets a watchable edit with no human director, and can take over when they want.
- It costs nothing to run: free plans on Cloudflare and LiveKit Cloud, or a laptop or an Android phone at the ground.
- Delay under a second, so people at the ground and at home see the same ball.

Not goals, for now:

- Thousands of viewers. That needs HLS output (see What's next).
- Recording the match for later.
- Checking the video itself. People report; organisers and moderators act.

## Architecture

```mermaid
flowchart LR
  subgraph ground[At the ground]
    C1[Camera phone]
    C2[Camera phone]
    M[Commentary phone]
    S[Scorer phone]
  end
  subgraph host[The website and LiveKit Cloud, or a laptop or phone at the ground]
    SFU[(LiveKit SFU)]
    APP[worker.js or server.js: page, sign-in, tokens, likes]
  end
  C1 -- "video in 3 sizes, audio,<br/>motion score twice a second" --> SFU
  C2 --> SFU
  M -- voice --> SFU
  S -- "score, in its participant attributes" --> SFU
  SFU -- "full size for the camera on air,<br/>small copies of the rest" --> V1[Viewer: its own edit]
  SFU --> V2[Viewer: its own edit]
  APP -. "token for the role" .-> C1
  APP -. token .-> V1
  V1 -. "likes" .-> APP
```

| Part | What it does | Size |
|---|---|---|
| `worker.js` | The website on Cloudflare Workers: Google sign-in, events, a LiveKit token for each role, likes, reports and moderation, in a D1 database. | about 320 lines |
| `server.js` | For hosting at the ground: serves the page, signs a LiveKit token for each role, counts likes. Node standard library only. | about 110 lines |
| `rules.js` | What each role may do, and how typed text is cleaned. Shared by both servers. | 12 lines |
| `host.js` | `npm run host`: LiveKit with fresh keys, the server, and two free HTTPS addresses from Cloudflare. | about 150 lines |
| `public/app.js` | The whole app: home screen, the four roles, the viewer's editor and replays. | about 680 lines |
| `public/site.js` | On the website: sign-in, the event list, the safety panel and the moderators' reports. | about 180 lines |
| `public/director.js` | Picks the camera on air. Pure function, unit tested. | 25 lines |
| `public/score.js` | Cricket scoring: runs, extras, wickets, overs, the chase. Pure, unit tested. | about 50 lines |
| LiveKit | Open-source WebRTC SFU: forwards media, never decodes it. | dependency |

There is no build step and no framework. The page is the app; [Capacitor](https://capacitorjs.com) wraps the same files as the Android and iOS apps. Neither server needs npm packages to run; Wrangler, a development dependency, runs the website locally and deploys it.

## Decisions

### 1. Each viewer's phone does the editing

The usual design mixes the cameras on a server and streams one program to everyone. Here the server only forwards packets, and every viewer's phone runs its own editor. Each viewer can pick a style, drop a camera, or take over by tapping a camera.

- Server cost is forwarding only: no decoding, mixing or encoding, so a laptop or a phone can host.
- No single director to fail or get bored in the 30th over.
- Cost: every viewer downloads a small copy of each camera, measured at 150 kb/s each, so the strip and the editor can see them all. And there is no single shared broadcast to record.

### 2. The camera measures its own motion

Twice a second each camera shrinks its picture to 32×18, compares it with the last one, and sends the difference as a few bytes over a lossy data channel. The editor cuts on those numbers.

- Nothing is analysed on the server and no extra video leaves the phone.
- Cost: viewers trust what cameras report. A shaking hand also looks like action, which is why the setup check below feeds in.

### 3. WebRTC through an SFU, not RTMP and HLS

Published figures put plain HLS at 6 to 30 seconds of delay ([Wowza](https://www.wowza.com/blog/hls-vs-webrtc)) and low-latency HLS at 2 to 4 ([Mux](https://www.mux.com/articles/low-latency-live-streaming-developers-guide-ll-hls-webrtc-cmaf)). Measured here, camera to screen through LiveKit took 32 to 54 ms with every phone on one machine.

- At a local match people text each other. Thirty seconds of delay means the people at home hear about a wicket before they see it.
- Cost: an SFU spends upload on every viewer, so large audiences need HLS output added.

### 4. Simulcast, with sizes nobody watches switched off

Each camera encodes three sizes (320, 640 and 1280 wide). A viewer takes 1280 only for the camera on air and 320 for the rest. When no viewer has a camera on air, its phone stops encoding the big sizes.

- Measured: a camera on air uploads about 1,240 kb/s; off air about 90 kb/s, 93% less. A ground's network is often one phone's 4G hotspot, so this can decide whether four cameras fit.

### 5. The score rides on the scorer's participant attributes

LiveKit attributes are state that the server hands to anyone who joins, so a late viewer gets the score at once with no extra service. Each update carries a timestamp and, for fours, sixes and wickets, a `big` field. Viewers caption and replay only updates newer than the last one they saw, so a late joiner doesn't get a replay of a six from an hour ago.

- Updates go out one at a time. LiveKit confirms an update when its value comes back, and a newer update sent too soon would overtake the last one and make it look as if it had failed. Testing caught this as a false "score isn't reaching viewers" warning after quick taps.
- The match is also saved on the scorer's phone. A scorer who drops out comes back to the same match.

### 6. The scorer is the highlight detector

Spotting a boundary in video would need a model. But a scorer already presses a key for every ball, and the key says what happened. A four, a six or a wicket gets a caption, then an automatic slow-motion replay.

- Replays are made on each viewer's phone: the main picture is drawn onto a canvas and recorded in 4-second clips, keeping the last three. A replay plays 8 to 12 seconds at half speed. That covers the shot even when the scorer taps several seconds late, and there is time between deliveries for it.
- Each clip starts on a fresh key frame, so clips play on their own with no seeking inside a recording, which browsers do badly.
- Cost: replays show only what that viewer had on air, and recording costs some battery.

### 7. Sponsors pay for good camera work

A camera can carry a sponsor line, say a local sports shop. Viewers see it for 8 seconds, at most once a minute, but only while that camera is on air and passes its setup check: sideways, steady (from the gyroscope), HD, good signal. The editor also favours steady sideways cameras, so a camera that fails gets less air time.

- What the operator wants (exposure for their sponsor) is what the broadcast needs (a tripod, held sideways). No rules to enforce.
- Viewers check orientation themselves from the picture they receive, rather than trusting the camera for it.

### 8. Likes pick cameras

Viewers like cameras. "Edit uses: top 3 liked" narrows the editor to the cameras the crowd rates. Likes are keyed by camera name, so they survive a camera's app restarting, and by a random id kept on each viewer's device, so there are no accounts. Only names the server gave a camera token can be liked, so made-up names can't swell the counts every viewer downloads every five seconds.

- Cost: likes are not proof against someone scripting fake viewers. Fine for a village match; not for anything with money on it.

### 9. One command to host, with free HTTPS

Phones only open the camera on a secure page, and certificates need a domain. `host.js` starts LiveKit with fresh keys and asks Cloudflare for two free `trycloudflare.com` addresses: one for the page and one for LiveKit's signalling. Video still goes straight to the host over the local network.

- The tunnels use post-quantum key exchange (`cloudflared --post-quantum`). `PQ=0` turns it off for networks that block it.
- Found in testing: a new tunnel address takes a few seconds to reach DNS, and a phone that asks too early is told "no such site" and remembers it for minutes. So the links are printed only once Cloudflare's resolver at 1.1.1.1 knows the name. It is asked directly, so the miss never lands in a local cache.
- Ctrl-C deletes the LiveKit room before stopping, so every phone says "The event has ended" instead of freezing on the last picture. In a terminal, Ctrl-C reaches LiveKit and cloudflared too, and a second signal stops cloudflared at once. So the host deletes the room first and gives the goodbyes a second to get out before it stops them.

### 10. A phone can host, but not from inside the app

LiveKit is written in Go, and Go can't list network interfaces in an Android app that targets SDK 30 or later ([golang/go#40569](https://github.com/golang/go/issues/40569)). Apps on Google Play must target recent SDKs, so an in-app "host" button would mean patching LiveKit. Termux targets an older SDK, so the same `npm run host` runs there with LiveKit's Linux build. Not yet tried on a real phone.

### 11. A website with Google sign-in

Hosting at the ground still takes a laptop, a terminal and links with keys in them. The website takes all of that away: people sign in with Google, pick an event and pick a role. It runs on Cloudflare Workers with a D1 database, so there is no server to keep running, and video goes through LiveKit Cloud, so viewers can be anywhere. `worker.js` answers the same `/token` and `/likes` calls as `server.js`, so the app is the same page either way; `public/site.js` adds sign-in, the event list and the safety tools when it finds a website behind the page.

- **Google**, because nearly every phone already has an account signed in, so it is one tap, and an account costs a troll more than a fresh browser does. Only `openid profile` is requested, which Google counts as non-sensitive: no app review, no warning screen, no 100-user cap. The name and photo in the answer are thrown away; the site keeps a keyed hash of the account ID. The ID token comes straight from Google's token endpoint over TLS, in exchange for the client secret, so as Google's guide allows, its signature isn't checked.
- **Open by choice.** Anyone signed in can organise an event, it is listed at once, and anyone can join its crew. So safety comes from what people can do to each other, not from who gets in:
  - Nothing to contact anyone with: no chat, no messages, no profiles.
  - Nobody can tell who anyone is. Viewers are hidden in LiveKit. A crew member's identity is a keyed hash of the event, account, role and name, so it can't be matched across events. Media always goes through LiveKit, so no phone learns another's IP address.
  - Reports act without a moderator. Reports from 3 different accounts take a crew member off the event (LiveKit drops them at once, and the site refuses them new tokens, even to watch) or take the event off the list.
  - The organiser can remove anyone from their event and end it. Moderators, named in a setting, clear reports, ban accounts and end events. A ban takes the person off every event, ends the events they run and stops them signing in.
  - Per-account limits: 5 new events a day, one like per camera, one report per person, 10 crew names per event.
- **Tokens last 10 minutes**, not 6 hours. LiveKit renews them for phones that stay connected, so the only effect is a shorter life for a removed person's last token.
- **Like counts are kept by the database**, in a table that triggers update, because every viewer asks for them every 5 seconds. Counting the likes on each request would read every like each time, and a busy event would use up D1's free daily reads.
- Cost: Google blocks its sign-in inside app WebViews, so the Android and iOS apps still use event links and the crew key. Three accounts acting together can report a camera off; a moderator's Clear puts it back. The count of 3 is a first guess, like the other limits.

## How the editor picks a camera

Every half second the viewer's editor scores each camera in its pool and asks `pick()` whether to cut.

| Style | Shot length | Cuts to a camera that is |
|---|---|---|
| Action | 3 to 20 s | 1.5× busier |
| Fast cuts | 1.5 to 5 s | 1.1× busier |
| Calm | 8 to 45 s | 2.5× busier |
| Manual | until you tap another camera | |
| Grid | every camera at once | |

A camera's score is its smoothed motion, times 0.25 if it reports shaking and 0.5 if it films upright. Those weights are first guesses, marked in the code for tuning on a real match. When a shot reaches its longest length, the editor cuts to the next busiest camera anyway, so a quiet match still changes angle.

A cut keeps the old picture on screen until the new camera's first frame arrives. Without that, every cut showed one black frame. It was found by checking the brightness of every frame in a recording of the demo.

## Measurements

From `npm run bench`, with every phone in one headless Chrome on an Apple M2 laptop (16 GB, Chrome 159, LiveKit 1.13.11). With no network involved, these are a floor: a real ground adds Wi-Fi or 4G delay. The test camera draws the time into its own picture, and the viewer reads it back from each frame it shows.

| Measure | Result |
|---|---|
| Picture age when shown, camera to screen | median 32 to 54 ms over three runs, 95% under 35 to 58 ms |
| Watch pressed to first picture | median 0.7 s over five viewers |
| Cut: new camera's first frame | median 30 to 52 ms |
| Cut: first full-size (720p) frame | median 0.36 to 0.40 s |
| Camera upload on air / off air | about 1,240 kb/s / 90 kb/s |
| Viewer download per small picture | 150 kb/s |

The bitrates come from drawn test pictures, which compress better than grass and players. For planning, use LiveKit's caps: 1.7 Mb/s for 720p, 450 kb/s for 360p, 160 kb/s for 180p.

## Capacity and cost

- **A viewer** with four cameras downloads up to 1.7 Mb/s for the camera on air, plus 160 kb/s for each of the other three and the sound: about 2.2 Mb/s, or 1 GB an hour.
- **A camera on air** uploads up to 1.7 + 0.45 + 0.16 = 2.3 Mb/s, about 1 GB an hour. Off air it sends only the small size. But every viewer runs their own edit, so in a busy match some viewer usually has each camera on air: budget the full rate for every camera, on its own mobile data rather than one shared hotspot.
- **LiveKit Cloud's free plan** includes 5,000 participant minutes and 50 GB of downstream a month, with up to 100 people connected at once ([LiveKit quotas](https://docs.livekit.io/deploy/admin/quotas-and-limits/)). A two-hour match with six crew uses 720 minutes. Data runs out first: 50 GB at 1 GB per viewer-hour is about 25 viewers for the whole match. The minutes would cover about 35.
- **The website** on Cloudflare's free plan: the page's files are free and unlimited, and the site's own requests are capped at 100,000 a day. A watching phone makes about 720 an hour (a like poll every 5 seconds), so that is about 140 viewer-hours a day. Past the cap the site's requests fail until the next day. The video doesn't pass through the site, so phones already connected should carry on; not tested. D1's free 5 million row reads a day are not the limit: a like poll reads a few rows.
- **Hosting at the ground** costs nothing, but media stays on the local network, so viewers must be on the same Wi-Fi or hotspot. For viewers anywhere, use LiveKit Cloud.

## Security and privacy

- **Roles are token grants**, checked by LiveKit, not by the page. A viewer can't publish anything and is hidden from the participant list. A camera may publish camera, microphone and motion data. Commentary may publish a microphone only. The scorer may only set its own attributes.
- **Hosting at the ground**, the crew key gates every role except watching. It is compared in constant time. Anyone may watch.
- **On the website**, everything but the page needs a Google sign-in. The session is a signed cookie (HttpOnly, Secure, SameSite=Lax, 30 days), and requests that come from other sites are refused, so another page can't act with a visitor's sign-in. The organiser's and moderators' powers are checked on the site, against the account.
- **Text from users** (names, sponsor lines) loses control and invisible characters on the server, including right-to-left overrides, and is cut to 40 characters. The page only ever inserts it as text, and a Content-Security-Policy lets only the server's own scripts run.
- **Keys**: `host.js` makes fresh LiveKit keys for each event, keeps them in a file only its user can read, and deletes it on exit. LiveKit's development keys are never used on a network.
- **Transport**: the page and signalling use HTTPS outside the local machine, and WebRTC always encrypts media (DTLS-SRTP). The HTTPS legs use hybrid post-quantum key exchange where the other side supports it, through the Cloudflare tunnels or the included Caddy config. The media's DTLS keys are outside that.
- **Privacy**: no analytics and no recordings on any server. Hosting at the ground, there are no accounts and the like id is random and tied to nobody. The website stores a keyed hash of each Google account ID, never the name, email or photo, plus the events people create and the names they type to join a crew. Watching is recorded nowhere; likes and reports record the account that made them, so each counts once.

Known gaps:

- Hosting at the ground, likes can be inflated by a script that makes up viewer ids. Only real camera names count, and a cap of 200,000 likes per server bounds memory.
- A modified camera app could fake its setup check. Viewers verify orientation themselves; steadiness they have to trust.
- Hosting at the ground, there is one crew key per server, not per event, and changing it means a restart. There are no rate limits on `/token` and `/likes`: put the server behind a proxy that has them if that matters.
- On the website, a removed or banned person's phone keeps its last LiveKit token, renewed by LiveKit while it was connected, for up to 10 minutes. A modified app could rejoin with it until then. The site refuses them new tokens at once.
- Removing someone drops their crew connections, not a viewer tab they already have open. They can't open a new one.
- Reports don't take an organiser off their own event. Reports on the event take it off the list, and a moderator can end it.
- Limits are per Google account, so a person with many accounts gets more of everything, reports included.
- Moderators get no alert: reports wait on the Reports page. Nothing looks at the video itself.

## Failure modes

| What happens | What people see | Measured |
|---|---|---|
| Host presses Ctrl-C | "The event has ended" on every phone | within 0.3 s; host gone in 1.3 s |
| Host machine dies or drops off the network | "Reconnecting…", then "Lost the connection" over the last picture | 0.3 to 0.6 s; 40 to 59 s |
| A phone's signal drops | "Reconnecting…" while LiveKit resumes; "Weak signal" on a poor link | |
| The camera on air leaves | Its tile goes and the editor cuts away | end-to-end test |
| The scorer leaves | The score bug goes; when they rejoin, the match comes back from their phone | end-to-end test |
| Quick taps on the score pad | Updates go out one at a time, newest last, no false warning | end-to-end test |
| A new tunnel address isn't in DNS yet | The host waits for it before printing links | found in testing |
| The organiser or a moderator ends an event on the website | "The event has ended" on every phone; the event leaves the list and its link says it has ended | end-to-end test |
| A crew member is removed, reported off or banned | "You were removed from this event" on their phone; they can't come back, even to watch | end-to-end test |
| LiveKit Cloud's free allowance runs out for the month | LiveKit refuses new connections; it never bills on the free plan | LiveKit's pricing page; not tested |

The Ctrl-C and crash timings come from runs through real Cloudflare tunnels, with a camera and a viewer joined by the public links. Ctrl-C went to the whole process group, as a terminal sends it. The phones were checked every quarter second.

## Testing

- **Unit** (`npm test`): the editor and the scoring, as pure functions with `node:assert`. Extras, a new over after the sixth legal ball, ties, wins by runs, chases with no over limit.
- **End to end** (`npm run e2e`): a real LiveKit, the real server and six headless Chrome phones with drawn cameras, through a match. 47 checks: the server's trust boundary (crew key, grants, text cleaning, likes only for real cameras, path traversal, headers), the editor's choices, taking over by tapping a camera, setup checks, sponsor rules, the score bug through quick taps, captions, slow motion at half speed, a scorer leaving and coming back, likes and "most liked only", a late joiner, a camera leaving, and the host ending the event. Runs in GitHub Actions on every pull request and every push to main.
- **The website** (the second half of `npm run e2e`): Wrangler runs `worker.js` in Cloudflare's local runtime with a local D1, next to a real LiveKit and a stand-in for Google's sign-in. 47 checks: the sign-in boundary (a forged state, open redirects including a changed return address, requests from other sites, the Content-Security-Policy, cookie flags), listed and link-only events, joining the crew from the list and the live count, grants and the 10-minute token, identities that differ between events, one like per account and taking it back, three reports taking a camera off and keeping it off, the organiser removing people, event reports, a moderator's clear and ban, the five-a-day limit, names shown only as text, and ending the event.
- **Benchmark** (`npm run bench`): the numbers above.
- **By hand**: v0.1 on a real Android phone through Cloudflare tunnels; `npm run host` through real tunnels for this version, including Ctrl-C from a terminal.

Not tested yet: the website on real Cloudflare, with real Google sign-in, a real D1 and LiveKit Cloud; the iOS app on an iPhone (CI only builds it; there is no Mac with Xcode here); this version's features on real phones; a phone as host in Termux; LiveKit Cloud mode; and the battery cost of replays on cheap phones.

## Prior art

| | What it does | Difference |
|---|---|---|
| [CricHeroes](https://apps.apple.com/us/app/cricheroes-cricket-scoring-app/id1222844050) | Ball-by-ball scoring, streaming from one phone or through OBS, score overlays. Paid per streamed match. | One camera per stream unless someone runs OBS. |
| [Switcher Studio](https://www.switcherstudio.com/pricing) | Switches between iPhone cameras from an iPhone or iPad. About $55 to $65 a month. | Needs an operator; Apple devices only. |
| [VDO.Ninja](https://github.com/steveseguin/vdo.ninja/wiki/FAQ) | Phone cameras into OBS over peer-to-peer WebRTC, 30 to 200 ms. | Someone at OBS does the cutting; its FAQ says group rooms get hard past about ten. |
| [Bootlegger](https://eprints.whiterose.ac.uk/id/eprint/94289/1/p767_schofield.pdf) (Schofield et al., CHI 2015) | Directs fans at gigs on what to film, then assembles a film. | Edited afterwards, not live. |
| [CMVCS](https://doaj.org/article/9bc020bd62dc44ac9921abe352e6baf8) (IEEE Access, 2017) | Cloud transcoding and delivery of crowd-sourced multi-view streams. | About cloud resources and video quality, not about choosing the camera. |

Among these, none pairs automatic editing on the viewer's side with scoring that drives replays, at no running cost.

## What's next

In order:

1. A real match with three or four phones, to tune the steadiness threshold, the editor's weights and the replay length.
2. HLS output through LiveKit Egress for audiences beyond the SFU's comfort.
3. On the website, alerts for moderators when reports come in, and a report count that grows with the audience.
4. Highlight clips viewers can share, made from the replay buffer.
5. Crowd noise as a second signal for the editor: the ground goes loud before the scorer taps.
