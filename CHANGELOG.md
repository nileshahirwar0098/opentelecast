# Changelog

## Unreleased

Added:

- A website on Cloudflare Workers and LiveKit Cloud: sign in with Google, pick an event from the list or organise one, pick a role. Reports, the organiser removing people, moderators and bans keep strangers safe. [docs/website.md](docs/website.md) sets one up.
- Likes, and "Edit uses: top N liked" to edit with the cameras the crowd rates.
- A scorer role: ball-by-ball cricket scoring with extras, overs and the chase, a score bug for viewers, and captions for fours, sixes and wickets.
- Instant replays and slow motion, recorded on each viewer's phone, played automatically after a four, six or wicket.
- A setup check on each camera (sideways, steady, HD, signal) that the editor takes into account, and sponsor lines that show only while a camera passes it.
- `npm run host`: LiveKit, the server and free HTTPS links in one command, with LiveKit Cloud as an option. Ctrl-C ends the event on every phone.
- Add to Home Screen support (web app manifest and icon).
- End-to-end suites (47 checks for hosting at the ground, 47 for the website) and a benchmark. CI builds an unsigned iOS app next to the Android APK.
- Setup guides and a design record.

Changed:

- `docs/simple-setup.md` is now [docs/at-the-ground.md](docs/at-the-ground.md).
- Screens redesigned for watching live matches.
- The app says what is wrong with an event link instead of showing a parse error.
- The page is split into `index.html`, `style.css` and `app.js`, and served with a Content-Security-Policy.
- A dropped connection shows a message over the last picture instead of reloading the page.
- A cut keeps the old picture until the new camera's first frame arrives, instead of showing a black frame.

Fixed:

- Flip keeps the camera in HD. It used to restart it at the browser's default size.

## 0.1.0, 13 December 2026

- Cameras, commentary and viewers, five editing styles, crew key, Android APK.
