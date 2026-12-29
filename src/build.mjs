// Builds the whole app into one self-contained index.html.
//   npm run build        the public songs listed in songs/songs.json
//   npm run build:mine   your own list in songs.mine.json (git-ignored, same format)
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { rolldown } from 'rolldown'
import midi from '@tonejs/midi'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const config = path.join(root, process.argv.includes('--mine') ? 'songs.mine.json' : 'songs/songs.json')
if (!existsSync(config)) { console.error(`Missing ${path.relative(root, config)}. See "Build in your own songs" in the README.`); process.exit(1) }

const text = f => readFileSync(path.join(here, f), 'utf8')
async function bundle(input, name, esmFile) {
  const b = await rolldown({ input: path.join(here, input), logLevel: 'silent' })
  if (esmFile) await b.write({ file: esmFile, format: 'esm' })
  const { code } = (await b.generate({ format: 'iife', name, minify: true })).output[0]
  await b.close()
  return code
}
const tmp = path.join(here, 'engine.tmp.mjs')
const engine = await bundle('engine.ts', 'Engine', tmp), stage = await bundle('scene.js', 'Stage3D')
const { build } = await import(pathToFileURL(tmp))
rmSync(tmp)

const lib = []
function add(title, artist, file, cfg = {}, pack = false) {
  const bytes = new Uint8Array(readFileSync(file))
  if (cfg.rightName) {   // find tracks by name so empty tracks can't shift the numbering
    const { tracks } = new midi.Midi(bytes), at = s => tracks.findIndex(t => t.name.startsWith(s) && t.notes.length)
    cfg = { ...cfg, right: [at(cfg.rightName)], left: [at(cfg.leftName)] }
  }
  const s = build(bytes, cfg), p = s.levels
  if (cfg.key) s.key = cfg.key   // when the key detector guesses wrong
  if (cfg.simple) p.medium = p.full   // bass is already simplified by hand
  if (cfg.tuneFrom) { const o = lib.find(x => x.title === cfg.tuneFrom).levels; p.easy = o.easy; p.medium = o.medium }   // borrow a cleaner tune from another version
  lib.push({ id: (pack ? 'pack:' : '') + title, title, artist, pack, ...s })
  console.log(title.padEnd(34), s.bpm + 'bpm', s.key.padEnd(9), ['easy', 'medium', 'full'].map(k => `${k}: ${p[k].notes.length} notes/${p[k].parts.length} parts`).join(' | '))
}
const { songs, chordPack } = JSON.parse(readFileSync(config, 'utf8'))
for (const { title, artist, file, ...cfg } of songs) add(title, artist, path.resolve(root, file), cfg)
if (chordPack) {   // a folder of chord progressions, listed separately under the songs
  const dir = path.resolve(root, chordPack)
  for (const f of readdirSync(dir, { recursive: true }).map(String).filter(f => /\.mid$/i.test(f) && !/__MACOSX|[\\/]\._/.test(f)).sort()) {
    const [, pack, name] = /MP (.+?)-(.+)\.mid$/i.exec(path.basename(f)) ?? [, 'Chords', path.basename(f)]
    try { add(name.replace(/_/g, ' ').trim(), pack, path.join(dir, f), {}, true) } catch (e) { console.log('SKIPPED', f, e.message) }
  }
}

const safe = s => s.replace(/<\/(script)/gi, '<\\/$1')
const html = text('page.html')
  .replace('/*ENGINE*/', () => safe(engine)).replace('/*STAGE*/', () => safe(stage))
  .replace("/*HAND*/''", () => JSON.stringify(readFileSync(path.join(here, 'hand/hand.glb')).toString('base64'))).replace('/*JOINTS*/{}', () => text('hand/joints.json'))
  .replace('/*LIBRARY*/[]', () => safe(JSON.stringify(lib)))
  .replace('/*VOICE*/{}', () => text('audio/voice.json')).replace('/*PIANO*/{}', () => text('audio/piano.json'))
writeFileSync(path.join(root, 'index.html'), html)
copyFileSync(path.join(root, 'index.html'), path.join(root, 'app/index.html'))
console.log('songs', lib.length, 'size', Math.round(html.length / 1024) + 'KB')
