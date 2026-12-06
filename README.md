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

Drag the music to look around. It goes back to your place after a moment, unless you press and hold a note: then you carry on from there.

## Getting good listening results

- Use a sound without much reverb and without rhythm backing.
- Put the phone near the piano's speakers. Headphones in the piano mean the phone hears nothing.
- **My keyboard** also shows the notes it hears, so you can check them.
- Open **My keyboard** and tune Musia to your piano. It shows you which keys to press and learns the sound, the pitch, how loud you play and how your chords come through. If your keyboard has several piano sounds, tune each one and choose the one you are playing.
- If a chord isn't accepted, play it again; all its notes must be heard within two seconds. **Skip note** gets you past anything that won't register.

## Add your own music

Search for a song under **Music** and tap **Find on MuseScore** to get it from there with your own account. Musia waits with the next step while you download it.

**Learn the chords by listening** makes a practice from a recording: play the song near the phone, or choose a sound file. Musia finds the beat and the major and minor chords. It doesn't write down the melody, and real songs won't come out perfectly.

**Music → Add music file** takes `.mid`, `.musicxml`, `.xml` and `.mxl`. MusicXML gives the best sheet music, because MIDI files don't contain note spelling or fingering, and sometimes not which hand plays what.

## For developers

Plain HTML, CSS and JavaScript with no build step.

- `python tests/serve.py`, then open http://localhost:8123 (tests at `/tests/tests.html`)
- `js/library.js` holds the built-in pieces in a short text notation, described in `js/model.js`
- `tests/bench.html` measures the listening on simulated instruments; run it after changing `js/detector.js`, `js/instrument.js` or `js/lesson.js`
- `tests/songs.html` measures how well chords are found in made-up songs
- `tests/fake-mic.js` lets you try the app without a piano
- `songs.json`, the list of online songs, is made by `tools/make-songs.py`
- New files must be added to the list in `sw.js` to work offline

The online scores come from the [MuseTrainer library](https://github.com/musetrainer/library) and from selections of [PDMX](https://zenodo.org/records/15571083) (Long, Novack, Berg-Kirkpatrick and McAuley, CC BY 4.0) in [pd-score-corpus](https://github.com/GCraftsman/pd-score-corpus) and [magic-music-notes](https://github.com/owoswsoffical-debug/magic-music-notes). Only music by composers who died long ago and traditional songs is listed.

The music font is [Bravura](https://github.com/steinbergmedia/bravura) by Steinberg, under the SIL Open Font License (`fonts/OFL.txt`).
