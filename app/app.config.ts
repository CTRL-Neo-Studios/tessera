export default defineAppConfig({
	ui: {
		colors: { primary: 'crimson', neutral: 'carbon' },
		// Same mono caption headings as the hand-built lists.
		table: {
			slots: {
				th: 'py-2.5 bg-muted/60 font-mono text-[.7rem]/normal font-medium uppercase tracking-[.06em] text-muted',
				td: 'py-3 text-default',
			},
		},
	},
})
