<script setup lang="ts">
const props = defineProps<{ bucketId: string, prefix: string }>()
const emit = defineEmits<{ changed: [] }>()
const toast = useToast()
const open = defineModel<boolean>('open', { default: false })
const file = shallowRef<File | null>()
const key = ref('')
const conflict = ref(false)
const replace = ref(false)
const error = ref('')
const partSize = 16 * 1024 * 1024

type Part = { partNumber: number, etag: string }
type Published = { key: string, size: number }
type Transfer = {
	phase: 'Preparing' | 'Uploading' | 'Publishing' | 'Cancelling' | 'Releasing'
	percent: number
	request?: XMLHttpRequest
}
const active = shallowRef<Transfer>()
let unfinished: string | undefined

watch(file, value => { key.value = value ? props.prefix + value.name : '' })
watch([file, key], () => {
	error.value = ''
	conflict.value = replace.value = false
}, { flush: 'sync' })

function cancel() {
	const job = active.value
	if (!job || (job.phase !== 'Preparing' && job.phase !== 'Uploading')) return
	job.phase = 'Cancelling'
	job.request?.abort()
}

function reset() {
	cancel()
	active.value = undefined
	open.value = false
	file.value = null
}

watch([() => props.bucketId, () => props.prefix], reset)
useEventListener('pagehide', reset)
onScopeDispose(reset)

// The session API stages each part at a private upload ID. XHR reports bytes in flight, not just acknowledged parts.
function sendPart(job: Transfer, url: string, source: File, offset: number, partNumber: number) {
	return new Promise<Part>((resolve, reject) => {
		const chunk = source.slice(offset, offset + partSize)
		const request = new XMLHttpRequest()
		job.request = request
		request.open('PUT', `${url}/parts?partNumber=${partNumber}`)
		request.responseType = 'json'
		request.timeout = 10 * 60_000
		request.setRequestHeader('Content-Type', 'application/octet-stream')
		request.setRequestHeader('X-Tessera-Size', String(chunk.size))
		request.upload.onprogress = ({ loaded }) => { job.percent = Math.floor((offset + loaded) / source.size * 100) }
		request.onloadend = () => {
			job.request = undefined
			if (request.status === 200 && request.response?.partNumber === partNumber) {
				resolve({ partNumber, etag: request.response.etag })
			} else {
				reject(Object.assign(new Error('Part upload failed'), { statusCode: request.status, data: request.response }))
			}
		}
		request.send(chunk)
	})
}

async function release(url: string) {
	try {
		// A cancelled part can still hold its reservation while the server unwinds the PUT.
		await $fetch(url, { method: 'DELETE', body: {}, keepalive: true, timeout: 10_000, retry: 3, retryDelay: 500, retryStatusCodes: [409] })
	} catch (cause) {
		if ((cause as { statusCode?: number }).statusCode !== 404) throw cause
	}
}

