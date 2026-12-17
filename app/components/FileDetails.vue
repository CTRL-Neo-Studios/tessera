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
	<section aria-label="File details" class="min-w-0 space-y-4 border-s-2 border-primary bg-muted p-4 text-sm sm:p-5" @keydown.esc.stop="emit('close')">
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
		<div class="grid gap-5 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
			<div class="min-w-0 space-y-2">
				<p class="caption">Preview</p>
				<p v-if="message" role="status" class="text-muted">{{ message }}</p>
				<canvas v-if="image" v-show="!message" ref="canvas" role="img" :aria-label="`Preview of ${file.key}`" class="max-h-80 max-w-full object-contain" />
				<template v-else-if="!message">
					<pre tabindex="0" aria-label="Text preview" class="max-h-80 overflow-auto bg-default p-3 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">{{ text }}</pre>
					<p v-if="file.size > textLimit" class="text-muted">Showing the first {{ storageSize(textLimit) }}. Download for the full text.</p>
				</template>
			</div>
			<div class="min-w-0 space-y-2">
				<p class="caption">File details</p>
				<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 wrap-anywhere">
					<dt class="text-muted">Size</dt><dd>{{ storageSize(file.size) }}</dd>
					<dt class="text-muted">Type</dt><dd>{{ file.contentType }}</dd>
					<dt class="text-muted">Created</dt><dd><time :datetime="file.createdAt">{{ new Date(file.createdAt).toUTCString() }}</time></dd>
					<dt class="text-muted">ETag</dt><dd class="font-mono text-xs leading-5 select-all">{{ file.etag }}</dd>
					<dt class="text-muted">Checksum</dt><dd class="font-mono text-xs leading-5 select-all">{{ file.checksum }}</dd>
				</dl>
				<dl v-if="Object.keys(file.metadata).length" class="space-y-2 border-t pt-2 font-mono text-xs wrap-anywhere">
					<div v-for="(value, name) in file.metadata" :key="name">
						<dt class="text-muted">{{ name }}</dt>
						<dd class="whitespace-break-spaces">{{ value }}</dd>
					</div>
				</dl>
			</div>
		</div>
	</section>
</template>
