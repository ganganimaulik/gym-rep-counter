const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const buildPwa = require('../scripts/build-pwa')

test('the offline cache tracks changes to the exported app and excludes build metadata', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rep-counter-'))
  try {
    const build = async (source) => {
      writeFileSync(join(dir, 'index.html'), '<head><title>Expo</title></head>')
      writeFileSync(join(dir, 'app.js'), source)
      writeFileSync(join(dir, 'metadata.json'), '{}')
      await buildPwa(dir)
      return readFileSync(join(dir, 'sw.js'), 'utf8')
    }
    const first = await build('v1')
    const version = readFileSync(join(dir, 'index.html'), 'utf8').match(
      /name="pwa-version" content="(rep-counter-[a-f0-9]+)"/,
    )[1]
    expect(first).toContain(`const version = '${version}'`)
    expect(first).toContain('/app.js')
    expect(first).not.toContain('metadata.json')
    expect(await build('v1')).toBe(first)
    expect(await build('v2')).not.toBe(first)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 15000)
