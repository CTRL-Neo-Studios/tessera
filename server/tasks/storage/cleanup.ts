import { defineTask } from 'nitro/task'
import { cleanup } from '../../storage/cleanup'
import { maintain } from '../../storage/maintenance'

export default defineTask({
	meta: { name: 'storage:cleanup', description: 'Release expired writes and reclaim eligible storage' },
	async run({ payload }) {
		return maintain('storage:cleanup', payload, cleanup)
	},
})
