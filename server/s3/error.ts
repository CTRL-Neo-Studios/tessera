import { isNuxtError } from 'nuxt/server'

export class S3Error extends Error {
	readonly status: number
	readonly code: string

	constructor(status: number, code: string, message = code) {
		super(message)
		this.status = status
		this.code = code
	}
}

export function fail(status: number, code: string, message?: string): never {
	throw new S3Error(status, code, message)
}

// Only expose protocol errors. Never serialize a provider exception or a signed URL.
export function protocolError(error: unknown) {
	if (error instanceof S3Error) return error
	if (isNuxtError(error)) {
		switch (error.status) {
			case 400: return new S3Error(400, 'InvalidRequest')
			case 403: return new S3Error(403, 'AccessDenied')
			case 404: return new S3Error(404, error.statusText?.startsWith('Upload ') ? 'NoSuchUpload' : 'NoSuchKey')
			case 409: return new S3Error(409, error.statusText === 'Bucket quota exceeded' ? 'QuotaExceeded' : 'OperationAborted')
			case 413: return new S3Error(413, 'EntityTooLarge')
			case 502: case 503: return new S3Error(503, 'ServiceUnavailable')
		}
	}
	return new S3Error(500, 'InternalError')
}
