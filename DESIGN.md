---
name: Patchwork
description: A calm, mobile-first plugin-powered chat shell in a leaf-green visual language.
colors:
  leaf-ground: "#e6f0dc"
  cool-white-surface: "#fbfff8"
  white-field: "#fff"
  ink: "#20251e"
  muted-ink: "#575d54"
  leaf-border: "#c9d8bd"
  leaf-accent: "#8ed462"
  leaf-accent-hover: "#a3e57a"
  leaf-deep: "#385f29"
  forest-rail: "#29452b"
  action-ink: "#1b2618"
  blue: "#2b79a9"
  blue-wash: "#d9edf7"
  sun-yellow: "#f5e211"
  coral: "#ff705d"
  danger: "#a42e27"
  zone-green: "#d8efc8"
  zone-yellow: "#f8ed91"
  panel-wash: "#edf4e7"
typography:
  display:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "clamp(1.7rem, 5vw, 2.4rem)"
    fontWeight: 690
    lineHeight: 1.06
    letterSpacing: "-0.045em"
  headline:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "1.35rem"
    fontWeight: 720
    lineHeight: 1.1
    letterSpacing: "-0.035em"
  title:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "clamp(1.55rem, 5vw, 2.1rem)"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.045em"
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "calc(16px * var(--font-scale))"
  button:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "0.86rem"
    fontWeight: 750
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "0.72rem"
    fontWeight: 700
rounded:
  field: "13px"
  card: "20px"
  zone: "18px 18px 18px 6px"
  plugin-panel: "17px 17px 17px 6px"
  pill: "999px"
spacing:
  xxs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "20px"
  xl: "24px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.leaf-accent}"
    textColor: "{colors.action-ink}"
    rounded: "{rounded.pill}"
    padding: "10px 17px"
    height: "43px"
    typography: "{typography.button}"
  button-quiet:
    backgroundColor: "{colors.cool-white-surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "9px 14px"
    height: "41px"
  input-key:
    backgroundColor: "{colors.white-field}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "4px 5px 4px 13px"
    height: "50px"
  card-panel:
    backgroundColor: "{colors.cool-white-surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "19px"
  chip-suggestion:
    backgroundColor: "{colors.cool-white-surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
    height: "37px"
  nav-active:
    backgroundColor: "{colors.zone-green}"
    textColor: "#1d3217"
    rounded: "{rounded.pill}"
    padding: "10px 12px"
    height: "47px"
  capability-zones:
    backgroundColor: "{colors.zone-green}"
    textColor: "#243d1d"
    rounded: "{rounded.zone}"
    padding: "13px 15px"
  plugin-panel:
    backgroundColor: "{colors.panel-wash}"
    textColor: "{colors.ink}"
    rounded: "{rounded.plugin-panel}"
    padding: "14px"
---

# Design System: Patchwork

## Overview

**Creative North Star: "The Garden Guide"**

Patchwork is a focused, reassuring work surface: familiar chat controls sit inside a fresh leaf-green ground, while the brighter greens make primary actions easy to spot. System UI typography, compact labels, and generous breathing room keep the interface readable without making the mobile screen feel like a dashboard.

The garden character stays restrained. Color-coded capability regions are flat, clearly separated, and named in place; the rest of the interface uses cool-white surfaces, quiet borders, and softly rounded controls. Mobile navigation remains a standard bottom bar, while a dark green rail takes over on wider screens.

**Key Characteristics:**
- Pale green ground, leafy action color, and a cool-white working surface.
- Familiar, thumb-ready controls with readable system typography.
- Plugin-provided settings sit alongside installed manifests, separate from the core chat surface.
- Chat plugins live in a compact composer menu; selected plugin guidance stays faint behind the conversation.

## Colors

The palette pairs a soft green ground with a leaf-bright action color, a deeper green for emphasis, and cool blue, yellow, and coral signals.

### Primary
- **Leaf Green** (`leaf-accent`): Primary buttons and connected-state accents; use the stronger leafy green for text and selected emphasis.
- **Forest Rail** (`forest-rail`): Desktop navigation surface, with light text and a vivid active item.

### Secondary
- **Clear Blue** (`blue`): Keyboard focus indication and blue capability/status treatments.
- **Sun Yellow** (`sun-yellow`): The bright yellow palette token; the capability-zone fill uses the softer `zone-yellow` value.
- **Soft Coral** (`coral`): A small counterpoint in the welcome mark and an error-adjacent signal.

### Neutral
- **Leaf Ground** (`leaf-ground`): The full-page background and shell.
- **Cool White** (`cool-white-surface`): Main controls, panels, and navigation surfaces.
- **Ink** (`ink`) and **Muted Ink** (`muted-ink`): Primary reading text and supporting copy.
- **Leaf Border** (`leaf-border`): Low-contrast panel outlines and dividers.
- **Danger Red** (`danger`): Error copy and error feedback.

**The Fresh-Ground Rule.** Keep the main canvas green-tinted and light; do not drift into a beige paper palette.

## Typography

**Display Font:** System UI sans-serif (with the platform UI stack)
**Body Font:** System UI sans-serif (with the platform UI stack)
**Label/Mono Font:** System UI sans-serif for labels; Cascadia Code, Segoe UI Mono, and Consolas for the JSON editor.

**Character:** Compact, direct, and familiar. Tight heading tracking creates hierarchy; body copy stays plain and comfortably readable.

