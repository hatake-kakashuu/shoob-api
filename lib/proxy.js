import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import axios from 'axios'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { SocksProxyAgent } from 'socks-proxy-agent'

export const CDN = process.env.CDN || 'https://cdn.shoob.gg'
export const TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS) || 10000
export const PROXY_TIMEOUT_MS = Number(process.env.PROXY_TIMEOUT_MS) || 5000
export const SCAN_CONCURRENCY = Math.max(1, Number(process.env.SCAN_CONCURRENCY) || 120)
export const CACHE_TTL_MS = Math.max(0, Number(process.env.CACHE_TTL_MS ?? 60000))
export const CACHE_MAX_ITEMS = Math.max(1, Number(process.env.CACHE_MAX_ITEMS) || 50)
export const CACHE_MAX_BYTES = Math.max(1024 * 1024, Number(process.env.CACHE_MAX_BYTES) || 50 * 1024 * 1024)
export const DEFAULT_USE_PROXY = process.env.DEFAULT_PROXY !== 'false' && process.env.DEFAULT_PROXY !== '0'

const PROXY_FILE = process.env.PROXY_FILE || fileURLToPath(new URL('../proxies.txt', import.meta.url))
const ALLOWED_HOSTS = process.env.ALLOWED_HOSTS
    ? new Set(process.env.ALLOWED_HOSTS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))
    : null

const SOURCES = [
    ['http', 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt'],
    ['socks4', 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt'],
    ['socks5', 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt']
]

const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: 'image/avif,image/webp,image/apng,*/*;q=0.8'
}

export const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'X-Content-Type-Options': 'nosniff'
}

export const mime = (b) => {
    const h = b?.subarray(0, 4).toString('hex') || ''
    return h === '89504e47'
        ? 'image/png'
        : h.startsWith('ffd8ff')
            ? 'image/jpeg'
            : h === '47494638'
                ? 'image/gif'
                : h === '1a45dfa3'
                    ? 'video/webm'
                    : b?.subarray(4, 8).toString() === 'ftyp'
                        ? 'video/mp4'
                        : b?.subarray(8, 12).toString() === 'WEBP'
                            ? 'image/webp'
                            : null
}

const loadFile = () => {
    if (process.env.VERCEL) return []
    try {
        if (!fs.existsSync(PROXY_FILE)) return []
        return fs.readFileSync(PROXY_FILE, 'utf8')
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => s.includes('://') && !s.endsWith(':80'))
    } catch (e) {
        console.warn(`[WARN] Could not read proxy file: ${e.message}`)
        return []
    }
}

const saveFile = (set) => {
    if (process.env.VERCEL) return
    try {
        fs.writeFileSync(PROXY_FILE, [...set].join('\n') + (set.size ? '\n' : ''))
    } catch (e) {
        console.warn(`[WARN] Could not write proxy file: ${e.message}`)
    }
}

export const pool = new Set(loadFile())
export const cachedProxies = []
const fails = new Map()
const inflight = new Map()
let refreshing = null

// In-memory TTL buffer cache: url -> { buf, type, expiresAt, size }
const bufferCache = new Map()
let bufferCacheBytes = 0

const deleteCacheEntry = (key) => {
    const entry = bufferCache.get(key)
    if (!entry) return
    bufferCacheBytes = Math.max(0, bufferCacheBytes - entry.size)
    bufferCache.delete(key)
}

export const purgeExpiredBuffers = () => {
    const now = Date.now()
    for (const [key, entry] of bufferCache) {
        if (entry.expiresAt <= now) deleteCacheEntry(key)
    }
}

const setBuffered = (key, data) => {
    if (CACHE_TTL_MS <= 0) return
    purgeExpiredBuffers()
    const size = data.buf.length
    if (size > CACHE_MAX_BYTES) return
    if (bufferCache.has(key)) deleteCacheEntry(key)

    // Evict oldest entries if over count or memory budget
    while (bufferCache.size >= CACHE_MAX_ITEMS || bufferCacheBytes + size > CACHE_MAX_BYTES) {
        const oldestKey = bufferCache.keys().next().value
        if (oldestKey === undefined) break
        deleteCacheEntry(oldestKey)
    }

    bufferCache.set(key, {
        buf: data.buf,
        type: data.type,
        size,
        expiresAt: Date.now() + CACHE_TTL_MS
    })
    bufferCacheBytes += size

    // Schedule auto-deletion timer (unref so it never blocks process exit)
    const timer = setTimeout(() => {
        const current = bufferCache.get(key)
        if (current && current.expiresAt <= Date.now()) deleteCacheEntry(key)
    }, CACHE_TTL_MS)
    timer.unref?.()
}

