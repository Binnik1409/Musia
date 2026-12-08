# Musia

Piano practice for your phone. It shows the music as sheet music, falling bars or both, listens through the microphone, and only moves on when you play the right note. (The icon is a *fermata* 𝄐, the sign that tells a musician to hold until ready.)

It is a web app: no App Store, no developer account, no fee. You sign in with an email address, and your music, likes, practice list and history are kept in your account, so they are on every device you sign in on. Sound is analysed on the device and never sent anywhere.

## Put it online (once)

1. Create a free account at github.com, then a new **public** repository, for example `Musia`.
2. Upload everything in this folder to it.
3. In the repository, open **Settings → Pages**. Under *Branch*, choose `main` and `/ (root)`, then **Save**.
4. After a minute or two the app is at `https://binnik1409.github.io/Musia/`.

## Install on iPhone

1. Open that address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Open Musia from the home screen and allow the microphone when asked.

It needs iOS 16.4 or newer and works offline after the first visit. When the files on GitHub change, the app picks up the new version next time it is opened online.

## Finding your way around

- **My Music** has the music you played (**History**), **Liked** and **Uploads**, latest first. **Upload** takes a PDF, picture, MusicXML, MIDI, MuseScore or ABC file and asks for its name, its composer, the piano sound to play it with (you can listen first) and whether to share it with the Community. **Edit** shows a button on each song to take it out.
- **Browse** has everything there is to play: music shared by others (marked *Community*), Musia's own pieces and exercises, and about 1,900 free scores online. The triangle plays a song from the beginning, so you can hear which one it is. Tap a song for **Play**, **Add to Practice** and the heart, which likes it.
- **Practice** has the songs you are working on, and **Edit** takes them out again. Tapping one shows your accuracy with each hand and both together, the time you spent on it, per day and since last time, and **Keep Practicing**.

Above the music you choose the hands (left, right or both), the notes (all, only chords, or single notes) and what to see (sheet music, falling bars or both).

Every note gets a suggested finger number, from 1 for the thumb to 5 for the little finger. Choose the size of your hands in the options. To use another finger, pause, tap the note and pick one; the notes around it adjust.

Drag the music to look around. It goes back to your place after a moment, unless you press and hold a note: then you carry on from there.

## Getting good listening results

- Use a sound without much reverb and without rhythm backing.
- Put the phone near the piano's speakers. Headphones in the piano mean the phone hears nothing.
- **My keyboard** also shows the notes it hears, so you can check them.
- Open **My keyboard** and tune Musia to your piano. It shows you which keys to press and learns the sound, the pitch, how loud you play and how your chords come through. If your keyboard has several piano sounds, tune each one and choose the one you are playing.
- If a chord isn't accepted, play it again; all its notes must be heard within two seconds. **Skip note** gets you past anything that won't register.

## Connect the keyboard with a cable

On a computer with Chrome or Edge, plug the keyboard in with a USB cable (most have an almost square USB-B port for this; the flat one is for memory sticks) and choose **My keyboard → Connect with a USB cable**. Musia then gets every key exactly and doesn't need the microphone. iPhones don't allow this for web apps.

## Add your own music

**Upload** in My Music takes PDF, pictures, MusicXML (`.musicxml`, `.xml`, `.mxl`), MIDI (`.mid`), MuseScore (`.mscz`, `.mscx`, from MuseScore 3 and 4) and ABC notation (`.abc`).

- **PDF:** Musia reads the notes from sheet music that was made on a computer. Bars it is unsure about are marked with “?”, and the original stays available under *PDF*. It doesn't understand everything: grace notes, ornaments, octave signs and first and second endings are left out or played as written. Scans and photos have no notes to read, so they can only be shown.
- **Pictures** (JPEG, PNG, HEIC and others): choose several at once for the pages of one piece. They are kept as a PDF to look at. Musia can't read notes from pictures, so it doesn't listen along.
- **MuseScore** and **ABC** files are read note for note. In ABC, the first voice is the right hand and the second the left.
- **MusicXML** gives the best result. MIDI files don't contain note spelling or fingering, and sometimes not which hand plays what.

## Accounts and the Community

