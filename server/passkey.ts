import { passkey } from '@better-auth/passkey'

// RP ID and expected origin come from the configured site URL.
export default passkey({
	rpName: 'CTRL Tessera',
	authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
})
