# Hosting a match at the ground

For whoever organises the broadcast, with no website and no accounts: a laptop or an Android phone at the ground runs everything. About 15 minutes the first time, 2 minutes after that. With an [OpenTelecast website](website.md) you need none of this: organise the event there, and the crew and viewers join from its list.

## What you need

- A laptop at the ground (Mac, Windows or Linux), plugged in. An Android phone can do this job too, see [A phone as the host](#a-phone-as-the-host).
- Two to four phones for cameras. Tripods, or something to rest them on, and power banks.
- One phone for the scorer. One for commentary if anyone wants to talk.
- Mobile data or Wi-Fi at the ground.

## Pick a setup

| Who is watching | Setup | Accounts |
|---|---|---|
| People at home, anywhere | [Viewers anywhere](#viewers-anywhere), with LiveKit Cloud's free plan | one free LiveKit account |
| Only people on the same Wi-Fi as the laptop, for a screen in the pavilion or a test | [Same Wi-Fi only](#same-wi-fi-only) | none |

## Install once, on the laptop

1. [Node.js](https://nodejs.org) 24 or later.
2. cloudflared, which gives the event a free HTTPS link. Mac: `brew install cloudflared`. Others: [Cloudflare's downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/).
3. For the same-Wi-Fi setup only, the LiveKit server. Mac: `brew install livekit`. Linux: `curl -sSL https://get.livekit.io | bash`. Windows: take `livekit-server` from [LiveKit's releases](https://github.com/livekit/livekit/releases) and put it on your PATH.
4. OpenTelecast:

   ```sh
   git clone https://github.com/nileshahirwar0098/opentelecast
   cd opentelecast
   ```

Windows hasn't been tried yet. If something fails there, please open an issue.

## Viewers anywhere

1. Sign up at [LiveKit Cloud](https://cloud.livekit.io). The free Build plan needs no card.
2. Create a project and an API key in its settings. You get three things: a URL that starts with `wss://`, an API key and an API secret.
3. At the ground, start the event (`sunday-final` is the event's name, use letters, digits, `-` and `_`):

   ```sh
   LIVEKIT_URL=wss://your-project.livekit.cloud \
   LIVEKIT_API_KEY=your-key LIVEKIT_API_SECRET=your-secret \
   npm run host -- sunday-final
   ```

   On Windows PowerShell, set them first: `$env:LIVEKIT_URL="wss://..."`, and the same for the key and secret, then `npm run host -- sunday-final`.

4. After a few seconds it prints two links. Send the **viewer link** to everyone. Send the **crew link** only to the people filming, commentating and scoring.
5. Keep the laptop awake and online. Ctrl-C ends the event for everyone.

The free plan covers about 25 viewers for a whole two-hour match. See [Capacity and cost](design.md#capacity-and-cost) for the sums.

## Same Wi-Fi only

Every phone joins the laptop's Wi-Fi or hotspot, and nothing needs an account:

```sh
npm run host -- sunday-final
```

Video goes straight from the phones to the laptop over the Wi-Fi, so people elsewhere can open the page but get no picture. Your computer may ask whether `livekit-server` may accept connections: allow it.

## A phone as the host

Experimental: not yet tried on a real phone. On Android, install [Termux](https://termux.dev) from F-Droid or its GitHub releases (why not the Play Store build: [advanced setup](advanced-setup.md#why-the-app-has-no-host-button)), then:

```sh
pkg install nodejs-lts cloudflared git curl
curl -L https://github.com/livekit/livekit/releases/download/v1.14.0/livekit_1.14.0_linux_arm64.tar.gz | tar xz -C $PREFIX/bin livekit-server
git clone https://github.com/nileshahirwar0098/opentelecast && cd opentelecast
termux-wake-lock
npm run host -- sunday-final
```

Both setups work the same way as on a laptop. For the same-Wi-Fi setup, the other phones join this phone's hotspot. Keep it on a charger and out of the sun.

## The crew

Everyone opens the crew link, types their name or spot, and taps a role.

**Cameras.** Type where you are, like "Bowler's end", and a sponsor if you have one. Then work down the checklist on screen: **sideways, steady, HD, good signal**. With all four ticked, your sponsor shows to viewers while you are on air, and the automatic editor picks you more often.

Where to put cameras at a cricket match:

- Behind the bowler's arm, as high as you safely can. That's the view on TV.
- Side-on at square leg, level with the batter.
- Wide from the boundary, to show the field.
- Never in the batter's line of sight behind the bowler.

On each camera phone: power bank in, Do Not Disturb on (a call can stop the camera), and mobile data rather than one shared hotspot. A camera on air for a whole match can use 2 to 3 GB.

**Commentary.** Tap Commentary and talk. Earphones with a microphone keep the crowd down. Tap the big button to mute.

**Scorer.** Tap Scorer, type both teams (the team batting first goes first) and the overs, then tap what happened on each ball. For extras, tap Wide, No ball, Bye or Leg bye first, then the runs. Undo fixes a mistake. Fours, sixes and wickets get a caption and a slow-motion replay for viewers. If your phone drops out, join again: the match is saved on it.

## Viewers

Open the viewer link and tap **Watch live**. On an iPhone, Share then Add to Home Screen keeps it like an app. Turn the phone sideways for full screen.

- **Editing** picks how the broadcast cuts: Action, Fast cuts, Calm, Manual (stays on the camera you tap) or Grid (all at once).
- Tap the heart on a camera to like it. **Edit uses** can limit the editing to the most liked cameras.
- **Replay** and **Slow-mo** replay the last 8 to 12 seconds.
- **Sound** picks a commentator, or the sound of the camera on air.

## When something goes wrong

| What you see | What to do |
|---|---|
| The link says the site can't be reached, right after starting | Wait a minute. New links take a moment to work on every network. |
| `cloudflared couldn't connect` | The network may block it. Try `PQ=0 npm run host -- sunday-final`. |
| "Allow camera and microphone access" | Allow both for the site in the browser's settings, then join again. |
| "Reconnecting…" | The phone lost signal. It comes back by itself. |
| "Lost the connection to the event" | The host stopped or went offline. Check the laptop, then tap Back to start. |
| A camera's checklist shows a cross | Fix that item. Steady needs a tripod or a rest; HD needs a better camera or more light. |
| Nobody at home gets a picture | You are on the same-Wi-Fi setup. Use [Viewers anywhere](#viewers-anywhere). |
