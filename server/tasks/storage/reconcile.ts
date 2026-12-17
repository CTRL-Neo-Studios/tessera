import { defineTask } from 'nitro/task'
import { maintain, reconcile } from '../../storage/maintenance'

export default defineTask({
	meta: { name: 'storage:reconcile', description: 'Check accounting and a rolling batch of immutable revisions' },
	async run({ payload }) {
		return maintain('storage:reconcile', payload, reconcile)
	},
})
