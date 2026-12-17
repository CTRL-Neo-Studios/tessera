import tessera from '../../nuxt.config'

// Exercise Tessera's HTTP middleware without starting its database, UI or auth providers.
const upload = { security: { requestSizeLimiter: false as const } }

export default defineNuxtConfig({
	compatibilityDate: tessera.compatibilityDate,
	modules: ['nuxt-security'],
	security: tessera.security,
	ssr: false,
	nitro: { preset: 'node-middleware' },
	routeRules: {
		'/api/v1/s3/**': upload,
		'/tessera-proof/**': upload,
	},
})
