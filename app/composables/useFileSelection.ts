type Listing = { prefixes: string[], objects: { key: string, etag: string }[] }

export function useFileSelection(page: Ref<Listing | undefined>) {
	// A search result ending in '/' can be a literal object, not a folder.
	const entries = computed(() => {
		const rows = new Map<string, string | null>()
		for (const folder of page.value?.prefixes ?? []) rows.set(folder, null)
		for (const file of page.value?.objects ?? []) rows.set(file.key, file.etag)
		return rows
	})
	const checked = reactive(new Map<string, string | null>())
	let anchor = ''
	const selection = computed(() => {
		const files: { key: string, etag: string }[] = []
		const folders: string[] = []
		for (const [key, etag] of checked) {
			if (etag === null) folders.push(key)
			else files.push({ key, etag })
		}
		return { files, folders }
	})

	function clear() {
		checked.clear()
		anchor = ''
	}

	function toggleAll() {
		const all = checked.size === entries.value.size
		clear()
		if (!all) for (const [key, tag] of entries.value) checked.set(key, tag)
	}

	function toggle(key: string, event: MouseEvent) {
		if (event.shiftKey && anchor && entries.value.has(anchor)) {
			const keys = [...entries.value.keys()]
			const start = keys.indexOf(anchor)
			const end = keys.indexOf(key)
			for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
				const row = keys[i]!
				checked.set(row, entries.value.get(row)!)
			}
			return
		}
		if (checked.has(key)) checked.delete(key)
		else checked.set(key, entries.value.get(key)!)
		anchor = key
	}

	// A background refresh must never silently select a replacement revision.
	watch(entries, (rows) => {
		for (const [key, tag] of checked) if (rows.get(key) !== tag) checked.delete(key)
	})
	return { checked, selection, clear, toggle, toggleAll }
}
