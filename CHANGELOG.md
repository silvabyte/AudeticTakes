# Changelog

All notable changes to Audetic Takes are listed here, newest first.

**For artists:** an update brings new features and fixes from Audetic into your copy of the app. Your songs, takes, lyrics and fans stay where they are, and so do your colors and fonts in `artist/`. The version you're running is shown at the bottom of **Setup**.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Evolution:** let fans hear how a song grew. On a song's page, the new **Evolution** tab lists its takes. Switch on the ones you want to share, and add a liner note to any of them: "first idea, hummed on the ferry". Once the song is Released, fans see an **Evo** button next to it on your public page and can play the shared takes in order, ending with the main take. Fans can play shared takes but not download them, and they never see your take labels. Evolution is off until you switch a take on, and nothing plays publicly while the song is Private or a Teaser. Turn a take off again and new listeners can't play it. Someone who already played it may still hear it for up to an hour.
- **Friends:** link to other Audetic artists you love. Under **Setup → Profile → Friends**, add another Audetic site by its address. Your friends are listed at the bottom of your public page, and fans exploring in Audetic Tapes can follow them from you to their friends' friends. When a friend lists you too, Setup shows **↔ Lists you**. Tap **↻ Check** to read their names again if they change, and **→ Explore** under **Their friends** to find artists your friends list, ready to add with one tap. If you use your own domain (`SITE_DOMAIN`), Audetic Tapes and your friends see that address. Friends need a public web address: your live app won't add `localhost` or a home-network address.
- AI agents can manage both, with the new `share_take_in_evolution`, `set_take_liner_note`, `get_evolution`, `list_friends`, `add_friend`, `remove_friend`, `reorder_friends`, `check_friends` and `suggest_friends` tools.
- Fans can follow you in podcast apps. Your app now has a podcast feed at `/feed.xml` with every released song. Paste your public page's address into a podcast app that lets you add a show by URL.
- Fans can collect your music in Audetic Tapes, the new Audetic fan app. A **+ Tapes** link at the top of your public page lets fans follow you. On a song's link it saves that song. Your songs still stream from your own app, and Tapes never tells you, or anyone else, who follows you.
- Apps such as Audetic Tapes can now read what your public page already shows: your name and tagline, your released songs and teasers, each released song's main take, any takes you share in an Evolution, and your friends. Private songs, all other takes, lyrics and your fan list stay private.
- Every song you release now remembers the day it came out. Fans see new releases first in podcast apps and in Audetic Tapes. Songs you released before this update use the day you last changed them.

### Changed

- Released songs now play from a fan's browser cache for up to a day, which saves your Cloudflare free-plan requests. If you make a song private again, it stops playing for new listeners right away.
- If you delete a released song's main take, the newest take you shared in its Evolution takes its place. If you haven't shared one, the song goes back to a Teaser, so a take you kept private never starts playing for fans. Before, the newest take always took over.

### Fixed

- When a fan downloads a released song, the file name no longer includes your private take label. It's named like `Night Drive - TK 03.wav`. You still get the label in your own downloads.
- Making a song private now always sticks, even if you rename it or delete one of its takes at the same moment.
- Deleting two takes of a song at the same moment no longer leaves the song without a main take, which hid a released song from your public page.
- Link previews show dollar signs in names and titles as you typed them. Before, "Ca$$h" came out as "Ca$h".
- The app still opens without a connection after your site has had a brief error. Before, the error page could be saved in place of the app.
- The recorder opens with no signal. If you've signed in on your phone, you can close the app, open it again in a basement rehearsal room or at a trailhead, and record. Before, it showed your public page instead, unless the app was already open when the signal dropped. Takes wait on the device until you're back online. With a very weak signal, the recorder opens after a few seconds rather than waiting. Your phone remembers only that you signed in, never your username or password, and for 30 days at most. Open the app once with a connection after this update so it can learn that.
- Signing out with no signal now really signs you out. Before, the app could sign you back in when the signal returned. Now that device forgets you right away, and the app tells your site as soon as it can while it's open, or the next time you open it.
- If your sign-in ends while you're recording offline, the app lets the take finish, then asks you to sign in again. Your unsaved takes stay on the device.

