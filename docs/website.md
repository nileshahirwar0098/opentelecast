# Run an OpenTelecast website

On the website, people open the address, tap **Continue with Google**, pick an event from the list (or organise one) and pick **Watch**, **Camera**, **Commentary** or **Scorer**. Nothing to install, no keys or links to type.

This guide is for whoever runs the site, once: about 20 minutes, three free accounts and no server to keep running. To host a single match from a laptop with no accounts at all, see [at-the-ground.md](at-the-ground.md) instead.

## What you need

- A [Cloudflare](https://dash.cloudflare.com/sign-up) account. It runs the site and its database.
- A [LiveKit Cloud](https://cloud.livekit.io) account. It carries the video.
- A Google account, for the [Google Cloud console](https://console.cloud.google.com). It provides the sign-in.
- [Node.js](https://nodejs.org) 24 or later on your computer, for the commands below.

## 1. LiveKit Cloud

Sign up (the free Build plan needs no card), create a project, then create an API key in the project's settings. Keep three things: the project URL, which starts with `wss://`, the API key and the API secret.

## 2. Put the site on Cloudflare

```sh
git clone https://github.com/nileshahirwar0098/opentelecast && cd opentelecast
npm install
npx wrangler login    # opens Cloudflare in your browser
npx wrangler deploy   # creates the database and prints the site's address
```

The address looks like `https://opentelecast.your-name.workers.dev`. The first time, Cloudflare asks you to choose `your-name`.

## 3. Google sign-in

In the Google Cloud console:

1. Create a project, called OpenTelecast for example.
2. Open **Google Auth Platform** and click **Get started**: app name OpenTelecast, your email for support, audience **External**.
3. Under **Clients**, create a client of type **Web application**. Under **Authorized redirect URIs**, add your site's address followed by `/auth/google`, such as `https://opentelecast.your-name.workers.dev/auth/google`. Keep the client ID and the client secret.
4. Under **Audience**, click **Publish app**, so that anyone with a Google account can sign in, not only test users. OpenTelecast asks only for basic sign-in, which Google counts as non-sensitive: no review, no "unverified app" warning and no 100-user cap.

## 4. Settings

Each command asks for one value. They take effect at once.

```sh
npx wrangler secret put LIVEKIT_URL          # wss://….livekit.cloud
npx wrangler secret put LIVEKIT_API_KEY
npx wrangler secret put LIVEKIT_API_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID     # ends with .apps.googleusercontent.com
npx wrangler secret put GOOGLE_CLIENT_SECRET
openssl rand -base64 32 | npx wrangler secret put SECRET
```

Keep `SECRET` the same from then on. The site turns each Google account into its own account ID with it, so a new `SECRET` signs everyone out and forgets bans, likes and who organises which event.

## 5. Make yourself a moderator

Open the site, sign in, and copy the ID at the bottom of the page. Then:

```sh
npx wrangler secret put ADMINS   # your ID; separate several with commas
```

Reload the page: a **Reports** link appears next to Events.

## Keeping people safe

- **Nothing to contact anyone with.** There is no chat, no messages and no profiles. Viewers can only like cameras and report.
- **Nobody sees who anyone is.** The site keeps an ID made from the Google account, never the name, email or photo. Viewers are invisible to everyone. A person's identity in one event can't be matched to another event. Video goes through LiveKit, so nobody gets anyone else's IP address.
- **Reports act on their own.** Anyone watching can report a camera, commentator or scorer, or the event itself, from the flag button. Reports from 3 different people take that person off the event, or the event off the list, until a moderator looks. Organisers stay on their own event; reports on the event itself take it off the list.
- **Organisers control their event.** They can remove anyone from it at once, and end it. An event can stay off the list, for a children's match say, so that only people with the link find it.
- **Moderators** see every report on the Reports page. **Clear** puts things back, **Ban** takes the person off every event, keeps them from signing in and ends any event they run, and **End event** ends that event.
- **Limits.** Each account can create 5 events a day, like a camera once and report each person once.

What isn't covered yet is in [design.md](design.md#known-gaps). The biggest: nothing watches the video itself, so a bad stream stays up until the organiser acts or 3 people report it, and moderators get no alert for new reports.

## What the site stores

Events. For each camera, commentator and scorer: which account it was and the name they typed. Likes, reports, removals and bans. Accounts are stored as a keyed hash of Google's ID. Nothing else about people: no names, emails, photos or recordings. Cloudflare and LiveKit keep their own logs.

## Costs and limits

The free plans, as of December 2026:

- **Cloudflare Workers Free**: the page's files are free and unlimited, and the site's own requests are capped at 100,000 a day. A viewer makes about 720 an hour (likes are checked every 5 seconds), so that allows well over 100 viewer-hours a day.
- **Cloudflare D1 Free**: 5 million rows read and 100,000 written a day, 5 GB stored. The site uses a few rows per action.
- **LiveKit Cloud Build**: 5,000 participant-minutes and 50 GB of video sent to viewers a month, with up to 100 people connected at once. At about 1 GB per viewer-hour, the data runs out first: about 50 viewer-hours a month, or one two-hour match with 25 viewers. Then LiveKit refuses new connections until next month; it never bills you. Its Ship plan, $50 a month, includes 150,000 minutes and 250 GB.

## Develop it on your computer

```sh
cp .dev.vars.example .dev.vars   # fill it in, see below
livekit-server --dev
npm run site                     # http://localhost:8787
```

With `livekit-server --dev`, use `LIVEKIT_URL=ws://localhost:7880`, key `devkey` and secret `secret`. For sign-in to work locally, add `http://localhost:8787/auth/google` as a second redirect URI in your Google client. `npm run e2e` tests the whole site with a stand-in for Google, so it needs no Google client.

## When something goes wrong

| What you see | What to do |
|---|---|
| "This site is missing settings: …" | Set the settings it names (step 4). |
| Google shows `redirect_uri_mismatch` | The redirect URI in your Google client must be your address followed by `/auth/google`, exactly. |
| Google says the app is in testing, or blocks sign-in | Publish the app (step 3, item 4). |
| "Signing in didn't work" | Check `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. |
| Joining fails with "Can't connect to the event", or no event ever shows LIVE | Check `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. |
| People could join last week and can't now | LiveKit's free allowance may be used up for the month: see the project's usage page. |
