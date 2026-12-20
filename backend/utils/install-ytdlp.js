/**
 * install-ytdlp — fetch the standalone yt-dlp binary during the build.
 *
 * Render's Node runtime has no Python, so `pip install yt-dlp` is not an
 * option and the Dockerfile (which does install it) is not used by the Node
 * service. yt-dlp_linux is a self-contained build; we drop it in backend/bin
 * and the YouTube controller prefers it over anything on PATH.
 *
 * Best effort on purpose: a failed download must not fail the deploy.
 */
const https = require('https')
const fs = require('fs')
const path = require('path')

const BIN_DIR = path.join(__dirname, '..', 'bin')
const DEST = path.join(BIN_DIR, 'yt-dlp')
const SOURCE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux'

function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('too many redirects'))
    const request = https.get(url, { headers: { 'User-Agent': 'melodai-build' } }, (res) => {
      const { statusCode, headers } = res
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        res.resume()
        const next = headers.location.startsWith('http')
          ? headers.location
          : new URL(headers.location, url).toString()
        return download(next, dest, redirects + 1).then(resolve, reject)
      }
      if (statusCode !== 200) {
        res.resume()
        return reject(new Error(`HTTP ${statusCode} from ${url}`))
      }
      const tmp = `${dest}.part`
      const out = fs.createWriteStream(tmp)
      res.pipe(out)
      out.on('finish', () => out.close(() => { fs.renameSync(tmp, dest); resolve() }))
      out.on('error', reject)
    })
    request.on('error', reject)
    request.setTimeout(120000, () => request.destroy(new Error('download timed out')))
  })
}

async function main() {
  if (fs.existsSync(DEST)) {
    console.log('[install-ytdlp] bin/yt-dlp already present, skipping')
    return
  }
  fs.mkdirSync(BIN_DIR, { recursive: true })
  console.log(`[install-ytdlp] downloading ${SOURCE}`)
  await download(SOURCE, DEST)
  fs.chmodSync(DEST, 0o755)
  const { size } = fs.statSync(DEST)
  console.log(`[install-ytdlp] installed bin/yt-dlp (${Math.round(size / 1024 / 1024)} MB)`)
}

main().catch((err) => {
  console.warn(`[install-ytdlp] skipped: ${err.message}`)
  process.exit(0)
})
