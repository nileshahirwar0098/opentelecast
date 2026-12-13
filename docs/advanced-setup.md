# Advanced setup

For running your own server, building the apps, developing and tuning. The everyday routes are an [OpenTelecast website](website.md) and [hosting at the ground](at-the-ground.md); the reasoning is in [design.md](design.md).

## Develop on your computer

Needs Node 24 or later and the LiveKit server (`brew install livekit` on a Mac, others in the [LiveKit docs](https://docs.livekit.io/transport/self-hosting/local/)).

```sh
npm install
livekit-server --dev   # development keys, this computer only
npm start              # prints the crew link
```

Open the crew link in one tab and join as a camera; open http://localhost:8080 in another and press Watch. Browsers allow the camera on `localhost` without HTTPS.

| Command | What it does | Needs |
|---|---|---|
| `npm test` | Unit tests for the editor and the scoring | Node |
| `npm run e2e` | 47 checks with a real LiveKit and six headless Chrome phones, then 47 for the website | `livekit-server`, Google Chrome |
| `npm run site` | The website on your computer, as in [website.md](website.md#develop-it-on-your-computer) | `.dev.vars`, `livekit-server` |
| `npm run bench` | Picture delay, cut times and bandwidth, as in [design.md](design.md#measurements) | the same |

The e2e suite and the benchmark start their own LiveKit (port 7880) and app server (8090), and the website half starts Wrangler (8091) and a stand-in for Google (8099), so stop other copies first. `CHROME=/path/to/chrome` picks a different browser.

## What `npm run host` does

1. Makes a fresh LiveKit API key and secret, writes them to a temporary file only you can read, and starts `livekit-server` with it. Signalling listens on 127.0.0.1:7880; media on UDP 7882 and TCP 7881 on every network interface.
2. Starts `cloudflared` quick tunnels: one for the app server, one for LiveKit's signalling. They use post-quantum key exchange; `PQ=0` turns that off.
3. Starts the app server with a fresh crew key.
4. Waits until both local services answer and Cloudflare's resolver knows the new names, then prints the links.
5. On Ctrl-C, deletes the event's room (every phone shows "The event has ended"), gives that a second to reach the phones, stops everything and deletes the key file.

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | The app server's port |
| `PQ` | on | `PQ=0` turns off post-quantum key exchange for the tunnels, for networks that block UDP |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | unset | Use LiveKit Cloud (or any LiveKit) instead of starting one |

## Your own server with a free hostname

For a permanent address instead of a new link per event.

1. **A server with a public IP.** Any small VPS works: the server only forwards video. Oracle Cloud's Always Free tier is one free option; check its current limits.
2. **A hostname.** [DuckDNS](https://www.duckdns.org) gives you `yourname.duckdns.org` for free. `duckdns.org` is on the Public Suffix List, so Let's Encrypt counts certificates per name and you won't hit someone else's limit. `nip.io` and `sslip.io` are not on that list.
3. **Ports.** Open TCP 80 and 443 for Caddy, and TCP 7881 and UDP 7882 for LiveKit's media. Keep 7880 and 8080 closed: Caddy reaches them on the same machine.
4. **LiveKit.** Make keys with `livekit-server generate-keys`, save this as `livekit.yaml` and run `livekit-server --config livekit.yaml`:

   ```yaml
   port: 7880
   rtc:
     tcp_port: 7881
     udp_port: 7882
     use_external_ip: true
   keys:
     <API key>: <API secret>
   ```

5. **The app server:**

   ```sh
   PUBLIC_URL=https://yourname.duckdns.org \
   LIVEKIT_URL=wss://yourname.duckdns.org \
   LIVEKIT_API_KEY=<API key> LIVEKIT_API_SECRET=<API secret> \
   CREW_KEY=<a long random word> npm start
   ```

6. **Caddy.** Put your hostname in `Caddyfile` and run `caddy run`. It gets the certificate, sends `/rtc` to LiveKit and everything else to the app server. Use Caddy 2.10 or later and leave its TLS settings alone: they offer X25519MLKEM768, a hybrid post-quantum key exchange, to browsers that support it, and classical key exchange to the rest.

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | Where the app server listens |
| `PUBLIC_URL` | `http://localhost:8080` | Where people open the app; used in the printed links |
| `LIVEKIT_URL` | `ws://localhost:7880` | Where phones reach LiveKit |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | `devkey`, `secret` | LiveKit's keys. The defaults are LiveKit's development keys: never online. |
| `CREW_KEY` | random at each start | Needed to join as camera, commentary or scorer |

## The apps

The apps carry the page inside them, so on first start they ask for the event link: paste the viewer or the crew link.

```sh
npm install
npx cap sync
npx cap open android   # Android Studio: build an APK from the Build menu
npx cap open ios       # Xcode
```

GitHub Actions builds both on every pull request and every push to main (`.github/workflows/ci.yml`). Download them from the run's Artifacts:

- **Android**: a debug APK. Install it after allowing installs from your browser or file manager. Google Play needs a signed release build and a Play developer account.
- **iOS**: an unsigned `.ipa`. Sign and install it with [AltStore](https://altstore.io) or [Sideloadly](https://sideloadly.io) and your Apple ID. With a free Apple ID the app stops opening after 7 days and must be installed again; TestFlight and the App Store need the Apple Developer Program at $99 a year. Or skip the app: in Safari, Share then Add to Home Screen gives the same page with its own icon.

## Why the app has no Host button

LiveKit is written in Go, and Go's `net.Interfaces()` fails inside Android apps that target SDK 30 or later ([golang/go#40569](https://github.com/golang/go/issues/40569)), because Android stopped letting such apps read the network interface list directly. LiveKit needs that list to tell phones where to send video. Google Play requires apps to target a recent SDK, so an in-app host would mean patching LiveKit.

Termux's F-Droid and GitHub builds target SDK 28, where the old way still works (its Google Play build targets a newer SDK), so `npm run host` runs there with LiveKit's Linux build. That route is in [at-the-ground.md](at-the-ground.md#a-phone-as-the-host) and has not been tried on a real phone yet.

## Tuning

| Knob | Where | Default |
|---|---|---|
| How still a camera must be to count as steady | `STEADY` in `public/app.js` | 2 degrees a second, averaged |
| Penalty for a shaking or upright camera | `weigh()` in `public/director.js` | ×0.25 and ×0.5 |
| Shot lengths and how much busier a camera must be to win | `STYLES` in `public/director.js` | see [the editor](design.md#how-the-editor-picks-a-camera) |
| Replay length | `recorder()` in `public/app.js` | three 4-second clips |
| Sponsor line | the editor loop in `watch()`, `public/app.js` | 8 seconds, at most once a minute per camera |

All of these are first guesses waiting for a real match.