### Hierarchy
- **Headline** (weight 720, 1.35rem, line-height 1.1): The compact top-bar title.
- **Title** (weight 700, responsive 1.55–2.1rem, line-height 1.1): Plugin settings introductions.
- **Body** (system weight, 1rem base): Default reading size; supporting paragraphs use measured line-height and short line lengths where needed.
- **Label** (weight 700, 0.72rem): Small status and message labels; control text may step up to 0.86rem.

## Layout

The composition is mobile-first and single-column at narrow widths. A compact sticky top bar anchors the screen; the chat feed takes the available height, with a persistent composer above a three-item bottom navigation that respects device safe areas. The message field leads the composer, with the confirmed-model selector and plugin/attachment tools in a compact footer and Send at the trailing edge. The plugin menu opens just above the composer. At 760px, the bottom bar gives way to a 72px dark-green icon rail, expandable to 176px with labels. Plugin uploads, installed manifests, and plugin-provided settings remain in one readable column. At 1120px, panels gain a little more padding.

Keep the chat feed and composer centered and capped at 940px. Content pages cap at 1120px. Narrow screens use the available viewport width, reduce outer padding below 420px, and allow long plugin content to wrap rather than forcing a dense desktop grid. The composer remains disabled until a provider is ready or a selected JavaScript plugin can handle chat. The spacing rhythm is built from compact 4–32px increments, with larger breathing room reserved for the conversation and page edges.

## Elevation & Depth

The interface is flat by default. Fine borders, pale tonal shifts, active fills, and the contrast between the green ground and white surfaces establish hierarchy; the composer is the lone consistently lifted surface. Keep shadows soft and local rather than stacking cards.

### Shadow Vocabulary
- **Composer lift** (`0 6px 20px rgb(32 37 30 / 7%)`): A restrained separation from the chat ground; do not repeat it on every panel.

**The Flat Capability-Zone Rule.** Capability regions use flat color blocks, not floating cards or stacked shadows.

## Shapes

Controls and surfaces use soft, familiar corners: a 20px shared panel radius, 13px field corners, and pill-shaped buttons, chips, and navigation. Capability zones and plugin panels use a subtle cut corner at the lower left; chat bubbles keep their own asymmetric silhouette. Borders are thin and quiet, not heavy outlines.

## Components

### Buttons
- **Character:** Rounded, clear, and touch-sized, with leafy color reserved for the main action.
- **Shape:** Pill corners (`999px`).
- **Primary:** Leaf-accent fill, dark readable text, and compact horizontal padding (`10px 17px`); 43px minimum height, raised to 44px for coarse pointers.
- **Hover / Focus:** The fill brightens on hover; keyboard focus uses the shared blue outline with a 3px stroke and 3px offset. Pressing the primary action scales it slightly.
- **Quiet:** Cool-white fill and a fine leaf border; hover deepens the border and adds a pale green tint.

### Chips
- **Style:** Suggested prompts are short, horizontally scrollable cool-white pills with a fine leaf border.
- **State:** Hover shifts the border toward deep green and adds a light green wash.

### Composer plugin picker and attachments
- **Style:** The plugin launcher and paperclip are compact rounded-square controls at the composer edge. The plugin menu is a small, bordered surface anchored just above the composer.
- **State:** The selected plugin icon appears in the launcher; attached files appear as removable name-and-size chips. The selected plugin's short usage hint sits faintly behind the conversation.

### Cards / Containers
- **Corner Style:** Shared 20px corners; capability and plugin panels use a cut lower-left corner.
- **Background:** Cool-white for work surfaces; a muted leaf wash distinguishes rendered plugin panels.
- **Shadow Strategy:** Flat at rest; only the composer receives the subtle lift described above.
- **Border:** One-pixel leaf border on the main forms and panels.
- **Internal Padding:** 19px on standard work panels, slightly more at wider desktop sizes.

### Inputs / Fields
- **Style:** White inset field on a quiet green-gray stroke, with 13px corners and inherited system typography.
- **Focus:** Standard controls use the blue keyboard outline; the key-entry field is an inset group with its own compact controls.
- **Editor:** The JSON area uses a small system monospace stack and a taller, rectangular editing surface.

### Navigation
- **Style:** Three equally weighted mobile destinations in a cool-white sticky bottom bar; each target is at least 47px high.
- **Active:** A pale leaf fill and dark green text distinguish the current destination.
- **Desktop:** Replace the bottom bar with a 72px icon-only forest rail; a labeled toggle expands it to 176px. The active destination uses the bright leaf accent.

### Capability Zones
- **Style:** Expandable guidance is organized as flat, labeled green, blue, and yellow regions with a small asymmetrical corner.
- **Use:** Keep the fills distinct and the short headings/text readable; avoid adding card shadows to the zones.

## Do's and Don'ts

### Do:
- **Do** keep the pale leaf ground, cool-white surfaces, and leafy primary action as the baseline palette.
- **Do** keep mobile navigation and controls familiar, generously tappable, and safe-area aware.
- **Do** use the dark green rail only for the wider-screen navigation treatment.
- **Do** keep capability regions flat and color-coded, with clear labels.
- **Do** preserve the system sans-serif stack and the restrained heading hierarchy.

### Don't:
- **Don't** replace the green-tinted ground with warm beige or introduce a competing decorative surface texture.
- **Don't** turn every container into a floating, shadowed card.
- **Don't** use the vivid accent as a large page background; reserve it for actions and focused emphasis.
- **Don't** make the mobile interface depend on a desktop-style side rail or dense multi-column layout.
