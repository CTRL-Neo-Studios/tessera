import { channel } from 'node:diagnostics_channel'
import { defineHandler } from 'nitro'

// Capture only in the test process, never echo signed headers to a client.
export default defineHandler(async ({ req, url }) => {
	channel('tessera:proxy').publish({
		raw: req.runtime?.node?.req.url,
		target: url.pathname + url.search,
		headers: Object.fromEntries(req.headers),
		body: Buffer.from(await req.arrayBuffer()),
	})
	return new Response(null)
})
