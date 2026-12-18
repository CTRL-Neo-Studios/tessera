export function useCopyAction() {
	const toast = useToast()
	const { copy } = useClipboard({ legacy: true })
	return (label: string, value: string) => ({
		label: `Copy ${label}`, icon: 'i-lucide-copy',
		async onSelect() {
			try {
				await copy(value)
				toast.add({ title: `${label.charAt(0).toUpperCase()}${label.slice(1)} copied`, duration: 2000 })
			} catch {
				toast.add({ title: 'Clipboard unavailable', color: 'error' })
			}
		},
	})
}
