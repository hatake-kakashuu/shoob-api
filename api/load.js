import { handleMediaRequest } from '../lib/proxy.js'

export default async function handler(req, res) {
    return handleMediaRequest(req, res)
}
