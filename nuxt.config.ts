// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
	modules: [
		'@nuxt/ui',
		'@type32/nuxt-ui-extras',
		'@nuxt/image',
		'@nuxtjs/i18n',
		'@type32/nuxt-cs-utils',
		'@nuxthub/core',
		'@type32/isometry-nuxt-auth',
		'@vueuse/nuxt',
		'nuxt-security',
		'motion-v/nuxt',
		'@nuxt/eslint'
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
			applyMigrationsDuringBuild: false,
			applyMigrationsDuringDev: false,
		},
		blob: true,
	},

	css: ['~/assets/css/main.css'],

	isometry: {
		administration: true,
	},

	auth: {
		redirects: { login: '/signin', logout: '/signin', sessionExpired: '/signin' },
		preserveRedirect: false,
		serverPluginSources: ['./server/passkey.ts'],
		clientPluginSources: ['./app/passkey.ts'],
	},

	routeRules: {
		'/': { headers: { 'cache-control': 'private, no-store' } },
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

	runtimeConfig: {
		public: {
			siteName: 'CTRL Tessera',
			siteUrl: '',
		},
	},

	compatibilityDate: '2026-06-05',
})
