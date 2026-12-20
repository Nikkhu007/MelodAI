/**
 * youtubePlayer — thin wrapper around YouTube's IFrame player API.
 *
 * Why this exists: the backend's /api/youtube/stream endpoint shells out to
 * yt-dlp to pull audio, and YouTube refuses that request from a datacenter IP
 * ("Sign in to confirm you're not a bot"). The embedded player does not have
 * that problem because the audio is fetched by the listener's own browser, so
 * no media bytes ever pass through Render.
 *
 * The player lives in an off-screen div. The store polls it for position and
 * mirrors its state into the normal player UI.
 */

const API_SRC = 'https://www.youtube.com/iframe_api'
const YT_ID = /^[A-Za-z0-9_-]{11}$/

let apiPromise = null
let player = null
let host = null
let ready = false
let queued = null
let pollTimer = null
let handlers = {}

export const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }

export function youtubeIdOf(song) {
  if (!song) return null
  if (song.ytId && YT_ID.test(song.ytId)) return song.ytId
  const match = /\/api\/youtube\/stream\/([A-Za-z0-9_-]{11})/.exec(song.audioUrl || '')
  return match ? match[1] : null
}

function loadApi() {
  if (apiPromise) return apiPromise
  apiPromise = new Promise((resolve) => {
    if (window.YT && window.YT.Player) return resolve(window.YT)
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous()
      resolve(window.YT)
    }
    const tag = document.createElement('script')
    tag.src = API_SRC
    tag.async = true
    document.head.appendChild(tag)
  })
  return apiPromise
}

function mountPoint() {
  if (host && document.body.contains(host)) return host
  host = document.createElement('div')
  host.id = 'melodai-yt-host'
  // Off-screen but still rendered: YouTube pauses playback in display:none frames.
  host.style.cssText = 'position:fixed;width:320px;height:180px;left:-10000px;top:0;pointer-events:none;'
  document.body.appendChild(host)
  return host
}

function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(() => {
    if (!player || !ready) return
    try {
      const currentTime = player.getCurrentTime() || 0
      const duration = player.getDuration() || 0
      const loaded = player.getVideoLoadedFraction() || 0
      handlers.onProgress?.({ currentTime, duration, loaded })
    } catch {
      /* player not ready yet */
    }
  }, 500)
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

function createPlayer() {
  return new Promise((resolve) => {
    const inner = document.createElement('div')
    mountPoint().appendChild(inner)
    player = new window.YT.Player(inner, {
      width: '320',
      height: '180',
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        playsinline: 1,
        rel: 0,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          ready = true
          if (queued) { const id = queued; queued = null; start(id) }
          resolve(player)
        },
        onStateChange: (event) => {
          const state = event.data
          if (state === YT_STATE.PLAYING) { startPolling(); handlers.onPlaying?.() }
          else if (state === YT_STATE.PAUSED) { handlers.onPaused?.() }
          else if (state === YT_STATE.BUFFERING) { handlers.onBuffering?.() }
          else if (state === YT_STATE.ENDED) { stopPolling(); handlers.onEnded?.() }
        },
        onError: () => handlers.onError?.(),
      },
    })
  })
}

export async function initYouTubePlayer(nextHandlers = {}) {
  handlers = { ...handlers, ...nextHandlers }
  await loadApi()
  if (!player) await createPlayer()
  return player
}

function start(videoId) {
  player.loadVideoById(videoId)
  player.playVideo()
}

export async function ytPlay(videoId) {
  await loadApi()
  if (!player || !ready) { queued = videoId; if (!player) await createPlayer(); return }
  start(videoId)
}

export function ytPause() { if (player && ready) player.pauseVideo() }
export function ytResume() { if (player && ready) player.playVideo() }
export function ytSeek(seconds) { if (player && ready) player.seekTo(seconds, true) }
export function ytSetVolume(volume0to100) { if (player && ready) player.setVolume(volume0to100) }
export function ytSetRate(rate) { if (player && ready) player.setPlaybackRate(rate) }
export function ytIsReady() { return ready }

export function ytDestroy() {
  stopPolling()
  if (player) { try { player.destroy() } catch {} ; player = null; ready = false }
  if (host) { host.remove(); host = null }
}
