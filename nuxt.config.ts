// https://nuxt.com/docs/api/configuration/nuxt-config
const stream = {
	headers: { 'cache-control': 'private, no-store' },
	security: { requestSizeLimiter: false, xssValidator: false },
} as const

export default defineNuxtConfig({
	modules: [
		'@nuxt/ui',
		'@type32/nuxt-ui-extras',
		'@nuxt/image',
		'@nuxtjs/i18n',
		'@type32/nuxt-cs-utils',
		// NuxtHub embeds a resolved URL in the server bundle. Keep CLI migrations on their configured database.
		function runtimePostgres(_, nuxt) {
			const db = nuxt.options.hub && nuxt.options.hub.db
			if (!nuxt.options.dev && !nuxt.options._prepare && typeof db === 'object') db.connection = { ...db.connection, url: '' }
		},
		'@nuxthub/core',
		'@type32/isometry-nuxt-auth',
		'@vueuse/nuxt',
		'nuxt-security',
		'motion-v/nuxt',
		'@nuxt/eslint',
		'@pinia/nuxt',
		'@pinia/colada-nuxt'
	],

	devtools: {
		enabled: true
	},

	vite: {
		optimizeDeps: {
			include: [
				'zod',
				'@internationalized/date',
			]
		},
	},

	hub: {
		db: {
			dialect: 'postgresql',
			driver: 'postgres-js',
			// Unprepared parameterized queries cost an extra round trip each. Build with
			// TESSERA_DATABASE_PREPARE=false behind a transaction pooler without prepared statement support.
			connection: { prepare: process.env.TESSERA_DATABASE_PREPARE !== 'false' },
			applyMigrationsDuringBuild: false,
			applyMigrationsDuringDev: false,
		},
		// Initialize NuxtHub Blob from private runtime settings, not generated build-time options.
		blob: false,
	},

	css: ['~/assets/css/main.css'],

	isometry: {
		administration: true,
		permissions: ['buckets.create', 'allocations.manage'],
		policies: true,
	},

	auth: {
		redirects: { login: '/signin', logout: '/signin', sessionExpired: '/signin' },
		preserveRedirect: false,
		serverPluginSources: ['./server/passkey.ts'],
		clientPluginSources: ['./app/passkey.ts'],
	},

	routeRules: {
		'/api/v1/buckets/:id/object': stream,
		'/api/v1/buckets/:id/uploads/:uploadId/parts': stream,
		'/': { headers: { 'cache-control': 'private, no-store' } },
		'/buckets': { headers: { 'cache-control': 'private, no-store' } },
		'/account': { headers: { 'cache-control': 'private, no-store' } },
		'/settings': { headers: { 'cache-control': 'private, no-store' } },
		'/settings/**': { headers: { 'cache-control': 'private, no-store' } },
		'/members': { headers: { 'cache-control': 'private, no-store' } },
		'/storage': { headers: { 'cache-control': 'private, no-store' } },
		'/files/**': { headers: { 'cache-control': 'private, no-store' } },
		'/allocations': { headers: { 'cache-control': 'private, no-store' } },
		'/signin': { headers: { 'cache-control': 'private, no-store' } },
	},

	security: {
		headers: {
			contentSecurityPolicy: {
				'img-src': ["'self'", 'data:', 'https:', 'blob:'],
			},
			crossOriginEmbedderPolicy: false, // TODO: Find a better solution than disabling this security measure.
		},
		rateLimiter: {
			interval: 100000,
		}
	},

	image: {
		domains: [],
		provider: 'none', // or configure ipx with a custom fetchAdapter
	},

	nitro: {
		experimental: { tasks: true },
		scheduledTasks: {
			'*/10 * * * *': ['storage:cleanup'],
			'5 * * * *': ['storage:reconcile'],
		},
	},

	runtimeConfig: {
		s3: {
			region: 'us-east-1',
			origin: '',
			encryptionKeys: '',
			corsOrigins: '',
		},
		storage: {
			scheduled: false,
			endpoint: '',
			region: '',
			bucket: '',
			prefix: 'tessera/',
			accessKeyId: '',
			secretAccessKey: '',
		},
		public: {
			siteName: 'CTRL Tessera',
			siteUrl: '',
		},
	},

	compatibilityDate: '2026-06-05',
})
