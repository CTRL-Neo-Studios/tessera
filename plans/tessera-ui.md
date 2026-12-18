# CTRL Tessera — UI refactoring plan: borders

**Status:** implemented, uncommitted · **Scope:** the console and sign-in page under `app/`. No API, data or workflow changes.

## The rule

> A border at where a border is really needed and it's the only resort is credit. A border at where there's more creative, non-blatant, intuitive solutions is just lazy. I know this part is supposed to be elevated or different from this part — but I'm adding another line to tell you that. That's so unnecessary.

A border is a statement, not a perception. It says "these are separate" on top of whatever already shows it. Every line is something the reader has to hold apart in their head, so a line is only worth it when nothing quieter can do the job.

**The test for any line:** delete it. If no information is lost, it was lazy.

### Levels

| Level | What it is | How it separates |
| --- | --- | --- |
| Primary layout | Left sidebar, content, right sidebar (the file inspector) | Tone only. Sidebars share one tone, content has another. Never a line. |
| Floating | The navbar, menus, popovers, dialogs | They sit *on top of* content. Blur, shadow and tone say so. A navbar with a bottom border reads as a layout region, which it isn't. |
| Tertiary | What lives inside a panel | Spacing, tone, cut corners and the gap between joined panels first. A line only for dense repeated rows, tables, inputs and prose. |

### Where a line has earned its place

- Dividers between rows of one list: buckets, members, files, sessions, passkeys, access keys, audit events.
- Input outlines: the field has to be findable.
- Focus rings: they are state, not structure.
- Drawings and marks: the caption diamond, registration corners, map tiles.

## Audit

Every `border-*`, `divide-*` and theme border in `app/`, and what replaces it.

### Primary layout

| Line | Replacement |
| --- | --- |
| Sidebar right edge (Nuxt UI theme) | None. Sidebar tone against canvas tone. |
| Navbar bottom edge (Nuxt UI theme) | Floating navbar, see below. |
| Line above the account button, sidebar | None. It is the footer by position. |
| Line above "Open bucket", sidebar | None. The caption and spacing already start the group. |
| File inspector left edge | None. The inspector takes the sidebar tone; the file area moves to canvas with the list as a panel. Without this, sidebar and file area share a tone and merge. |
| Sign-in: edge between the drawing and the form | None. The two halves already differ in tone. |

### Inside panels

| Line | Replacement |
| --- | --- |
| Under the "All buckets" and "Member budgets" caption rows | None. The dotted leader is already the rule. |
| Members: header line inside the panel | Same caption-row header as Buckets and Allocations, outside the panel. |
| Files: under the bucket header, above and below the list | None. The list is a panel; its heading row has its own tone. |
| Crimson bar beside expanded panels (Manage, Access keys, Allocations) | None. The panel already has its own tone. |
| Account: lines between profile, Passkeys and Active sessions | Three joined panels with the 2px gap. |
| S3 client settings disclosure: lines above and below | None. Spacing. |
| Parent storage: line above "Recent audit events" | None. Spacing. |
| Copy fields: outline around a block that is already tinted | None. Tone. |

### Alert text

A bar beside text is a border pretending to be an alert.

| Text | Replacement |
| --- | --- |
| "N invalid access keys" under a bucket row and on Files | A warning button with the count, beside Access keys. It opens a popover with the explanation and a "Review keys" action. The row keeps its height. In the stacked phone layout it sits beside the role, so the actions stay on one line. |
| Rename warning, save-the-secret notice, key rotation warning, affected keys, upload conflict, sign-in notices | A tinted callout block (`.callout`). No bar. |

### Kept, and why

- Row dividers and input outlines, as above.
- The crimson edge on a hovered bucket row: a state marker that animates in, not a separator. The same edge on the current sidebar page was removed; tone and crimson type mark it.
- The line between file properties and custom metadata in the inspector: a rule inside one definition list.

### Floating surfaces

Dialogs, popovers, select menus, toasts and tooltips keep the Nuxt UI outline. They float over arbitrary content, and on the dark theme a shadow cannot lift them. A tone-only version was tried and reverted: on light, a white popover over a white panel was held apart by a faint shadow alone. The floating navbar is the exception: it has no line.

## Floating navbar

- No fill and no line. It overlays the top of the scroll area; pages pad their content by the header height.
- Progressive blur: two stacked backdrop blurs (light and tall, strong and short), each masked to fade downward, over a canvas tint that fades the same way.
- Nothing shows at rest, because nothing is under it. Content blurs and dims progressively as it scrolls beneath. No scroll listener.
- The tint is the canvas colour, so the navbar only ever sits over canvas. On Files with the inspector open, the navbar belongs to the middle column and the inspector runs full height beside it, like the left sidebar.

## Verification

- Browser: Buckets (with data and empty), Allocations, Files with the inspector open, Members, Parent storage, Account, Sign-in. Dark and light, 1440 and 390 wide. Checked against fixture API responses, not a real account. Members and Account were seen only with their load errors; Parent storage, Allocations in dark and the phone layout beyond Buckets were not viewed in this pass.
- Scroll: content passes under the navbar and stays readable around it. Checked on Buckets in both themes and on the phone layout.
- Keyboard: the invalid-keys button opens its popover, "Review keys" opens the keys panel, focus is visible throughout.
- `bun run typecheck`, ESLint on changed files, `node --test test/mosaic.test.mjs`.

## Not in this pass

- Any change to navigation, routes or what each page contains.
