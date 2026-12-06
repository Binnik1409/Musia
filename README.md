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

- **My sessions** lists what you have practised, latest first. **Continue** picks up at the bar where you stopped, with the same choices.
- **Music** has the songs, with a search box.
- **Practices** has chords, scales, arpeggios, finger technique and note reading.

For every song you choose the hands (left, right or both), the notes (all, only chords, or single notes) and what to see (sheet music, falling bars or both).

## Getting good listening results

- Use a plain piano sound, without reverb, layers or rhythm backing. Electric piano sounds are recognised less well.
- Put the phone near the piano's speakers. Headphones in the piano mean the phone hears nothing.
- Try **Mic check** first and adjust the sensitivity there.
- If a chord isn't accepted, play it again; all its notes must be heard within two seconds. **Skip note** gets you past anything that won't register.

## Add your own music

**Music → Add music file** takes `.mid`, `.musicxml`, `.xml` and `.mxl`. MusicXML gives the best sheet music, because MIDI files don't contain note spelling or fingering, and sometimes not which hand plays what.

## For developers

Plain HTML, CSS and JavaScript with no build step.

- `python tests/serve.py`, then open http://localhost:8123 (tests at `/tests/tests.html`)
- `js/library.js` holds the built-in pieces in a short text notation, described in `js/model.js`
- New files must be added to the list in `sw.js` to work offline

The music font is [Bravura](https://github.com/steinbergmedia/bravura) by Steinberg, under the SIL Open Font License (`fonts/OFL.txt`).
