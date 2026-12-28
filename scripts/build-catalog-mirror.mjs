#!/usr/bin/env node
// Builds a read-only compressed snapshot of the public Juice WRLD catalogue
// (`catalog-mirror.json.gz`) for Unreleased Glass outage fallback.
//
// Usage:
//   node scripts/build-catalog-mirror.mjs --out dist-mirror/catalog-mirror.json.gz
//   node scripts/build-catalog-mirror.mjs --out ... --base https://juicewrldapi.com/juicewrld

import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const DEFAULT_BASE = 'https://juicewrldapi.com/juicewrld'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const OMIT_BULK = 'groupbuy_info'

// Sanity floors so a partial/corrupted upstream response never replaces a good mirror.
export const MIN_SONGS = 1000
export const MIN_ERAS = 10
export const MIN_ALBUMS = 5
export const MIN_LYRICS = 1000
const MAX_PAGES = 40

async function fetchJson(url, timeoutMs = 45_000) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`)
  }
  return res.json()
}

// Always paginate by explicit page number (upstream `next` links can come back as http://).
async function fetchAllPages(base, path) {
  const results = []
  let totalCount = null
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `${base}${path}?page=${page}`
    const data = await fetchJson(url)
    if (Array.isArray(data)) return data
    const pageRows = Array.isArray(data?.results) ? data.results : []
    results.push(...pageRows)
    if (typeof data?.count === 'number') totalCount = data.count
    if (!data?.next || pageRows.length === 0) break
    if (totalCount !== null && results.length >= totalCount) break
  }
  return results
}

export function validateMirrorPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Mirror payload must be an object')
  }
  if (!Array.isArray(payload.songs) || payload.songs.length < MIN_SONGS) {
    throw new Error(`Expected at least ${MIN_SONGS} songs, got ${Array.isArray(payload.songs) ? payload.songs.length : 0}`)
  }
  if (!Array.isArray(payload.eras) || payload.eras.length < MIN_ERAS) {
    throw new Error(`Expected at least ${MIN_ERAS} eras, got ${Array.isArray(payload.eras) ? payload.eras.length : 0}`)
  }
  if (!Array.isArray(payload.albums) || payload.albums.length < MIN_ALBUMS) {
    throw new Error(`Expected at least ${MIN_ALBUMS} albums, got ${Array.isArray(payload.albums) ? payload.albums.length : 0}`)
  }
  if (!payload.stats || typeof payload.stats !== 'object' || Array.isArray(payload.stats)) {
    throw new Error('Mirror payload stats must be an object')
  }
  if (payload.versions !== undefined && !Array.isArray(payload.versions)) {
    throw new Error('Mirror payload versions must be an array when present')
  }
  // Verify at least one song has numeric id + name so we never publish garbage rows.
  const sample = payload.songs[0]
  if (!sample || typeof sample.id !== 'number' || typeof sample.name !== 'string') {
    throw new Error('First song row is missing numeric id or string name')
  }
  return true
}

export async function buildCatalogMirror({ base = DEFAULT_BASE, outPath }) {
  const cleanBase = base.replace(/\/+$/, '')
  const [fullSongs, eras, albums, versions, stats] = await Promise.all([
    fetchJson(`${cleanBase}/songs/?all=true&omit=${encodeURIComponent(OMIT_BULK)}`, 120_000),
    fetchAllPages(cleanBase, '/eras/'),
    fetchAllPages(cleanBase, '/albums/'),
    fetchJson(`${cleanBase}/versions/?all=true`, 60_000).catch(() => []),
    fetchJson(`${cleanBase}/stats/`, 45_000),
  ])
  // Lyrics are three quarters of the weight and rarely change: they travel in their own file.
  const rows = Array.isArray(fullSongs) ? fullSongs : []
  const songs = rows.map(({ lyrics: _plain, synced_lyrics: _synced, ...song }) => song)
  const lyrics = Object.fromEntries(rows.filter((song) => song.lyrics?.trim() || song.synced_lyrics?.trim())
    .sort((a, b) => a.id - b.id).map((song) => [song.id, [song.lyrics || null, song.synced_lyrics || null]]))
  const versionRows = Array.isArray(versions) ? versions : Array.isArray(versions?.results) ? versions.results : []

  const payload = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    source: cleanBase,
    counts: {
      songs: Array.isArray(songs) ? songs.length : 0,
      eras: Array.isArray(eras) ? eras.length : 0,
      albums: Array.isArray(albums) ? albums.length : 0,
      versions: versionRows.length,
    },
    songs,
    eras,
    albums,
    versions: versionRows,
    stats,
  }

  validateMirrorPayload(payload)
  if (Object.keys(lyrics).length < MIN_LYRICS) throw new Error(`Expected at least ${MIN_LYRICS} lyrics, got ${Object.keys(lyrics).length}`)

  const jsonBytes = Buffer.from(JSON.stringify(payload), 'utf8')
  const gzBytes = gzipSync(jsonBytes, { level: 9 })
  // No date inside: the same lyrics give the same bytes, so nobody downloads them twice.
  const lyricsBytes = gzipSync(JSON.stringify({ schemaVersion: 1, songs: lyrics }), { level: 9 })
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
  const sha256 = hash(gzBytes)

  if (outPath) {
    const absOut = resolve(outPath)
    mkdirSync(dirname(absOut), { recursive: true })
    const lyricsOut = resolve(dirname(absOut), 'catalog-lyrics.json.gz')
    for (const [file, bytes] of [[lyricsOut, lyricsBytes], [absOut, gzBytes]]) {
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      writeFileSync(tmp, bytes)
      renameSync(tmp, file)
    }

    const sumsPath = resolve(dirname(absOut), 'SHA256SUMS')
    const tmpSums = `${sumsPath}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmpSums, `${sha256}  ${basename(absOut)}\n${hash(lyricsBytes)}  ${basename(lyricsOut)}\n`, 'utf8')
    renameSync(tmpSums, sumsPath)
  }

  return {
    counts: { ...payload.counts, lyrics: Object.keys(lyrics).length },
    lyricsBytes: lyricsBytes.length,
    generatedAt: payload.generatedAt,
    rawBytes: jsonBytes.length,
    gzBytes: gzBytes.length,
    sha256,
  }
}

function parseArgs(argv) {
  let outPath = 'dist-mirror/catalog-mirror.json.gz'
  let base = DEFAULT_BASE
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) outPath = argv[++i]
    else if (argv[i] === '--base' && argv[i + 1]) base = argv[++i]
  }
  return { outPath, base }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  buildCatalogMirror(args)
    .then((summary) => {
      const rawMb = (summary.rawBytes / (1024 * 1024)).toFixed(2)
      const gzMb = (summary.gzBytes / (1024 * 1024)).toFixed(2)
      console.log(
        `Built catalog mirror: ${summary.counts.songs} songs, ${summary.counts.eras} eras, ${summary.counts.albums} albums, ${summary.counts.versions} versions, ${summary.counts.lyrics} lyrics in ${(summary.lyricsBytes / (1024 * 1024)).toFixed(2)} MB (${rawMb} MB raw -> ${gzMb} MB gz, sha256=${summary.sha256.slice(0, 12)}…) -> ${args.outPath}`,
      )
    })
    .catch((err) => {
      console.error('Catalog mirror build failed:', err?.message ?? err)
      process.exit(1)
    })
}
