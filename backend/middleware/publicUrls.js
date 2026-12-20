/**
 * publicUrls — rewrite local development media URLs in API responses.
 *
 * Songs were seeded with audioUrl pointing at http://localhost:5173/... so the
 * deployed player asked the visitor's own machine for the audio. Every JSON
 * response is walked and any localhost/127.0.0.1 URL is rewritten to the host
 * that actually served the request (melodai-1.onrender.com in production,
 * localhost:5173 behind the Vite proxy in development).
 *
 * Kept as middleware rather than a schema transform because most read paths use
 * .lean(), which skips mongoose toJSON transforms entirely.
 */

const LOCAL_URL = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(\/.*)$/i

function rewriteValue(value, base, seen) {
  if (typeof value === 'string') {
    const match = LOCAL_URL.exec(value)
    return match ? base + match[1] : value
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = rewriteValue(value[i], base, seen)
    return value
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) return value
    seen.add(value)
    for (const key of Object.keys(value)) value[key] = rewriteValue(value[key], base, seen)
    return value
  }
  return value
}

module.exports = function publicUrls(req, res, next) {
  const originalJson = res.json.bind(res)
  res.json = (body) => {
    try {
      rewriteValue(body, `${req.protocol}://${req.get('host')}`, new Set())
    } catch {
      /* never let a rewrite break a response */
    }
    return originalJson(body)
  }
  next()
}