You don't need to change anything. To send the **+ Tapes** link to a different Tapes, or hide it, see `TAPES_URL` in the README.

## [0.4.1] - 2026-12-29

### Fixed

- Deploys with `SITE_DOMAIN` set no longer fail with "Invalid run_worker_first configuration". If your 0.4.0 deploy failed this way, this update deploys it.

## [0.4.0] - 2026-12-29

### Added

- **Your band page.** Under **Setup → Profile** you can now add:
  - **A band photo.** It shows at the top of your public page, and as the picture when someone shares your page or a song. Pick any photo from your phone or computer: the app shrinks it before uploading.
  - **A short bio**, shown in an **About** panel under your music.
  - **Your links**: Instagram, TikTok, YouTube, Spotify, Apple Music, Bandcamp, SoundCloud, Facebook, a booking email, or any website. Each shows as an icon under your name, picked from the address you paste. Reorder them with **↑**.
    Leave any of these empty and the page looks just as it did.
- **Your home page now shares as you.** Paste your page's address into a message or a post and the preview shows your name, tagline and photo, not "Audetic Takes". Search engines see the same.
- **Download your fans.** **Setup → Fans → ↓ CSV** saves the whole list as a spreadsheet file, ready to import into Mailchimp, Buttondown or any mailing tool.
- **Use your own domain** (optional). Attach it to your app in Cloudflare and set the repository variable `SITE_DOMAIN`. `www` then redirects to your bare domain, and shared links name it. The README's "Use your own domain" section walks through it. If you don't set it, nothing changes.
- AI agents can do all of this too: `update_profile` now covers your bio and links, `set_profile_photo_from_url`, `set_profile_photo_from_base64` and `remove_profile_photo` manage the photo, and `export_fans` returns your fan list as CSV.

### Changed

- This update changes the Deploy workflow (to pass `SITE_DOMAIN`), so on forks without `AUDETIC_SYNC_TOKEN` it arrives as an issue: click **Sync fork → Update branch** on your fork's page to install it.

## [0.3.1] - 2026-12-19

### Fixed

- Takes recorded in Chrome, Edge or Firefox now play smoothly on iPhone, iPad and Mac Safari. Before, they crackled, dropped out, showed a length of 00:00 and jumped ahead on their own. The fix also makes the length show up right away and seeking work in every browser.
- Takes you already recorded are fixed the first time anyone plays them after this update. The app tidies how the audio file is packed but never touches the sound itself, and you don't need to do anything.

## [0.3.0] - 2026-12-19

### Added

- Share a single song. On your public page, every song has a **↗** button next to it, and so does the display on a song's page (**↗ Share**) once the song is a Teaser or Released. On a computer it copies the song's link so you can paste it anywhere. On a phone it opens the share sheet, so you can send it in a message or post it to an app.
- A song's link opens your public page on that song: it is highlighted, and **▶ Play** at the bottom plays it straight away. A Teaser's link says it's coming soon. A private song's link shows nothing about it.
- Song links show a preview with the song title and your name when you paste them into messages and social apps.
- AI agents can get a song's link to share, with the new `get_song_link` tool.

## [0.2.0] - 2026-12-19

### Added

