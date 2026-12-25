/**
 * YouTube search that does not depend on yt-dlp.
 *
 * Why this file exists: /api/youtube/search used to shell out to the bundled
 * yt-dlp binary. On Render's free instance that takes 9-35s per query and
 * sometimes fails outright (exec timeout, YouTube bot check), so the search
 * page sat on skeletons and then showed nothing at all. YouTube's own web
 * search endpoint answers the same query over plain HTTPS in a few hundred ms,
 * so that is the primary path now, with yt-dlp kept as a fallback.
 */

const { exec } = require('child_process')
const { promisify } = require('util')
const fs = require('fs')
const path = require('path')

const execAsync = promisify(exec)

// Same resolution order as youtubeController: bundled binary first, PATH second.
const BUNDLED_YTDLP = path.join(__dirname, '..', 'bin', 'yt-dlp')
const YTDLP = fs.existsSync(BUNDLED_YTDLP) ? BUNDLED_YTDLP : 'yt-dlp'

// Public web client key used by youtube.com itself (not a private credential).
const INNERTUBE_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8'
const INNERTUBE_CLIENT = {
  clientName: 'WEB',
  clientVersion: '2.20240726.00.00',
  hl: 'en',
  gl: 'IN',
}
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const CACHE_MS = 10 * 60 * 1000
const CACHE_MAX = 200
const cache = new Map()

function cached(key) {
  const hit = cache.get(key)
  if (!hit) return null
  if (hit.expiry < Date.now()) {
    cache.delete(key)
    return null
  }
  return hit.songs
}

function remember(key, songs) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value)
  cache.set(key, { songs, expiry: Date.now() + CACHE_MS })
  return songs
}

// ── response parsing helpers ────────────────────────────────────────────────
function textOf(node) {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (node.simpleText) return node.simpleText
  if (Array.isArray(node.runs)) return node.runs.map((r) => r.text || '').join('')
  return ''
}

function parseDuration(label) {
  if (!label) return 0
  const parts = String(label)
    .split(':')
    .map((n) => parseInt(n, 10))
    .filter((n) => !isNaN(n))
  if (!parts.length) return 0
  return parts.reduce((total, n) => total * 60 + n, 0)
}

function parseViews(label) {
  if (!label) return 0
  const match = /([\d.,]+)\s*([KMB])?/i.exec(String(label).replace(/\s*views?/i, ''))
  if (!match) return 0
  const value = parseFloat(match[1].replace(/,/g, ''))
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[String(match[2] || '').toUpperCase()] || 1
  return Math.round(value * mult)
}

// ── primary: YouTube web (InnerTube) search ────────────────────────────────
async function innertubeSearch(query, limit) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(
      `https://www.youtube.com/youtubei/v1/search?key=${INNERTUBE_KEY}&prettyPrint=false`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': UA,
          Origin: 'https://www.youtube.com',
          Referer: 'https://www.youtube.com/',
        },
        body: JSON.stringify({
          context: { client: INNERTUBE_CLIENT },
          query,
          params: 'EgIQAQ%3D%3D', // videos only, no channels or playlists
        }),
        signal: controller.signal,
      }
    )
    if (!res.ok) throw new Error(`youtubei HTTP ${res.status}`)
    const data = await res.json()
    return collectVideos(data, limit)
  } finally {
    clearTimeout(timer)
  }
}

function collectVideos(root, limit) {
  const out = []
  const stack = [root]
  while (stack.length && out.length < limit) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item)
      continue
    }
    const video = node.videoRenderer
    if (video) {
      if (video.videoId && video.lengthText) {
        out.push({
          id: video.videoId,
          title: textOf(video.title) || 'Unknown',
          uploader:
            textOf(video.ownerText) ||
            textOf(video.longBylineText) ||
            textOf(video.shortBylineText) ||
            'YouTube',
          duration: parseDuration(textOf(video.lengthText)),
          thumbnail:
            (video.thumbnail && video.thumbnail.thumbnails
              ? video.thumbnail.thumbnails[video.thumbnail.thumbnails.length - 1].url
              : null) || `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`,
          view_count: parseViews(textOf(video.viewCountText)),
        })
      }
      continue
    }
    for (const key in node) stack.push(node[key])
  }
  return out
}

// ── fallback: the bundled yt-dlp binary ────────────────────────────────────
async function ytdlpSearch(query, limit) {
  const cmd = `"${YTDLP}" "ytsearch${limit}:${query}" --dump-json --flat-playlist --no-warnings --quiet`
  const { stdout } = await execAsync(cmd, { maxBuffer: 10 * 1024 * 1024, timeout: 25000 })
  return stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

// ── shape the frontend expects ─────────────────────────────────────────────
function toSong(v) {
  return {
    _id: `yt_${v.id}`,
    ytId: v.id,
    title: v.title || 'Unknown',
    artist: v.uploader || v.channel || 'Unknown Artist',
    album: 'YouTube',
    duration: v.duration || 0,
    audioUrl: null,
    coverUrl: v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
    genre: 'other',
    mood: 'chill',
    isYouTube: true,
    views: v.view_count || 0,
    ytUrl: `https://www.youtube.com/watch?v=${v.id}`,
  }
}

exports.search = async (req, res) => {
  const { q, limit = 20, type = 'music' } = req.query
  if (!q || !q.trim()) {
    return res.status(400).json({ success: false, message: 'Query required' })
  }

  const query = type === 'music' ? `${q.trim()} official audio` : q.trim()
  const max = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 30)
  const key = `${query}|${max}`

  const cachedSongs = cached(key)
  if (cachedSongs) {
    return res.json({ success: true, songs: cachedSongs, source: 'cache' })
  }

  let videos = []
  let source = 'youtube'
  try {
    videos = await innertubeSearch(query, max)
  } catch (err) {
    console.error('YouTube search (web) failed:', err.message)
  }

  if (!videos.length) {
    source = 'yt-dlp'
    try {
      videos = await ytdlpSearch(query, max)
    } catch (err) {
      console.error('YouTube search (yt-dlp) failed:', err.message)
    }
  }

  if (!videos.length) {
    return res.status(502).json({
      success: false,
      message: 'YouTube search is unavailable right now. Try again in a moment.',
    })
  }

  const songs = remember(key, videos.map(toSong))
  res.json({ success: true, songs, source })
}

exports.trending = async (req, res) => {
  req.query.q = 'trending songs 2024'
  req.query.limit = 20
  req.query.type = 'none' // don't append "official audio" to the trending query
  return exports.search(req, res)
}