const getBuffered = (key) => {
    const entry = bufferCache.get(key)
    if (!entry) return null
    if (entry.expiresAt <= Date.now()) {
        deleteCacheEntry(key)
        return null
    }
    return { buf: entry.buf, type: entry.type }
}

export const getStats = () => {
    purgeExpiredBuffers()
    return {
        status: 'ok',
        uptime: Math.floor(process.uptime()),
        runtime: process.env.VERCEL ? 'vercel' : 'node',
        defaultProxy: DEFAULT_USE_PROXY,
        cacheTtlMs: CACHE_TTL_MS,
        cachedBuffers: bufferCache.size,
        cachedBufferBytes: bufferCacheBytes,
        cachedProxies: cachedProxies.length,
        poolSize: pool.size
    }
}

export const validateTargetUrl = (raw) => {
    let parsed
    try {
        parsed = new URL(raw)
    } catch {
        return { error: 'Invalid URL' }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { error: 'Only http/https URLs are allowed' }
    }
    if (ALLOWED_HOSTS && !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
        return { error: 'Host not allowed' }
    }
    return { url: parsed.toString() }
}

const refreshProxies = () => refreshing || (refreshing = (async () => {
    const lists = await Promise.all(SOURCES.map(async ([proto, url]) => {
        const { data } = await axios.get(url, { timeout: 15000 }).catch(() => ({ data: '' }))
        return String(data)
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => s && !s.endsWith(':80'))
            .map((s) => s.includes('://') ? s : `${proto}://${s}`)
    }))
    pool.clear()
    for (const p of lists.flat()) pool.add(p)
    saveFile(pool)
    console.log(`Refreshed ${pool.size} proxies from TheSpeedX/PROXY-List`)
})().finally(() => { refreshing = null }))

const getVia = async (url, p) => {
    const agent = p.startsWith('socks')
        ? new SocksProxyAgent(p, { timeout: PROXY_TIMEOUT_MS })
        : new HttpsProxyAgent(p, { timeout: PROXY_TIMEOUT_MS })
    try {
        const r = await axios.get(url, {
            httpsAgent: agent,
            proxy: false,
            responseType: 'arraybuffer',
            headers,
            validateStatus: () => true,
            timeout: PROXY_TIMEOUT_MS,
            signal: AbortSignal.timeout(PROXY_TIMEOUT_MS)
        })
        const buf = Buffer.from(r.data)
        const type = mime(buf)
        if (r.status === 200 && type) return { buf, type }
        throw new Error(`HTTP ${r.status}`)
    } finally {
        agent.destroy()
    }
}

const fetchViaProxy = async (url) => {
    console.log(`[REQ] ${url} (cached=${cachedProxies.length}, pool=${pool.size})`)
    for (let i = 0; i < cachedProxies.length; i++) {
        const p = cachedProxies[i]
        try {
            const res = await getVia(url, p)
            fails.delete(p)
            console.log(`[CACHE HIT] ${p} -> ${res.type} (${res.buf.length}b)`)
            return res
        } catch (e) {
            const n = (fails.get(p) || 0) + 1
            if (n > 2) {
                console.log(`[CACHE DROP] ${p} (${e.message})`)
                fails.delete(p)
                pool.delete(p)
                cachedProxies.splice(i--, 1)
            } else {
                fails.set(p, n)
                console.log(`[CACHE FAIL ${n}/3] ${p} (${e.message})`)
            }
        }
    }
    if (!pool.size) await refreshProxies()
    const list = [...pool].sort(() => Math.random() - 0.5)
    let i = 0
    let hit = null
    let dropped = 0
    console.log(`[SCAN] scanning ${list.length} proxies...`)
    const work = async () => {
        while (!hit && i < list.length) {
            const p = list[i++]
            try {
                const res = await getVia(url, p)
                if (!hit) {
                    hit = res
                    if (!cachedProxies.includes(p)) cachedProxies.unshift(p)
                    if (cachedProxies.length > 20) cachedProxies.pop()
                    console.log(`[PASS] ${p} -> ${res.type} (${res.buf.length}b) after ${i} tried`)
                }
            } catch {
                pool.delete(p)
                dropped++
            }
        }
    }
    await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, work))
    if (dropped) {
        saveFile(pool)
        console.log(`[PRUNE] removed ${dropped} dead proxies (${pool.size} left)`)
    }
    if (!pool.size) await refreshProxies()
    if (!hit) throw new Error('No working proxy found')
    return hit
}

