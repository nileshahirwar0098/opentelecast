# OpenTelecast

[![ci](https://github.com/nileshahirwar0098/opentelecast/actions/workflows/ci.yml/badge.svg)](https://github.com/nileshahirwar0098/opentelecast/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Live coverage of a local match, filmed by the phones at the ground. Every viewer gets their own automatic edit.

![One viewer's automatic edit of a village cricket match](docs/media/demo.webp)

<sub>One viewer's edit of three camera feeds made from real village-cricket footage: cuts between cameras, a six tapped on the scorer's pad and its slow-motion replay, back to live, then every camera at once. Recorded from the app in Chrome; footage by Acabashi, CC BY-SA 4.0.</sub>

## What it does

- **Phones are the crew.** Anyone at the ground signs in, picks the event and taps Camera, Commentary or Scorer. Nothing to install.
- **No director needed.** Each viewer's app cuts between cameras by itself, following the movement, in the style the viewer picks: action, fast cuts, calm, manual, or a grid of every camera.
- **The scorer drives the show.** Fours, sixes and wickets on the score pad become captions and instant slow-motion replays.
- **The crowd picks cameras.** Viewers like cameras and can limit the edit to the most liked ones.
- **Sponsors pay for good camera work.** A camera's sponsor line shows only while it is on air and passes its setup check: sideways, steady, HD, good signal.
- **Safe with strangers.** No chat, no profiles, and viewers are invisible. Reports from 3 people take someone off the event, organisers remove anyone, and moderators ban.
- **Under a second behind the ground**, over WebRTC through [LiveKit](https://github.com/livekit/livekit).
- **Free to run**: a website on the free plans of Cloudflare and LiveKit Cloud, or one command on a laptop or an Android phone at the ground.
- **One codebase** for the browser, Android and iOS.

![Joining, a camera's setup check, the scorer's pad and a viewer](docs/media/screens.jpg)

## Use it

On an OpenTelecast website: sign in with Google, pick an event from the list or organise one, then pick **Watch**, **Camera**, **Commentary** or **Scorer**.

**[Run your own site](docs/website.md)**: about 20 minutes, three free accounts (Cloudflare, LiveKit Cloud and Google) and no server to look after.

No website? Host one match from a laptop at the ground. Needs Node 24 or later, `cloudflared`, and the LiveKit server or a free LiveKit Cloud project:

```sh
git clone https://github.com/nileshahirwar0098/opentelecast && cd opentelecast
npm run host -- sunday-final
```

It prints a viewer link and a crew link. **[Hosting at the ground](docs/at-the-ground.md)** covers viewers anywhere, a phone as the host, and where to put cameras at a cricket match. Your own server, building the apps and tuning are in **[advanced setup](docs/advanced-setup.md)**.

## How it works

```mermaid
flowchart LR
  crew["Cameras, commentary, scorer"] -- "video in 3 sizes, motion scores, the score" --> sfu[("LiveKit SFU")]
  sfu -- "big picture for the camera on air, small copies of the rest" --> viewers["Each viewer edits on their phone"]
```

The server only forwards video. Each camera sends three sizes, and a viewer takes the big one only for the camera on air. Twice a second every camera reports how much its picture changed, and the viewer's editor cuts on those numbers. The score rides on the scorer's LiveKit attributes, so a late joiner gets it at once. Replays are recorded on each viewer's phone from what they watched.

**[design.md](docs/design.md)** has the decisions and what each costs, measurements, capacity and cost, failure modes, security, and prior art.

| Measured with `npm run bench` (Apple M2, every phone on one machine) | |
|---|---|
| Picture age, camera to screen | median 32 to 54 ms |
| Watch pressed to first picture | 0.7 s |
| A cut: new camera's first frame, then full size | 30 to 52 ms, then 0.36 to 0.40 s |
| Camera upload on air / off air | about 1,240 / 90 kb/s |

## Tests

`npm test` runs the unit tests for the editor and the scoring. `npm run e2e` plays a whole match through a real LiveKit with six headless Chrome phones: 47 checks, from the server's trust boundary to the host ending the event. Then 47 more run the website in Cloudflare's local runtime with a stand-in for Google: sign-in, events, likes, reports, removing, banning and ending. CI runs both on every pull request and every push to main, and builds the Android APK and an unsigned iOS app.

## Code

| | |
|---|---|
| `worker.js` | The website, on Cloudflare Workers: Google sign-in, events, tokens, likes, reports and moderation, stored in D1. |
| `server.js` | For hosting at the ground: the page, a token for each role, likes. Node standard library only. |
| `host.js` | `npm run host`: LiveKit, the server and free HTTPS links in one command. |
| `public/app.js` | The app: home screen, the four roles, the editor, replays. |
| `public/site.js` | The website's screens: sign-in, the event list, the safety panel, reports. |
| `rules.js` | What each role may do, shared by both servers. |
| `public/director.js`, `public/score.js` | The editor's choice and cricket scoring, as pure functions. |
| `test/` | Unit tests, the end-to-end suite and the benchmark. |

No build step and no framework: the page is the app, and [Capacitor](https://capacitorjs.com) wraps it for Android and iOS.

## Not built yet

- Audiences in the thousands. That needs HLS output through LiveKit Egress.
- Recording the match for later.
- Moderation when hosting at the ground: there, the crew key is the only gate, and one browser can like a camera many times. The website has accounts, reports and moderators.
- Anything that looks at the video itself. A bad stream stays on until the organiser removes it or 3 people report it.
- Not yet tried for real: this version's features on real phones, a phone as the host, the iOS app, and the website on Cloudflare with real Google sign-in and LiveKit Cloud. The tests use a stand-in for Google and a local LiveKit.

## License

MIT. `public/livekit-client.umd.js` is LiveKit's client SDK, copied from `node_modules/livekit-client/dist` under the Apache 2.0 license in `LICENSE-livekit-client`.

The pictures in `docs/media` were recorded from the app showing "Aythorpe Roding CC v Terling CC, Essex, England" videos [4](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_4_bowler_hit_for_six.webm), [2](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm) and [1](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_1_batsman_clean_bowled_out.webm) by Acabashi on Wikimedia Commons, licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The footage was trimmed and scaled; those pictures are under CC BY-SA 4.0 too.
