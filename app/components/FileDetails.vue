<script setup lang="ts">
const props = defineProps<{
	bucketId: string
	file: {
		key: string
		size: number
		etag: string
		checksum: string
		contentType: string
		createdAt: string
		metadata: Record<string, string>
	}
	canDelete: boolean
}>()
const emit = defineEmits<{ close: [], changed: [] }>()
const toast = useToast()
const path = computed(() => `/api/v1/buckets/${props.bucketId}/object` as const)
const download = computed(() => `${path.value}?${new URLSearchParams({ key: props.file.key })}`)
const type = computed(() => props.file.contentType.split(';', 1)[0]!.trim().toLowerCase())
const image = computed(() => ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(type.value))
const textLimit = 32_000
const imageLimit = 5_000_000
const canvas = useTemplateRef('canvas')
const message = ref('Loading preview…')
const text = ref('')
const mounted = useMounted()

const details = computed(() => [
	{ label: 'Size', value: storageSize(props.file.size) },
	{ label: 'Type', value: props.file.contentType },
	{ label: 'Created', value: new Date(props.file.createdAt).toUTCString() },
	{ label: 'ETag', value: props.file.etag, code: true },
	{ label: 'Checksum', value: props.file.checksum, code: true },
])

function stale() {
	toast.add({ title: 'The file or your access changed. Refreshing the list.', color: 'warning' })
	emit('changed')
}

function remove() {
	return $fetch(path.value, {
		method: 'DELETE', body: { key: props.file.key }, headers: { 'If-Match': props.file.etag },
		onResponseError({ response }) {
			if ([401, 403, 404, 412].includes(response.status)) stale()
		},
	})
}

watch([mounted, download, type, () => props.file.size, () => props.file.etag], async ([ready, url, mime, size, etag], _, onCleanup) => {
	if (!ready) return
	if (!size) {
		message.value = 'This file is empty.'
		return
	}
	if (!image.value && mime !== 'text/plain') {
		message.value = 'No preview for this file type. Download it to view its contents.'
		return
	}
	if (image.value && size > imageLimit) {
		message.value = `Image previews are limited to ${storageSize(imageLimit)}. Download to view the full image.`
		return
	}

	message.value = 'Loading preview…'
	const controller = new AbortController()
	onCleanup(() => controller.abort())
	const length = image.value ? size : Math.min(size, textLimit)
	try {
		const response = await fetch(url, { headers: { Range: `bytes=0-${length - 1}` }, signal: controller.signal })
		const { headers, status, body } = response
		if ([401, 403, 404, 412, 416].includes(status) || (status === 206 && headers.get('ETag') !== etag)) {
			message.value = 'This preview is out of date.'
			stale()
			return
		}
		if (status !== 206 || !body || headers.get('Content-Range') !== `bytes 0-${length - 1}/${size}`
			|| headers.get('Content-Length') !== String(length) || headers.has('Content-Encoding')) {
			throw new Error('Unexpected preview range')
		}
		const reader = body.getReader()
		const bytes = new Uint8Array(length)
		let offset = 0
		while (offset < length) {
			const { done, value } = await reader.read()
			if (done) throw new Error('Incomplete preview')
			bytes.set(value, offset)
			offset += value.byteLength
		}
		if (mime === 'text/plain') {
			// Streaming mode leaves a partial trailing UTF-8 character out of a truncated preview.
			text.value = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: length < size })
		} else {
			await drawFilePreview(canvas.value!, mime, bytes, controller.signal)
		}
		message.value = ''
	} catch {
		if (!controller.signal.aborted) message.value = 'Could not preview this file. Download it or reopen the details to try again.'
	} finally {
		controller.abort()
	}
})
</script>

<template>
	<section aria-label="File details" class="min-w-0 space-y-4 p-4 text-sm sm:p-5">
		<div class="flex items-start justify-between gap-3">
			<h3 class="min-w-0 font-mono font-medium wrap-anywhere whitespace-break-spaces text-highlighted"><bdi>{{ file.key }}</bdi></h3>
			<UButton aria-label="Close file details" icon="i-lucide-x" color="neutral" variant="ghost" class="-mt-1.5 shrink-0" @click="emit('close')" />
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<UButton :href="download" external no-prefetch download label="Download" icon="i-lucide-download" color="neutral" />
			<slot />
			<StorageDialog
				v-if="canDelete" title="Delete file?" submit="Delete file" success="File deleted"
				description="This permanently deletes the file for everyone. You cannot undo this." :save="remove" @saved="emit('changed')"
			>
				<template #trigger><UButton label="Delete file" icon="i-lucide-trash-2" variant="link" /></template>
				<code class="block bg-muted p-3 wrap-anywhere whitespace-break-spaces"><bdi>{{ file.key }}</bdi></code>
			</StorageDialog>
		</div>
		<section class="sheet" aria-labelledby="preview-heading">
			<h4 id="preview-heading" class="list-heading px-4 py-2">Preview</h4>
			<div class="space-y-2 border-t p-4">
				<p v-if="message" role="status" class="text-muted">{{ message }}</p>
				<canvas v-if="image" v-show="!message" ref="canvas" role="img" :aria-label="`Preview of ${file.key}`" class="max-h-80 max-w-full object-contain" />
				<template v-else-if="!message">
					<pre tabindex="0" aria-label="Text preview" class="max-h-80 overflow-auto bg-muted p-3 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">{{ text }}</pre>
					<p v-if="file.size > textLimit" class="text-muted">Showing the first {{ storageSize(textLimit) }}. Download for the full text.</p>
				</template>
			</div>
		</section>
		<section class="sheet" aria-labelledby="details-heading">
			<h4 id="details-heading" class="list-heading px-4 py-2">File details</h4>
			<dl class="wrap-anywhere">
				<div v-for="row in details" :key="row.label" class="detail-row">
					<dt class="text-muted">{{ row.label }}</dt>
					<dd :class="{ 'font-mono text-xs leading-5 select-all': row.code }">
						<time v-if="row.label === 'Created'" :datetime="file.createdAt">{{ row.value }}</time>
						<template v-else>{{ row.value }}</template>
					</dd>
				</div>
			</dl>
		</section>
		<section v-if="Object.keys(file.metadata).length" class="sheet" aria-labelledby="metadata-heading">
			<h4 id="metadata-heading" class="list-heading px-4 py-2">Metadata</h4>
			<dl class="font-mono text-xs wrap-anywhere">
				<div v-for="(value, name) in file.metadata" :key="name" class="detail-row">
					<dt class="text-muted">{{ name }}</dt>
					<dd class="whitespace-break-spaces">{{ value }}</dd>
				</div>
			</dl>
		</section>
	</section>
</template>

<style scoped>
.detail-row {
	display: grid;
	grid-template-columns: 5.5rem minmax(0, 1fr);
	gap: .75rem;
	padding: .6rem 1rem;
	border-top: 1px solid var(--ui-border);
}
</style>
