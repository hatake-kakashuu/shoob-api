import http from 'node:http'
import { corsHeaders, DEFAULT_USE_PROXY, getStats, handleMediaRequest, pool } from './lib/proxy.js'

const PORT = Number(process.env.PORT) || 6767
const HOST = process.env.HOST || '0.0.0.0'

const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    if (u.pathname === '/health') {
        if (req.method === 'OPTIONS') return res.writeHead(204, corsHeaders).end()
        return res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' })
            .end(JSON.stringify(getStats()))
    }
    return handleMediaRequest(req, res)
})

server.listen(PORT, HOST, () => {
    console.log(`Running on http://${HOST}:${PORT} (${pool.size} proxies loaded, defaultProxy=${DEFAULT_USE_PROXY})`)
})

const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down...`)
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(1), 10000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
