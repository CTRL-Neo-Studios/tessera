import { h } from 'vue'
import type { Column } from '@tanstack/vue-table'
import { UButton } from '#components'

// UTable only sets aria-sort on columns with an explicit enableSorting; the button toggles the direction.
export function sortable<T>(label: string) {
	return {
		enableSorting: true,
		header: ({ column }: { column: Column<T, unknown> }) => {
			const sorted = column.getIsSorted()
			return h(UButton, {
				label, color: 'neutral', variant: 'ghost', size: 'xs',
				trailingIcon: sorted === 'asc' ? 'i-lucide-arrow-up' : sorted === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up-down',
				class: '-mx-2 font-[inherit] text-[length:inherit] tracking-[inherit] uppercase text-current',
				onClick: () => column.toggleSorting(sorted === 'asc'),
			})
		},
	}
}
