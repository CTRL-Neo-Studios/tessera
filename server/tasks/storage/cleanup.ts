import { defineTask } from 'nitro/task'
import { useRuntimeConfig } from 'nuxt/server'
import { cleanup } from '../../storage/cleanup'

export default defineTask({
	meta: { name: 'storage:cleanup', description: 'Release expired writes and reclaim eligible storage' },
	async run() {
		return { result: await cleanup(useRuntimeConfig().storage) }
	},
})
