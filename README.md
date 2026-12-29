# Piano Stage

Learn songs on a real MIDI piano, one small piece at a time.

![A lesson in Piano Stage](docs/lesson.png)

Piano Stage takes a MIDI file and turns it into lessons. It shows you two to four notes, says their names, and waits while you play them. Once they're clean you do them from memory, join them to what you already know, and move on when you're ready.

- **It waits for you.** Nothing moves until you play the right key.
- **3D hands** show which finger goes where, and a voice coach talks you through it.
- **Three versions of every song:** tune only, tune with bass, and full.
- **Your own songs:** drop in any MIDI file.
- **Free play** names the chords you hold, and there's a chord quiz.
- **Works offline.** Your progress stays on your computer.

![The song list](docs/home.png)

## Get it

Everything is on the [Releases page](https://github.com/kelvinwambua/PianoStage/releases/latest).

| File | Use it if |
| --- | --- |
| `Piano-Stage-Setup-x.y.z.exe` | You're on Windows and want it installed |
| `Piano-Stage-Portable-x.y.z.exe` | You're on Windows and don't want to install anything |
| `Piano-Stage-x.y.z.html` | You're on Mac or Linux: open it in Chrome or Edge |

The Windows files aren't code-signed, so SmartScreen may warn you the first time. Choose **More info**, then **Run anyway**.

## Connect your piano

Plug a keyboard into your computer with USB, turn it on, and open the app. It was made with a Yamaha PSR-E373 and should work with any class-compliant MIDI keyboard. The lessons fit 61 keys.

No piano nearby? Click the keys on screen, or use your computer keyboard: `A S D F G H J K L` are the white keys from middle C, and the row above has the black keys.

## Build it yourself

You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
git clone https://github.com/kelvinwambua/PianoStage
cd PianoStage
npm install
npm run build      # writes index.html, the whole app in one file
npm test
```

To run or package the desktop app:

```bash
cd app
npm install
npm start          # run it
npm run dist       # Windows installer and portable exe, in dist/release
```

### Build in your own songs

You can add songs inside the app at any time. To build them in instead, create `songs.mine.json` in the same format as [`songs/songs.json`](songs/songs.json) and run `npm run build:mine`. Git ignores that file. Each song can have these settings:

| Setting | Meaning |
| --- | --- |
| `right`, `left` | Which MIDI tracks each hand plays |
| `split` | Split the hands at this MIDI note instead |
| `key` | The key, if it's detected wrongly |
| `easy: "L"` | The tune is in the left hand |

## How it's put together

| Path | What it is |
| --- | --- |
| `src/page.html` | The interface and the lesson logic |
| `src/scene.js` | The 3D keyboard, falling notes and hands (three.js) |
| `src/engine.ts` | MIDI file to three levels, split into parts |
| `src/music/` | Music analysis: hands, melody, key, chords, fingering |
| `src/build.mjs` | Packs all of it into one HTML file |
| `app/` | The Windows app (Electron) |

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

The code is [MIT](LICENSE). The hand model (CC BY-SA 4.0, by Elena FF) and piano samples (CC BY 3.0, by Alexander Holm) keep their own licences: see [THIRD_PARTY.md](THIRD_PARTY.md).