async function upload() {
	const source = file.value
	const destination = key.value
	if (active.value || !source || !destination || (conflict.value && !replace.value)) return
	if (new TextEncoder().encode(destination).length > 1024 || destination.includes('\0')) {
		error.value = 'Use a key of up to 1,024 UTF-8 bytes without a null character.'
		return
	}
	if (source.size > partSize * 10_000) {
		error.value = 'This file exceeds the limit of 10,000 parts of 16 MiB each.'
		return
	}
	const bucketId = props.bucketId
	const base = `/api/v1/buckets/${bucketId}` as const
	const headers = new Headers()
	if (!replace.value) headers.set('If-None-Match', '*')
	const contentType = source.type || 'application/octet-stream'
	const job = shallowReactive<Transfer>({ phase: 'Preparing', percent: 0 })
	active.value = job
	error.value = ''
	conflict.value = replace.value = false
	let url: string | undefined
	try {
		if (unfinished?.startsWith(`${base}/uploads/`)) {
			await release(unfinished)
			if (active.value !== job) return
			unfinished = undefined
			if (job.phase === 'Cancelling') return
		}
		let result: Published
		if (source.size) {
			// Wait for the ID even on cancellation so the reservation can be explicitly released.
			const { id } = await $fetch(`${base}/uploads`, { method: 'POST', headers, body: { key: destination, contentType }, timeout: 60_000 })
			url = `${base}/uploads/${id}`
			const parts: Part[] = []
			for (let offset = 0; offset < source.size; offset += partSize) {
				if (job.phase === 'Cancelling') return
				job.phase = 'Uploading'
				parts.push(await sendPart(job, url, source, offset, parts.length + 1))
			}
			if (job.phase === 'Cancelling') return
			job.phase = 'Publishing'
			result = await $fetch<Published>(`${url}/complete`, { method: 'POST', body: { parts }, timeout: 15 * 60_000 })
		} else {
			job.phase = 'Publishing'
			headers.set('Content-Type', 'application/octet-stream')
			headers.set('X-Tessera-Content-Type', contentType)
			headers.set('X-Tessera-Size', '0')
			result = await $fetch<Published>(`${base}/object?${new URLSearchParams({ key: destination })}`, { method: 'PUT', headers, body: source, timeout: 60_000 })
		}
		if (result?.key !== destination || result.size !== source.size) throw new Error('Missing publication receipt')
		url = undefined
		if (active.value === job) {
			open.value = false
			file.value = null
			toast.add({ title: 'File uploaded', description: destination, duration: 3000 })
		}
	} catch (cause) {
		if (active.value !== job || job.phase === 'Cancelling') return
		const status = (cause as { statusCode?: number }).statusCode
		if (status === 412) conflict.value = true
		else if (!status && job.phase !== 'Publishing') error.value = 'Upload interrupted. Nothing was published. Check your connection and retry.'
		else error.value = storageError(cause)
		if (status === 401 || status === 403 || status === 404) {
			toast.add({ title: 'Upload stopped', description: error.value, color: 'error' })
		}
	} finally {
		if (job.phase === 'Cancelling' && active.value === job) error.value = 'Upload cancelled. Nothing was published.'
		if (url) {
			job.phase = 'Releasing'
			try {
				await release(url)
			} catch {
				if (active.value === job) {
					unfinished = url
					error.value += ' Could not release the upload. Retry when connected.'
				}
			}
		}
		if (active.value === job) active.value = undefined
		if (props.bucketId === bucketId) emit('changed')
	}
}
</script>

<template>
	<UModal
		v-model:open="open" title="Upload file" description="Choose a file, then check its destination in this bucket."
		:dismissible="!active" :close="false" scrollable :ui="{ wrapper: 'min-w-0 wrap-anywhere' }" @leave="file = null"
	>
		<UButton class="action" icon="i-lucide-upload" label="Upload" size="lg" />
		<template #body>
			<form class="space-y-5 text-sm wrap-anywhere" @submit.prevent="upload">
				<fieldset class="min-w-0 space-y-4" :disabled="!!active">
					<UFormField name="file" label="File">
						<UFileUpload
							v-model="file" label="Choose a file or drop it here" layout="list" :file-image="false"
							:disabled="!!active" :file-delete="!active" :ui="{ base: 'rounded-none border-muted' }"
						/>
					</UFormField>
					<UFormField name="key" label="Object key" help="Use / to create a folder, for example photos/cover.jpg.">
						<UInput v-model="key" class="w-full font-mono" size="lg" required :disabled="!file" autocomplete="off" autocapitalize="off" :spellcheck="false" />
					</UFormField>
					<div v-if="conflict" class="callout space-y-3">
						<p role="alert">A file already exists at <bdi class="font-mono whitespace-pre-wrap">{{ key }}</bdi>. Change the key or confirm replacement.</p>
						<UCheckbox v-model="replace" label="Replace the current file at this key" />
					</div>
				</fieldset>
				<div v-if="active" class="space-y-2">
					<div class="flex flex-wrap justify-between gap-2">
						<span role="status">{{ active.phase }}…</span>
						<span v-if="active.phase === 'Uploading'" class="font-mono">{{ active.percent }}% sent</span>
					</div>
					<progress v-if="active.phase === 'Uploading'" :value="active.percent" max="100" aria-label="Upload progress" class="block h-2 w-full accent-primary" />
				</div>
				<p v-if="error" role="alert" class="text-primary">{{ error }}</p>
				<div class="flex flex-wrap justify-end gap-3">
					<UButton v-if="active" color="neutral" variant="outline" label="Cancel upload" size="lg" :disabled="active.phase !== 'Preparing' && active.phase !== 'Uploading'" @click="cancel" />
					<template v-else>
						<UButton color="neutral" variant="outline" label="Cancel" size="lg" @click="open = false" />
						<UButton class="action" type="submit" size="lg" :label="conflict ? 'Replace file' : error ? 'Retry' : 'Upload file'" :disabled="!file || !key || (conflict && !replace)" />
					</template>
				</div>
			</form>
		</template>
	</UModal>
</template>
