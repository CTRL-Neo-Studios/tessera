<script setup lang="ts">
const props = defineProps<{ bucket: string, endpoint: string, region: string }>()

const sdk = computed(() => `import { S3Client } from '@aws-sdk/client-s3'

const client = new S3Client({
  endpoint: ${JSON.stringify(props.endpoint)},
  region: ${JSON.stringify(props.region)},
  forcePathStyle: true
})
const Bucket = ${JSON.stringify(props.bucket)}`)

const cli = computed(() => `[profile tessera]
region = ${props.region}
services = tessera
s3 =
    addressing_style = path

[services tessera]
s3 =
    endpoint_url = ${props.endpoint}`)
</script>

<template>
	<details class="min-w-0 border-y py-3 text-sm wrap-anywhere">
		<summary class="cursor-pointer font-semibold text-highlighted">S3 client settings · SDK and CLI</summary>
		<div class="mt-4 space-y-4">
			<p>Use path-style addressing and SigV4. For a restricted key, start object names and listing prefixes with its exact prefix.</p>
			<CopySetting label="Endpoint" :value="endpoint" />
			<div class="grid gap-3 sm:grid-cols-2">
				<CopySetting label="Bucket" :value="bucket" />
				<CopySetting label="Region" :value="region" />
			</div>
			<p>For Node.js, supply <code>AWS_ACCESS_KEY_ID</code> and <code>AWS_SECRET_ACCESS_KEY</code> through your secret manager. Never embed them in browser code.</p>
			<CopySetting label="AWS SDK for JavaScript v3" :value="sdk" />
			<p>Run <code>aws configure --profile tessera</code> to enter credentials at the prompts. Set the profile below in <code>~/.aws/config</code>, then use <code>--profile tessera</code> with your S3 commands.</p>
			<CopySetting label="AWS CLI v2" :value="cli" />
		</div>
	</details>
</template>
