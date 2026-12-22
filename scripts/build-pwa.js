const { createHash } = require('node:crypto')
const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const Jimp = require('jimp-compact')

async function buildPwa(dir) {
  const icon = await Jimp.read(join(__dirname, '../assets/icon.png'))
  for (const size of [180, 192, 512]) {
    await icon
      .clone()
      .resize(size, size)
      .writeAsync(join(dir, `icon-${size}.png`))
  }

  const manifest = {
    name: 'Exercise Rep Counter',
    short_name: 'Rep Counter',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#09090b',
    theme_color: '#09090b',
    icons: [192, 512].map((size) => ({
      src: `/icon-${size}.png`,
      sizes: `${size}x${size}`,
      type: 'image/png',
      purpose: 'any maskable',
    })),
  }
  writeFileSync(
    join(dir, 'manifest.webmanifest'),
    JSON.stringify(manifest, null, 2),
  )

  const index = join(dir, 'index.html')
  const html = readFileSync(index, 'utf8').replace(
    /<title>.*?<\/title>/,
    `<title>${manifest.name}</title>
    <meta name="theme-color" content="${manifest.theme_color}" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/icon-180.png" />
    <link rel="icon" href="/icon-192.png" />
    <script>
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(console.error)
      }
    </script>`,
  )
  if (!html.includes('rel="manifest"'))
    throw new Error('Unexpected Expo HTML template')
  writeFileSync(index, html)

  const files = readdirSync(dir, { recursive: true })
    .filter(
      (file) =>
        /\.(html|webmanifest|png|js|css|mp3)$/.test(file) && file !== 'sw.js',
    )
    .sort()
  const worker = readFileSync(join(__dirname, 'service-worker.js'), 'utf8')
  const hash = createHash('sha256').update(worker)
  const urls = files.map((file) => {
    const url = '/' + file.replaceAll('\\', '/')
    hash.update(url).update(readFileSync(join(dir, file)))
    return url
  })
  const version = `rep-counter-${hash.digest('hex')}`
  writeFileSync(
    index,
    html.replace(
      '</head>',
      `<meta name="pwa-version" content="${version}" /></head>`,
    ),
  )
  const config = `const version = '${version}'\nconst files = ${JSON.stringify(urls)}\n`
  writeFileSync(join(dir, 'sw.js'), config + worker)
}

if (require.main === module) buildPwa('dist')
module.exports = buildPwa
