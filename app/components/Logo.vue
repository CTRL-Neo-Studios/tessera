<template>
	<span class="inline-flex min-w-0 items-center gap-2 text-xl font-semibold tracking-[-0.055em] text-highlighted">
		<UColorModeImage
			light="/v2-ctrl-neo-light-nobg.png"
			dark="/v2-ctrl-neo-dark-nobg.png"
			alt=""
			class="-ms-1.5 size-10 shrink-0"
		/>
		<span class="truncate">{{ $config.public.siteName }}</span>
	</span>
</template>
