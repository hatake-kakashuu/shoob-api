import { corsHeaders, getStats } from '../lib/proxy.js'

export default function handler(req, res) {
    if (req.method === 'OPTIONS') {
        return res.writeHead(204, corsHeaders).end()
    }
    return res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' })
        .end(JSON.stringify(getStats()))
}
