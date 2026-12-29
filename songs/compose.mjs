// Writes the bundled starter songs as MIDI files: node songs/compose.mjs
// Every tune is in the public domain; these simple arrangements were made for Piano Stage.
// "C4:1" is a note and its length in beats, "C3+G3:2" a chord, "r:1" a rest.
import { writeFileSync } from 'node:fs'
import midi from '@tonejs/midi'

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const num = s => { const [, l, a, o] = /^([A-G])(#|b)?(\d)$/.exec(s); return PC[l] + (a === '#' ? 1 : a === 'b' ? -1 : 0) + 12 * (+o + 1) }

const odeA = 'E4:1 E4:1 F4:1 G4:1 G4:1 F4:1 E4:1 D4:1 C4:1 C4:1 D4:1 E4:1 ', odeEnd = 'D4:1.5 C4:.5 C4:2 '
const odeBass = 'C3+G3:4 G2+D3:4 C3+G3:4 '
const twA = 'C4:1 C4:1 G4:1 G4:1 A4:1 A4:1 G4:2 F4:1 F4:1 E4:1 E4:1 D4:1 D4:1 C4:2 ', twB = 'G4:1 G4:1 F4:1 F4:1 E4:1 E4:1 D4:2 '
const twBassA = 'C3:4 F3:2 C3:2 F3:2 C3:2 G2:2 C3:2 ', twBassB = 'C3:2 F3:2 C3:2 G2:2 '
// Für Elise is written here in 3/4 with eighth notes, twice as long as in the score.
const elise = 'E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 A4:1 r:.5 C4:.5 E4:.5 A4:.5 B4:1 r:.5 '
const eliseR = elise + 'E4:.5 G#4:.5 B4:.5 C5:1 r:.5 E4:.5 E5:.5 D#5:.5 ' + elise + 'E4:.5 C5:.5 B4:.5 '
const eliseL = 'r:3 A2:.5 E3:.5 A3:.5 r:1.5 E2:.5 E3:.5 G#3:.5 r:1.5 A2:.5 E3:.5 A3:.5 r:1.5 '
const eliseL2 = 'r:3 A2:.5 E3:.5 A3:.5 r:1.5 E2:.5 E3:.5 G#3:.5 r:1.5 '
const prelude = ['C4 E4 G4 C5 E5', 'C4 D4 A4 D5 F5', 'B3 D4 G4 D5 F5', 'C4 E4 G4 C5 E5', 'C4 E4 A4 E5 A5', 'C4 D4 F#4 A4 D5', 'B3 D4 G4 D5 G5', 'B3 C4 E4 G4 C5', 'A3 C4 E4 G4 C5', 'D3 A3 D4 F#4 C5', 'G3 B3 D4 G4 B4'].map(b => b.split(' '))
const twice = s => s + s

const SONGS = [
  ['Ode to Joy', 100, 4,
    odeA + 'E4:1.5 D4:.5 D4:2 ' + odeA + odeEnd + 'D4:1 D4:1 E4:1 C4:1 D4:1 E4:.5 F4:.5 E4:1 C4:1 D4:1 E4:.5 F4:.5 E4:1 D4:1 C4:1 D4:1 G3:2 ' + odeA + odeEnd,
    odeBass + 'G2+D3:4 ' + odeBass + 'G2+D3:2 C3+G3:2 ' + twice('G2+D3:2 C3+G3:2 ') + 'G2+D3:4 G2+D3:4 ' + odeBass + 'G2+D3:2 C3+G3:2'],
  ['Twinkle Twinkle Little Star', 96, 4, twA + twB + twB + twA, twBassA + twBassB + twBassB + twBassA],
  ['When the Saints Go Marching In', 120, 4,
    twice('r:1 C4:1 E4:1 F4:1 G4:4 ') + 'r:1 C4:1 E4:1 F4:1 G4:2 E4:2 C4:2 E4:2 D4:4 r:1 E4:1 E4:1 D4:1 C4:3 C4:1 E4:2 G4:2 G4:1 F4:3 r:2 E4:1 F4:1 G4:2 E4:2 C4:2 D4:2 C4:4',
    'r:4 C3+G3:4 r:4 C3+G3:4 r:4 C3+G3:4 C3+G3:4 G2+D3:4 G2+D3:4 C3+G3:4 C3+G3:4 F2+C3:4 F2+C3:4 C3+G3:4 G2+D3:4 C3+G3:4'],
  ['Prelude in C (opening)', 66, 4,
    prelude.map(b => twice(`r:.5 ${twice(b.slice(2).map(n => n + ':.25').join(' ') + ' ')}`)).join('') + 'G4+B4:4',
    prelude.map(([a, b]) => twice(`${a}:.25 ${b}:1.75 `)).join('') + 'G3+D4:4'],
  ['Für Elise (opening)', 132, 3, 'r:2 E5:.5 D#5:.5 ' + eliseR + 'A4:1 r:1 E5:.5 D#5:.5 ' + eliseR + 'A4:3', 'r:3 ' + eliseL + eliseL2 + 'A2:.5 E3:.5 A3:.5 r:1.5 ' + eliseL + eliseL2 + 'A2:.5 E3:.5 A3:2'],
]
for (const [title, bpm, beats, right, left] of SONGS) {
  const m = new midi.Midi()
  m.header.setTempo(bpm); m.header.timeSignatures.push({ ticks: 0, timeSignature: [beats, 4] }); m.header.update()
  const ends = [['Right hand', right], ['Left hand', left]].map(([name, line], channel) => {
    const t = m.addTrack(); t.name = name; t.channel = channel
    let at = 0
    for (const tok of line.trim().split(/\s+/)) {
      const [names, len] = tok.split(':')
      if (names !== 'r') for (const n of names.split('+')) t.addNote({ midi: num(n), ticks: Math.round(at * m.header.ppq), durationTicks: Math.round(+len * m.header.ppq * .95), velocity: channel ? .5 : .72 })
      at += +len
    }
    return at
  })
  if (ends[0] !== ends[1] || ends[0] % beats) throw Error(`${title}: hands are ${ends} beats long`)
  writeFileSync(new URL(`./${title.normalize('NFD').replace(/[^\w ()]/g, '')}.mid`, import.meta.url), m.toArray())
  console.log(title, ends[0] / beats, 'bars')
}