- An `artist/` folder for your own colors and fonts. Updates from Audetic never touch it.
- The app version is shown at the bottom of Setup, with a link to this changelog.
- Automatic deploys, and a weekly pull request that brings Audetic updates into your copy.
- Every Audetic update now gets its own version number, and the version at the bottom of **Setup** follows it.
- Automatic updates, if you want them: add the repository variable `AUDETIC_AUTO_UPDATE` set to `true` and enable **Sync upstream** on the Actions tab. Each update is then installed and deployed on its own, without a pull request to merge.
- A check that database migrations are only ever added, never edited, so updates can't break your data.
- Before deploying, a Cloudflare check lists in plain words anything your account or token is missing, and gives a new account its `workers.dev` address.
- Simpler setup: one link creates a Cloudflare token with every permission filled in, and a finished deploy shows your app's address in the run summary.
- Agent access: create a key under Setup → Agents and let an AI agent (Claude, Grok, ChatGPT, Cursor or your own bot) manage your songs, lyrics, takes, albums and releases. Ready-to-paste setup for each agent.
- Your app now serves an MCP server at `/mcp`, its API description at `/api/openapi.json`, and a guide for AI models at `/llms.txt`.
- Capture: throw away a take you don't want. After you stop recording, **✕ Discard** sits in the corner of the display whichever save step you're on, including when you record another take of a song. Unsaved takes in the list under the recorder each get a **✕** button too. Either way, you confirm before anything is deleted.
- Record while you read your lyrics. On a song's **Lyrics** tab, **● Rec** sits next to **Edit**. While you record, the bottom bar shows the time with **Pause** and **■ Stop**, and the lyrics keep scrolling. After you stop, **Save take** adds the take to that song and **✕** discards it. Either way you stay on the lyrics.
- Download a take to use on Instagram, TikTok or anywhere else. On a song's **Takes** tab, tap **↓** next to a take, then **↓ Save file**. On a phone you can tap **Share…** instead to send it straight to an editing app, AirDrop or Files. Files are named like `Night Drive - TK 03 (slow).wav`. Takes recorded on iPhone or Mac Safari come out as `.m4a`. Takes recorded in Chrome or Firefox are converted to `.wav` so they open in phone and video apps. Uploaded MP3, M4A and WAV files come out as they went in. Playback and storage don't change.
- A count-in before recording. After you tap record, the display counts down silently (3, 2, 1) so you can get your hands on your instrument, and the take starts at zero. The level meter is already live, so you can check the mic. Tap **✕** to cancel. It works on the recorder and on a song's **Lyrics** tab. Change the length or turn it off under **Setup → Capture** (0 to 10 seconds, 3 by default). AI agents can change it too.

### Fixed

- The player now shows the full length of recorded takes, which used to read 00:00. The seek bar works on phones and computers: the thumb follows your finger, and the take jumps there when you let go.
- Audio now reaches the browser with its file size, so skipping around in a take works in Safari and on iPhone.

### Changed

- The darker accent color and the record and accent button shading now follow the accent color, so changing one color recolors them all.
- **Share your public page** (under **Setup → Fans**) now hands out your link instead of opening the page. On a computer it copies the link so you can paste it anywhere. On a phone it opens the share sheet, so you can send it in a message or post it to an app.

## [0.1.0] - 2026-12-11

### Added

- Capture: one big button records a take, which becomes a new song or the next take of an existing one. Every take is saved on the device the moment you stop, and a take that fails to upload stays there until you retry.
- Song page: all of a song's takes, with a primary take that represents it; lyrics with a full version history; albums; and uploads of existing audio files.
- Library with listening modes for playing through your songs.
- Public page with released songs to play and teaser songs listed but greyed out.
- Fan signup from the public page, with the fan list (including mailing address) under Setup.
- A seek bar sized for thumbs on a phone.

[Unreleased]: https://github.com/silvabyte/AudeticTakes/compare/v0.4.1...HEAD
[0.4.1]: https://github.com/silvabyte/AudeticTakes/releases/tag/v0.4.1
[0.4.0]: https://github.com/silvabyte/AudeticTakes/releases/tag/v0.4.0
[0.3.1]: https://github.com/silvabyte/AudeticTakes/releases/tag/v0.3.1
[0.3.0]: https://github.com/silvabyte/AudeticTakes/releases/tag/v0.3.0
[0.2.0]: https://github.com/silvabyte/AudeticTakes/releases/tag/v0.2.0
[0.1.0]: https://github.com/silvabyte/AudeticTakes/releases/tag/v0.1.0
