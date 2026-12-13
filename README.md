# OpenTelecast

Broadcast an event from the phones of the people who are there.

- People at the event join from their phones as a **camera** or as **commentary**.
- People at home choose which cameras and which commentator they want.
- Each viewer chooses an **editing style**. The editor in their own app cuts between cameras to follow the action.

It runs in any modern browser. The same page ships as an Android and an iOS app through [Capacitor](https://capacitorjs.com).

## How it works

Audio and video go through [LiveKit](https://github.com/livekit/livekit), an open-source WebRTC media server. Each camera sends its picture in several sizes. A viewer gets a small copy of every camera for the strip and the full size only for the camera on air. Cameras stop encoding sizes nobody is watching, which saves upload at crowded venues.

Every half second each camera phone sends a motion score: how much a 32×18 copy of its picture changed. The editor (`public/director.js`) cuts on those scores:

| Style | Shot length | Cuts to a camera that is |
|---|---|---|
| Follow the action | 3 to 20 s | 1.5× busier |
| Fast cuts | 1.5 to 5 s | 1.1× busier |
| Calm | 8 to 45 s | 2.5× busier |
| Manual | until you tap a camera | |
| All cameras | grid, no cuts | |

When a shot reaches its longest length, the editor cuts to the next busiest camera anyway. Viewers can untick a camera to drop it from their edit.

Sound: pick a commentator, or "Event sound" for the microphone of the camera on air.

Who can do what: anyone with the event link can watch. Joining as camera or commentary needs the crew key, which the server prints when it starts.

- Viewer link: `https://your.domain/#e=final`
- Crew link: `https://your.domain/#e=final&crew=<crew key>`

## Run it on your computer

Needs Node 24 or later and the LiveKit server (`brew install livekit` on a Mac, other systems in the [LiveKit docs](https://docs.livekit.io/home/self-hosting/local/)).

```sh
livekit-server --dev
npm start
```

Open the crew link that `npm start` prints and join as a camera. Open http://localhost:8080 in another tab and press Watch. `npm test` checks the editor.

Phones need HTTPS, because browsers only open the camera on `localhost` or a secure page. To use phones, put it online.

## Put it online

You need a server with a public IP address and a domain that points to it. Open TCP 80 and 443 for Caddy, and TCP 7881 and UDP 7882 for LiveKit media. Keep 7880 and 8080 closed to the outside: Caddy reaches them on the same machine.

1. Make LiveKit keys with `livekit-server generate-keys`, save this as `livekit.yaml`, and run `livekit-server --config livekit.yaml`:

   ```yaml
   port: 7880
   rtc:
     tcp_port: 7881
     udp_port: 7882
     use_external_ip: true
   keys:
     <API key>: <API secret>
   ```

2. Run the app server:

   ```sh
   PUBLIC_URL=https://your.domain \
   LIVEKIT_URL=wss://your.domain \
   LIVEKIT_API_KEY=<API key> LIVEKIT_API_SECRET=<API secret> \
   CREW_KEY=<long random word> npm start
   ```

3. Put your domain in `Caddyfile` and run `caddy run`. Caddy gets the certificate, sends `/rtc` to LiveKit and everything else to the app server.

Use Caddy 2.10 or later and keep its default TLS settings. They use X25519MLKEM768, a hybrid post-quantum key exchange, with browsers that support it, and classical key exchange with the rest.

## Apps

```sh
npm install
npx cap sync
npx cap open android   # Android Studio, then Build > Build APK
npx cap open ios       # Xcode
```

The apps carry the page inside them, so on first start they ask for the event link: paste the viewer link or the crew link. It has to start with `https://`.

Every push to GitHub builds a debug APK (`.github/workflows/apk.yml`), which you can download from the run's Artifacts. Google Play needs a signed release build and a Play developer account. Installing on iPhones needs an Apple Developer account.

## Not built yet

- No moderation inside the app. Anyone with the crew key can broadcast: change `CREW_KEY` and restart to lock everyone out.
- One crew key per server, not per event.
- A shaking phone scores as action.
- No recording or replays.
- For very large audiences, run LiveKit as a cluster or add HLS output with LiveKit Egress.

## License

MIT. `public/livekit-client.umd.js` is LiveKit's client SDK, copied from `node_modules/livekit-client/dist` under the Apache 2.0 license in `LICENSE-livekit-client`.