Everything is kept in a [Supabase](https://supabase.com) project, named in `js/cloud-config.js`. To set one up:

1. Open **SQL Editor**, paste [`supabase/app.sql`](supabase/app.sql) and choose **Run**. It makes the tables and the rules for who may see what.
2. In **Authentication → URL Configuration**, set the **Site URL** to the app's address, so that the links in emails lead back to it.
3. Supabase's own email service only writes to members of the project's team. For everyone else to confirm their address, set up an email service under **Authentication → Emails → SMTP Settings**. Until then, switch off **Confirm email** under **Authentication → Sign In / Providers → Email**.
4. Paste and run [`supabase/invites.sql`](supabase/invites.sql) too: then a new account needs an invitation code. Admins make codes under the account button.
5. To make someone an admin, set `admin` to true for them in the `profiles` table. Admins see reported songs under the account button, and can remove any Community song.

Uploaded music is private, unless its uploader shares it with the Community. Others see it in Browse, marked *Community*, and can report it if it shouldn't be shared.

The app keeps a copy of everything on the device, so practice works offline. Changes go to the database as soon as it is online again.

Paused features stay in the code and come back by switching them on in `js/features.js`: help with getting songs from MuseScore, and learning the chords of a recording by listening.

## Sounds

When Musia plays music, it sounds like a grand piano: recordings of the [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm (CC BY 3.0), every third key, in `sounds/piano/`. The upright and soft pianos are the same recordings, filtered. The electric piano is made by the app. Each song can have its own sound, chosen in its options.

## Musia Lab (for testing the listening)

`lab/` is a separate page, at https://binnik1409.github.io/Musia/lab/, for measuring how well Musia hears on different phones, computers, keyboards and rooms. It doesn't change the app; it only reads the keyboard profiles the app saved on the same device.

- **This device** shows what the browser does with the microphone (echo cancelling, automatic volume, sample rate, delay), how much work the listening takes, the room's noise and the notes heard.
- **Keyboard cable** (Chrome or Edge on a computer): logs exactly which keys are pressed, and can make the keyboard play the test pieces by itself.
- **Run a test** records a test piece in one of three ways: the keyboard plays it over the cable, you play it, or the device only records while another device makes the keyboard play.
- **Results** plays recordings from any device back through the current listening and scores them. `node tools/score.mjs <folder>` does the same on a computer.

Recordings are ordinary WAV files with an extra `mzia` chunk that holds what was played and heard (`lab/wav.js`). The test pieces are in `lab/scripts.js`.

## For developers

Plain HTML, CSS and JavaScript with no build step.

- `python tests/serve.py`, then open http://localhost:8123 (tests at `/tests/tests.html`)
- `js/library.js` holds the built-in pieces in a short text notation, described in `js/model.js`
- `tests/bench.html` measures the listening on simulated instruments, and Musia Lab on real ones; run it after changing `js/detector.js`, `js/instrument.js` or `js/lesson.js`
- `tests/songs.html` measures how well chords are found in made-up songs
- `tests/fake-mic.js` lets you try the app without a piano
- `songs.json`, the list of online songs, is made by `tools/make-songs.py`
- `js/features.js` switches finished parts on and off, such as the help with getting songs from MuseScore
- New files must be added to the list in `sw.js` to work offline

The online scores come from the [MuseTrainer library](https://github.com/musetrainer/library) and from selections of [PDMX](https://zenodo.org/records/15571083) (Long, Novack, Berg-Kirkpatrick and McAuley, CC BY 4.0) in [pd-score-corpus](https://github.com/GCraftsman/pd-score-corpus) and [magic-music-notes](https://github.com/owoswsoffical-debug/magic-music-notes). Only music by composers who died long ago and traditional songs is listed.

PDF files are opened with [PDF.js](https://github.com/mozilla/pdf.js) 4.10.38 by Mozilla, under the Apache License 2.0 (`lib/pdfjs/LICENSE`). The notes are read by our own code: `js/pdf-shapes.js` lists the shapes on a page, and `js/pdf-notes.js` makes music of them.

The music font is [Bravura](https://github.com/steinbergmedia/bravura) by Steinberg, under the SIL Open Font License (`fonts/OFL.txt`).
