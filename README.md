# Musia

Piano practice for your phone. It shows the music as sheet music, falling bars or both, listens through the microphone, and only moves on when you play the right note. (The icon is a *fermata* 𝄐, the sign that tells a musician to hold until ready.)

It is a web app: no App Store, no developer account, no fee. All practice data and imported music stay on your phone, and sound is analysed on the phone and never sent anywhere.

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

- **Sessions** lists what you have practised, latest first. Opening a song picks up at the bar where you stopped, with the same choices.
- **Music** has the songs. The search box also finds about 1,900 free scores online. They are kept on the phone once you practise them.
- **Practices** has chords, scales, arpeggios, finger technique and note reading.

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

**Learn the chords by listening** makes a practice from a recording: play the song near the phone, or choose a sound file. Musia finds the beat and the major and minor chords. It doesn't write down the melody, and real songs won't come out perfectly.

**Upload a PDF or music file** takes `.pdf`, `.mid`, `.musicxml`, `.xml` and `.mxl`.

- **PDF:** Musia reads the notes from sheet music that was made on a computer. Bars it is unsure about are marked with “?”, and the original stays available under *PDF*. It doesn't understand everything: grace notes, ornaments, octave signs and first and second endings are left out or played as written. Scans and photos have no notes to read, so they can only be shown.
- **MusicXML** gives the best result. MIDI files don't contain note spelling or fingering, and sometimes not which hand plays what.

## The community library

Members can share songs with each other. It needs a [Supabase](https://supabase.com) project, and stays hidden until `js/community-config.js` names one:

1. In the project, open **Authentication → Sign In / Providers** and switch on **Allow anonymous sign-ins**. People join with an invitation code instead of an email address and password.
2. Open **SQL Editor**, paste [`supabase/setup.sql`](supabase/setup.sql) and choose **Run**. The result is the owner's own invitation code.
3. Put the project's URL and *publishable* key in `js/community-config.js`. Never use the secret key there.

To share a song, a member has to say why it is free to share. Others see it marked as *Community* and can report it. Admins invite people and remove songs.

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
