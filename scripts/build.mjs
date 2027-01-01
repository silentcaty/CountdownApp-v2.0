import { build } from 'esbuild'
import { mkdir, readFile, writeFile, cp, copyFile } from 'node:fs/promises'
import sharp from 'sharp'

const web = 'build/web'
await mkdir(web, { recursive: true })
await cp('web/assets', web + '/assets', { recursive: true })
await cp('licenses', web + '/licenses', { recursive: true })
await copyFile('resources/clock.svg', web + '/assets/clock.svg')
await copyFile('node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  web + '/assets/manrope.woff2')
for (const file of ['index.html', 'style.css']) await copyFile('web/' + file, web + '/' + file)
await build({ entryPoints: ['web/src/app.ts'], bundle: true, minify: true, target: ['safari16', 'chrome105'],
  outfile: web + '/app.js', legalComments: 'inline', charset: 'utf8',
  define: { LEGAL: JSON.stringify((await Promise.all(['Manrope', 'Lucide', 'WebView2', 'Android', 'Kenney', 'Go', 'Apache-2.0'].map(async name =>
    name + '\n\n' + await readFile('licenses/' + name + '.txt', 'utf8')))).join('\n\n')) } })

// The second original WAV uses IEEE float. Standard PCM also works with Android MediaPlayer.
const wav = await readFile('web/assets/audio/2.wav')
if (wav.readInt16LE(20) === 3) {
  let pos = 12
  while (pos < wav.length && wav.toString('ascii', pos, pos + 4) !== 'data') {
    const len = wav.readUInt32LE(pos + 4)
    pos += 8 + len + (len % 2)
  }
  const length = wav.readUInt32LE(pos + 4) / 2
  const pcm = Buffer.alloc(44 + length)
  wav.copy(pcm, 0, 0, 36)
  pcm.writeUInt32LE(length + 36, 4)
  pcm.writeUInt16LE(1, 20)
  pcm.writeUInt32LE(wav.readUInt32LE(28) / 2, 28)
  pcm.writeUInt16LE(wav.readUInt16LE(32) / 2, 32)
  pcm.writeUInt16LE(16, 34)
  pcm.write('data', 36)
  pcm.writeUInt32LE(length, 40)
  for (let i = 0; i < length; i += 2) {
    const sample = wav.readFloatLE(pos + 8 + i * 2)
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), 44 + i)
  }
  await writeFile(web + '/assets/audio/2.wav', pcm)
}

// One SVG is the source of all launcher and tray icons.
const png = size => sharp('resources/clock.svg', { density: 180 }).resize(size, size).png().toBuffer()
const sizes = [16, 24, 32, 48, 64, 128, 256]
const icons = await Promise.all(sizes.map(png))
const header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
icons.forEach((icon, i) => {
  const p = 6 + i * 16
  header[p] = header[p + 1] = sizes[i] % 256
  header.writeUInt16LE(1, p + 4)
  header.writeUInt16LE(32, p + 6)
  header.writeUInt32LE(icon.length, p + 8)
  header.writeUInt32LE(offset, p + 12)
  offset += icon.length
})
await writeFile('build/clock.ico', Buffer.concat([header, ...icons]))
await mkdir('build/Countdown.iconset', { recursive: true })
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    await writeFile(`build/Countdown.iconset/icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`,
      await png(size * scale))
  }
}
await mkdir('build/res/drawable-nodpi', { recursive: true })
await writeFile('build/res/drawable-nodpi/clock.png', await png(256))
console.log('Countdown 3.1.0 · web assets and icons ready')
