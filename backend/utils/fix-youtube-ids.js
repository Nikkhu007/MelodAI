/**
 * MelodAI — repair dead / wrong YouTube IDs on songs already in the database.
 *
 * seed.js only runs on a fresh database. This script applies the same fixes to
 * the live songs collection: for each entry below it finds the song by
 * title + artist, rewrites the video id inside audioUrl, and reports what it
 * changed. Safe to re-run: a song whose audioUrl already holds the new id is
 * skipped.
 *
 * Run: node utils/fix-youtube-ids.js [--dry]
 */
require('dotenv').config()
const connectDB = require('../config/db')
const Song      = require('../models/Song')

// title, artist, deadId, liveId
const FIXES = [
  // ── dead uploads (oEmbed 404) ──────────────────────────────────────────
  ['Tum Hi Ho',          'Arijit Singh',        'IJq0aryzmTQ', 'WWZxDA81JFk'],
  ['Raataan Lambiyan',   'Jubin Nautiyal',      'oFDvXOuMKfA', 'gvyUuxdRdR4'],
  ['Channa Mereya',      'Arijit Singh',        'zbEdS9tJaOM', '284Ov7ysmfA'],
  ['Agar Tum Saath Ho',  'Arijit Singh',        'ol5oFSmYT7U', 'sK7riqg2mr4'],
  ['Apna Bana Le',       'Arijit Singh',        'qniNKdGCaG0', 'ElZfdU54Cp8'],
  ['Badtameez Dil',      'Benny Dayal',         'II2EO3DBCOc', 'II2EO3Nw4m0'],
  ['Kar Gayi Chull',     'Badshah',             'yFAHvmOBGlI', '-sWXx1mbgtU'],
  ['Zinda',              'Siddharth Mahadevan', 'Fx_G0f9QkS4', 'fP6MNznzVcQ'],
  ['Iktara',             'Kavita Seth',         'oLp4mWBMnpA', 'fSS_R91Nimw'],
  ['Tere Naal',          'Tulsi Kumar',         'nSaKMQM_WOM', 'UY15igCWc2U'],
  ['Balam Pichkari',     'Vishal Dadlani',      '1dSnDMgFFGQ', '0WtRNGubWGA'],
  ['Brown Munde',        'AP Dhillon',          'IgnfGCHAznI', 'VNs_cCtdbPc'],
  ['Excuses',            'AP Dhillon',          'yJoxMaHmwJM', 'vX2cDW8LUWk'],
  ['Softly',             'Karan Aujla',         'yFjPCEMxEW0', 'cWMxCE2HTag'],
  ['GOAT',               'Diljit Dosanjh',      'IgnfGCHAznI', 'cl0a3i2wFcc'],
  ['52 Gaj Ka Daman',    'Renuka Panwar',       'RCuKFbhKt6s', 'CZt-rVn2BJs'],
  ['Stay',               'Justin Bieber',       'oxzOnPPCOhQ', 'kTJczUoc26U'],
  ['Starboy',            'The Weeknd',          'CvBfHwUxHIY', '34Na4j8AVgA'],
  ['Peaches',            'Justin Bieber',       'tQ0yjYMFYko', 'tQ0yjYUFKAE'],
  // ── id pointed at a different song ─────────────────────────────────────
  ['Despacito',          'Luis Fonsi',          'ktvTqknDobU', 'kJQP7kiw5Fk'],
  ['Pal',                'Arijit Singh',        'BddP6PYo2gs', 'aDFEb_W2t1Y'],
  ['Lover',              'Diljit Dosanjh',      'BddP6PYo2gs', 'mH_LFkWxpI0'],
]

const YT_SEGMENT = /(\/api\/youtube\/stream\/)[A-Za-z0-9_-]{11}/

async function main() {
  const dry = process.argv.includes('--dry')
  await connectDB()

  let changed = 0, already = 0, missing = 0

  for (const [title, artist, deadId, liveId] of FIXES) {
    const song = await Song.findOne({ title, artist })
    if (!song) { console.log(`✗ not in db: ${title} — ${artist}`); missing++; continue }

    const current = song.audioUrl || ''
    if (current.includes(liveId)) { console.log(`= already fixed: ${title}`); already++; continue }
    if (!current.includes(deadId)) {
      console.log(`? ${title}: audioUrl has neither id (${current}) — skipped`)
      missing++
      continue
    }

    const next = YT_SEGMENT.test(current)
      ? current.replace(YT_SEGMENT, `$1${liveId}`)
      : `https://melodai-1.onrender.com/api/youtube/stream/${liveId}`

    console.log(`${dry ? '[dry] ' : ''}${title} — ${artist}: ${deadId} → ${liveId}`)
    if (!dry) await Song.updateOne({ _id: song._id }, { audioUrl: next })
    changed++
  }

  console.log(`\n${dry ? 'Would change' : 'Changed'} ${changed}, already ok ${already}, unresolved ${missing}`)
  process.exit(0)
}

main().catch(err => { console.error('❌', err.message); process.exit(1) })