const getDirect = async (url) => {
    const r = await axios.get(url, {
        responseType: 'arraybuffer',
        headers,
        validateStatus: () => true,
        timeout: TIMEOUT_MS,
        signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const buf = Buffer.from(r.data)
    const type = mime(buf)
    if (r.status === 200 && type) {
        console.log(`[DIRECT] ${url} -> ${type} (${buf.length}b)`)
        return { buf, type }
    }
    throw new Error(`HTTP ${r.status}`)
}

export const getMediaBuffer = async (url, { useProxy = DEFAULT_USE_PROXY } = {}) => {
    const cached = getBuffered(url)
    if (cached) {
        return { ...cached, cacheStatus: 'HIT' }
    }

    const dedupKey = `${useProxy ? 'p' : 'd'}:${url}`
    if (inflight.has(dedupKey)) {
        const res = await inflight.get(dedupKey)
        return { ...res, cacheStatus: 'COALESCED' }
    }

    const job = (async () => {
        const res = await (useProxy ? fetchViaProxy(url) : getDirect(url))
        setBuffered(url, res)
        return res
    })().finally(() => inflight.delete(dedupKey))

    inflight.set(dedupKey, job)
    const res = await job
    return { ...res, cacheStatus: 'MISS' }
}

const safeFilename = (rawUrl, contentType) => {
    try {
        const parsed = new URL(rawUrl)
        const last = parsed.pathname.split('/').filter(Boolean).pop()
        if (last && /^[a-zA-Z0-9._-]+$/.test(last)) return last
    } catch { /* ignore */ }
    const ext = contentType.split('/')[1] || 'bin'
    return `media.${ext}`
}

export const handleMediaRequest = async (req, res, { overridePath = '' } = {}) => {
    if (req.method === 'OPTIONS') {
        return res.writeHead(204, corsHeaders).end()
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return res.writeHead(405, { ...corsHeaders, 'Content-Type': 'text/plain' }).end('Method Not Allowed')
    }

    const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    if (u.pathname === '/favicon.ico') return res.writeHead(204).end()

    if (u.pathname === '/health' || u.pathname === '/api/health') {
        return res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' })
            .end(JSON.stringify(getStats()))
    }

    const pathParam = overridePath || u.searchParams.get('path') || ''
    const proxyParam = u.searchParams.get('proxy')
    const useProxy = proxyParam === null
        ? DEFAULT_USE_PROXY
        : !(proxyParam === 'false' || proxyParam === '0')
    const forceDownload = u.searchParams.get('download') === '1' || u.searchParams.get('download') === 'true'

    const rawUrl = u.searchParams.get('url')
        || (pathParam ? `${CDN}${pathParam.startsWith('/') ? '' : '/'}${pathParam}` : '')
        || ((u.pathname !== '/' && u.pathname !== '/load' && u.pathname !== '/api/load') ? `${CDN}${u.pathname}${u.search}` : '')

    if (!rawUrl) {
        return res.writeHead(200, { ...corsHeaders, 'Content-Type': 'text/plain' })
            .end('Usage: /load?url=<image_url> | /load?url=<image_url>&download=1 | /?url=<image_url>&proxy=false | /images/cards/... | /health')
    }

    const checked = validateTargetUrl(rawUrl)
    if (checked.error) {
        return res.writeHead(400, { ...corsHeaders, 'Content-Type': 'text/plain' }).end(checked.error)
    }

    try {
        const { buf, type, cacheStatus } = await getMediaBuffer(checked.url, { useProxy })
        const responseHeaders = {
            ...corsHeaders,
            'Content-Type': type,
            'Content-Length': buf.length,
            'X-Buffer-Cache': cacheStatus,
            'Cache-Control': `public, max-age=${Math.max(1, Math.floor(CACHE_TTL_MS / 1000))}`
        }
        if (forceDownload) {
            responseHeaders['Content-Disposition'] = `attachment; filename="${safeFilename(checked.url, type)}"`
        } else {
            responseHeaders['Content-Disposition'] = 'inline'
        }
        res.writeHead(200, responseHeaders)
        return req.method === 'HEAD' ? res.end() : res.end(buf)
    } catch (e) {
        console.log(`[ERR] ${checked.url} -> ${e.message}`)
        return res.writeHead(502, { ...corsHeaders, 'Content-Type': 'text/plain' }).end(e.message)
    }
}
