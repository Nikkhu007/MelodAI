/**
 * YouTube Controller — LOCAL USE ONLY via yt-dlp
 * Features: smart search, audio piping with range support, URL caching
 */
const { exec } = require('child_process')
const { promisify } = require('util')
const fs = require('fs')
const path = require('path')
const execAsync = promisify(exec)

// Prefer the standalone binary downloaded by scripts/install-ytdlp.js during the
// build (Render's Node image has no Python); fall back to PATH for local dev.
const BUNDLED_YTDLP = path.join(__dirname, '..', 'bin', 'yt-dlp')
const YTDLP = fs.existsSync(BUNDLED_YTDLP) ? BUNDLED_YTDLP : 'yt-dlp'

// ── URL cache (5-hour TTL, YouTube CDN URLs expire ~6hrs) ───────────────────
const urlCache = new Map()

async function getCachedAudioUrl(videoId) {
  const cached = urlCache.get(videoId)
  if (cached && cached.expiry > Date.now()) return cached.url

  const cmd = `"${YTDLP}" --cookies ./cookies.txt "https://www.youtube.com/watch?v=${videoId}" --get-url -f 140`

  const { stdout } = await execAsync(cmd, { timeout: 25000 })

  const url = stdout.trim().split('\n')[0]

  if (!url) throw new Error('No audio URL returned')

  urlCache.set(videoId, {
    url,
    expiry: Date.now() + 5 * 60 * 60 * 1000
  })

  return url
}

function videoToSong(v) {
  return {
    _id:       `yt_${v.id}`,
    ytId:      v.id,
    title:     v.title || 'Unknown',
    artist:    v.uploader || v.channel || 'Unknown Artist',
    album:     'YouTube',
    duration:  v.duration || 0,
    audioUrl:  null,
    coverUrl:  v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
    genre:     'other',
    mood:      'chill',
    isYouTube: true,
    views:     v.view_count || 0,
    ytUrl:     `https://www.youtube.com/watch?v=${v.id}`,
  }
}

// ── Improved search: adds "official audio" suffix for better music results ──
exports.search = async (req, res) => {
  const { q, limit = 20, type = 'music' } = req.query
  if (!q?.trim()) return res.status(400).json({ success: false, message: 'Query required' })

  // Append context hint for better music results
  const query = type === 'music' ? `${q.trim()} official audio` : q.trim()

  const cmd = `"${YTDLP}" "ytsearch${parseInt(limit)}:${query}" --dump-json --flat-playlist --no-warnings --quiet`
  try {
    const { stdout } = await execAsync(cmd, { maxBuffer: 10 * 1024 * 1024, timeout: 35000 })
    const songs = stdout.trim().split('\n')
      .filter(Boolean)
      .map(line => { try { return videoToSong(JSON.parse(line)) } catch { return null } })
      .filter(Boolean)
    res.json({ success: true, songs })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message, hint: 'Is yt-dlp installed? Run: pip install yt-dlp' })
  }
}

/**
 * GET /api/youtube/stream/:videoId
 * Pipes audio through the backend so HTML5 <audio> can play it.
 * Supports HTTP Range requests for seeking.
 */
exports.stream = async (req, res) => {
  const { videoId } = req.params
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return res.status(400).json({ success: false, message: 'Invalid video ID' })
  }

  const tryStream = async (bust = false) => {
    if (bust) urlCache.delete(videoId)
    const audioUrl = await getCachedAudioUrl(videoId)
    const rangeHeader = req.headers['range']
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept': '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': 'https://www.youtube.com/',
      'Origin': 'https://www.youtube.com',
    }
    if (rangeHeader) headers['Range'] = rangeHeader
    return { audioUrl, headers, rangeHeader }
  }

  try {
    let { audioUrl, headers, rangeHeader } = await tryStream()
    let upstream = await fetch(audioUrl, { headers })

    // Retry with fresh URL if CDN rejects
    if (!upstream.ok && upstream.status !== 206) {
      const retry = await tryStream(true)
      upstream = await fetch(retry.audioUrl, { headers: retry.headers })
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(502).json({ success: false, message: 'Audio stream unavailable, try again' })
      }
    }

    // Forward headers
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/webm')
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Access-Control-Allow-Origin', '*')
    const cl = upstream.headers.get('content-length')
    const cr = upstream.headers.get('content-range')
    if (cl) res.setHeader('Content-Length', cl)
    if (cr) res.setHeader('Content-Range', cr)
    res.status(rangeHeader ? 206 : 200)

    // Pipe bytes
    const reader = upstream.body.getReader()
    const pump = () => reader.read().then(({ done, value }) => {
      if (done) { res.end(); return }
      if (!res.writableEnded) { res.write(Buffer.from(value)); pump() }
    }).catch(() => { if (!res.writableEnded) res.end() })
    pump()

    req.on('close', () => reader.cancel().catch(() => {}))
  } catch (err) {
    console.error('Stream error:', err.message)
    if (!res.headersSent) {
      const missing = /not found|ENOENT/i.test(err.message)
      const blocked = /Sign in to confirm|not a bot|cookies/i.test(err.message)
      res.status(missing || blocked ? 503 : 500).json({
        success: false,
        code: missing ? 'YTDLP_MISSING' : blocked ? 'YOUTUBE_BLOCKED' : 'STREAM_FAILED',
        message: missing
          ? 'Audio extraction is unavailable on this host (yt-dlp not installed).'
          : blocked
            ? 'YouTube refused the request from this server (bot check). Playback falls back to the in-browser player.'
            : 'Stream failed: ' + err.message,
      })
    }
  }
}

exports.trending = async (req, res) => {
  req.query.q = 'trending songs 2024'
  req.query.limit = 20
  req.query.type = 'none' // don't add "official audio" to trending query
  return exports.search(req, res)
}

exports.check = async (req, res) => {
  let file = null
  try {
    const stat = fs.statSync(YTDLP)
    file = { path: YTDLP, bytes: stat.size, mode: (stat.mode & 0o777).toString(8) }
  } catch {
    /* no bundled binary */
  }
  try {
    const { stdout } = await execAsync(`"${YTDLP}" --version`, { timeout: 15000 })
    res.json({ success: true, installed: true, version: stdout.trim(), binary: YTDLP, file })
  } catch (err) {
    res.json({
      success: false,
      installed: false,
      binary: YTDLP,
      file,
      message: String(err.message || err).slice(0, 300),
      stderr: String(err.stderr || '').slice(0, 300),
      install: { windows: 'pip install yt-dlp  OR  winget install yt-dlp', mac: 'brew install yt-dlp', linux: 'pip install yt-dlp' },
    })
  }
}

exports.getInfo = async (req, res) => {
  const { videoId } = req.params
  const cmd = `"${YTDLP}" "https://www.youtube.com/watch?v=${videoId}" --dump-json --no-playlist --no-warnings --quiet`
  try {
    const { stdout } = await execAsync(cmd, { timeout: 20000 })
    res.json({ success: true, song: videoToSong(JSON.parse(stdout)) })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
}
