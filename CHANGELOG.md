# Changelog

## v1.11 (2026-11-28)

### Features
- **Key detection and pitch shift**: local files and recordings show their detected musical key, and -/+ buttons shift the pitch by semitones (up to an octave either way) to play along in another key. Reset returns to the original key, and the shift is saved with the track
- The home screen, top bar and add-track menu now say you can upload a local audio or video file, with examples of supported formats

## v1.10 (2026-11-16)

### Features
- Stay signed in longer: a session now lasts 90 days and renews itself each time you come back to the app, so regular users are no longer signed out after a week

### Fixes
- Android app: shared loop links point at multi-looper.com instead of localhost

## v1.9 (2026-10-04)

### Features
- Removing a loop asks for confirmation first, showing the loop's name and range

### Dev
- Android release builds are shrunk and optimized with R8, with line numbers kept for crash reports
- The PocketBase container listens on loopback only, so nginx is the sole public entrance

## v1.8 (2026-10-03)

### Features
- **Reordered player controls**: play and loop, then Set A/B here with undo/redo, then your loops, the loop start/end, and speed and volume last. On wide screens play and the Set A/B buttons share one line

### Fixes
- Android app: "Continue with Google" opens Google's sign-in with an account picker, instead of a browser tab showing the last page you visited
- Phones: the add-track "+" button stays visible in the top bar when a track is open and you are signed in

## v1.7 (2026-09-30)

### Features
- **Public legal pages**: privacy policy, terms of service and how to delete your account, at multi-looper.com/privacy, /terms and /delete-account, readable without opening the app and linked from each other
- Privacy policy and terms of service links on the home screen
- The privacy policy now covers the Android app and microphone recordings

### Dev
- Android app id is now `com.maxime_ancelin.multilooper`, the Play Store package name
- `just android-keystore` finds `keytool` in `JAVA_HOME` when it is not on `PATH`

## v1.6.1 (2026-09-29)

### Fixes
- Android app: sign-in and library sync reach the online server
- Android app: recording from the microphone works

## v1.6 (2026-09-29)

### Features
- Deleting an extra media segment now removes its media too, and a track can hold at most one empty segment at a time

### Fixes
- A track's owner can no longer be reassigned
- The storage quota now counts all of a track's data (media file plus every text/JSON field), not just the media file

### Docs
- Logo next to the README title, links to `just`, obsolete references removed from comments

## v1.5 (2026-09-29)

### Features
- Open-sourced under AGPL, with contributors credited
- The total number of accounts is capped (`MAX_USERS`, default 6000). When sign-ups are closed, the app points new users to guest mode

### Fixes
- The extra media panel works on phones
- The deploy host is read from `DEPLOY_HOST` in `.env`

## v1.4 (2026-09-15)

### Features
- **Extra media**: every track (YouTube, file, recording) can show a cover image or markdown notes above the video
- **Timed extra media**: split a track into segments, each with its own image or notes, shown as the playhead passes. Drag shared edges to retime them, "Add at playhead" to split one
- Removing extra media asks for confirmation first
- Clear button in the library search field
- Full-width extra media buttons

### Fixes
- Removed the gap between the waveform and the transport
- Notes get the same box height as images

## v1.3 (2026-08-30)

### Features
- The toolbar's add actions (YouTube, file, record) are grouped into a single "+" sheet

### Dev
- `just set-version` recipe, which also commits the version files and tags the release

## v1.2 (2026-08-23)

### Features
- **Record from the microphone**: mic takes become regular audio tracks with a `REC` tag
- Reorder the library by drag and drop
- Removing a track asks for confirmation first

### Fixes
- Recorded takes behave like file tracks: seekable on Firefox (ogg/opus) and keep their exact duration
- No mic-open beep/pop in takes: the mic opens with the dialog and stays open across takes

### Dev
- Deploy-and-migrate release recipe

## v1.1 (2026-08-05)

### Features
- Undo/redo for loop A/B edits
- `R` plays from the loop start
- Typing a loop end with no loop set spans 10s
- Setting a loop end turns loop mode on
- Rename tracks, volume control
- The YouTube player's own controls are hidden, and tracks use the real video title
- Hint to add a cover image on file tracks
- 1 GB media quota for premium users
- Share links for YouTube loops
- Email verification is confirmed inside the app via the `?verify` link
- Copyright notice in App info

### Fixes
- The playhead holds on the seek target until the seek lands
- The playhead lands on loop A after switching tracks
- A/B markers no longer drift on play or loop wrap
- A/B badges stay inside the strip and apart from each other
- Setting A or B refuses a value that would cross the other marker
- A new YouTube track no longer takes the previous track's title
- The paused YouTube frame stays visible
- YouTube captions stay off, and the center control is hidden on Firefox
- YouTube autoplay fix
- Unknown routes return 404
- The hero logo stays visible on small screens

## v1.0 (2026-07-10)

First release.

- Loop A/B sections of YouTube videos or local audio/video files, with slowdown
- Resizable cover image on file tracks (drop/paste), remembered per track
- Selected track number mirrored in the URL
- Accounts: email sign-up with required verification, Google sign-in, and library sync via PocketBase
- Guest mode with local storage. Signing out wipes local data
- Settings modal with account and legal info
- 20 MB per-user media quota, with a storage usage bar in the account menu
- Errors shown as toasts
- Android app via Capacitor, with app icon and favicon
