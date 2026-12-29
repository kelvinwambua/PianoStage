# Contributing

**Found a bug?** Open an issue. Say which keyboard you have and whether you use the Windows app or the HTML file. If a song comes out wrong, say where the MIDI file came from.

**Changing something?**

1. Edit the files in `src/`, not the built `index.html`.
2. Run `npm run build` and `npm test`.
3. Try a lesson, then open a pull request that says what changed and why.

**Adding a song?** Only public-domain tunes, in an arrangement you made yourself. Most MIDI files online are of copyrighted songs, so they can't go in this repository. Add yours to `songs/compose.mjs` and `songs/songs.json`, then run `npm run compose`.

**Design rule:** Piano Stage is for beginners. Keep one obvious button on screen and never move on to new notes without being asked.

## Making a release

Push a version tag. GitHub Actions tests it, builds it and publishes the release:

```bash
git tag v1.0.1
git push origin v1.0.1
```
