<template>
	<svg aria-hidden="true" viewBox="0 0 560 540" fill="none" stroke="currentColor" stroke-linejoin="round" class="text-highlighted">
		<defs>
			<pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
				<path d="M0 0V4" stroke-width="1.4" />
			</pattern>
			<g id="layer" fill="var(--ui-bg)">
				<path d="M-180 0v25L0 129l180-104V0" />
				<path d="M0 104v25l180-104V0Z" fill="url(#hatch)" />
				<path d="M-180 0 0-104 180 0 0 104Z" />
				<path d="m-120-35 180 104m-120-138 180 104M120-35-60 69M60-69-120 35" opacity=".45" />
				<path d="m-165 21 18 10.4" stroke-width="3" stroke="var(--color-crimson-500)" />
			</g>
		</defs>
		<g transform="translate(280 270)">
			<path d="M-270 57 90 265M270 57-90 265M-270 161 270-151M270 161-270-151" opacity=".2" />
			<path d="M0-260V240M-180-180v350M180-180v350" opacity=".55" stroke-dasharray="3 5" />
			<use href="#layer" y="112" />
			<use href="#layer" y="0" />
			<use href="#layer" y="-112" />
			<path d="M-60-112 0-147l60 35L0-77Z" fill="url(#hatch)" />
			<path d="M-60-112v-74M60-112v-74M0-77v-74" stroke-dasharray="3 4" />
			<g fill="var(--color-crimson-500)">
				<path d="M-60-204v18L0-151l60-35v-18Z" />
				<path d="M0-169v18l60-35v-18Z" fill="var(--color-crimson-700)" />
				<path d="M-60-204 0-239l60 35L0-169Z" />
			</g>
		</g>
	</svg>
</template>
