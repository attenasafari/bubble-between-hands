---
name: حباب بین دو دست
description: Night-room soap-bubble toy with quiet Persian chrome and an iridescent film as the only luminous object.
colors:
  glow: "#9ef0ff"
  film-cyan: "#5af0ff"
  film-magenta: "#ff78dc"
  film-violet: "#aa82ff"
  film-gold: "#ffd66e"
  film-mint: "#82ffc4"
  warm: "#ffd7a8"
  cream-hi: "#f7efe4"
  cream-lo: "#e7c9a4"
  cream-ink: "#2a1c14"
  focus: "#ffe08a"
  ink: "#f6efe6"
  ink-soft: "#d9cfc3"
  night: "#120e18"
  panel: "#1c1624"
  line: "rgba(246, 239, 230, 0.16)"
  dusk: "#2a2036"
  dusk-mid: "#16111d"
  dusk-deep: "#0c0a12"
  demo-sky: "#2a2038"
  demo-mid: "#1a1424"
  demo-floor: "#0d1218"
typography:
  display:
    fontFamily: "Hanken Grotesk, Segoe UI, sans-serif"
    fontSize: "clamp(1.85rem, 5.2vw, 3rem)"
    fontWeight: 400
    lineHeight: 1.12
    letterSpacing: "-0.028em"
  title:
    fontFamily: "Hanken Grotesk, Segoe UI, sans-serif"
    fontSize: "0.95rem"
    fontWeight: 500
  body:
    fontFamily: "Hanken Grotesk, Segoe UI, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.55
  hint:
    fontFamily: "Hanken Grotesk, Segoe UI, sans-serif"
    fontSize: "0.9rem"
    lineHeight: 1.45
  label:
    fontFamily: "Hanken Grotesk, Segoe UI, sans-serif"
    fontSize: "0.875rem"
  action:
    fontFamily: "Hanken Grotesk, Segoe UI, sans-serif"
    fontWeight: 500
rounded:
  pill: "999px"
  round: "50%"
  panel: "18px"
  toast: "14px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "14px"
  2xl: "16px"
  3xl: "18px"
  4xl: "20px"
  5xl: "22px"
  6xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.cream-lo}"
    textColor: "{colors.cream-ink}"
    typography: "{typography.action}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "48px"
  button-secondary:
    backgroundColor: "rgba(18, 14, 24, 0.55)"
    textColor: "{colors.ink}"
    typography: "{typography.action}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "48px"
  button-icon:
    backgroundColor: "rgba(18, 14, 24, 0.62)"
    textColor: "{colors.ink}"
    rounded: "{rounded.round}"
    size: "44px"
    width: "44px"
    height: "44px"
  settings-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "16px 16px 18px"
    width: "280px"
  hint:
    backgroundColor: "rgba(18, 14, 24, 0.5)"
    textColor: "{colors.ink}"
    typography: "{typography.hint}"
    rounded: "{rounded.pill}"
    padding: "8px 14px"
  play-status:
    backgroundColor: "rgba(28, 22, 36, 0.88)"
    textColor: "{colors.warm}"
    typography: "{typography.hint}"
    rounded: "{rounded.toast}"
    padding: "8px 14px"
  slider-label:
    textColor: "{colors.ink-soft}"
    typography: "{typography.label}"
---

# Design System: حباب بین دو دست

## Overview

**Creative North Star: "The Night-Room Soap Film"**

The play surface is a darkened room: a full-bleed mirrored webcam, or a dusk demo field when the camera is off, dimmed and vignetted until the soap film is the brightest thing in view. Chrome stays in the corners. English copy is quiet and short. Hanken Grotesk carries every label. The bubble is a physical film held between two palms, with cyan, magenta, violet, gold, and mint thin-film color, a white specular arc, and a burst of iridescent droplets.

Density is sparse on purpose. The start overlay is type and two pills over the idle bubble, with no card plate. After start, three circular controls sit at the inline-start corner, a pill hint sits at the bottom, and a collapsible sensory panel is the only rectangular surface. Depth comes from the night ground, the dim wash, and canvas light, not from a stack of UI cards.

**Key Characteristics:**
- Full-viewport night-room canvas; the bubble is the interface
- English LTR, Hanken Grotesk, warm cream ink on plum-black ground
- Iridescent thin-film palette reserved for the bubble, rim, and burst
- Quiet 44px circular corner controls and cream primary / night secondary pills
- Live sensory sliders in one 18px panel; play never leaves the canvas

## Colors

The palette is a plum-black room with cream type, one cyan control accent, warm status, and a five-stop soap-film spectrum that lives on the canvas.

### Primary
- **Soap Glow** (`glow`): Cyan used for range-slider accent, text selection wash, palm-glow fringe, and the favicon ring. It is the UI cousin of the film, not a page fill.
- **Film Cyan** (`film-cyan`): First conic stop and film-band stroke on the bubble.
- **Film Magenta** (`film-magenta`): Second film stop; tension warms the body toward this hue.
- **Film Violet** (`film-violet`): Third film stop. Band strokes use a slightly lighter violet of the same family.
- **Film Gold** (`film-gold`): Fourth film stop, close to the focus gold but reserved for the film.
- **Film Mint** (`film-mint`): Fifth film stop, closing the thin-film cycle back to cyan.

### Secondary
- **Warm Status** (`warm`): Start-status and in-play status copy, so messages read as lamplight rather than error red.
- **Cream Highlight** (`cream-hi`) and **Cream Shade** (`cream-lo`): Vertical gradient on the primary start pill.
- **Cream Ink** (`cream-ink`): Type on that cream pill.
- **Focus Gold** (`focus`): 2px keyboard outline, offset 3px, on every focusable control.

### Neutral
- **Cream Ink Light** (`ink`): Body type, hint text, icon strokes.
- **Soft Cream** (`ink-soft`): Lede, slider labels, and the settings close control.
- **Night** (`night`): Page ground, theme-color, translucent control fills.
- **Panel Plum** (`panel`): Settings surface and the denser play-status wash.
- **Hairline** (`line`): 1px borders on icon buttons, secondary pills, and the settings panel.
- **Dusk / Dusk Mid / Dusk Deep** (`dusk`, `dusk-mid`, `dusk-deep`): CSS radial room behind the canvas, lighter at 50% 18%.
- **Demo Sky / Demo Mid / Demo Floor** (`demo-sky`, `demo-mid`, `demo-floor`): Canvas dusk gradient when the webcam is off, with warm motes over it.

Canvas overlays that are not separate tokens: dim wash `rgba(8, 6, 12, dim)` with play default dim `0.46` (idle preview `0.28`), vignette edge `rgba(4, 3, 8, 0.62)`, start veil from `rgba(18, 14, 24, 0.18)` to `rgba(10, 8, 14, 0.62)`.

### Named Rules
**The Night Field Rule.** The ground stays plum-black. Chroma belongs to the soap film, the cream primary pill, and small status or focus moments.

**The Film Spectrum Rule.** Cyan, magenta, violet, gold, and mint appear together as thin-film light on the bubble, rim, and burst. They are not a UI rainbow for buttons or panels.

## Typography

**Display Font:** Hanken Grotesk (with Segoe UI, sans-serif)
**Body Font:** Hanken Grotesk (with Segoe UI, sans-serif)
**Label/Mono Font:** Hanken Grotesk (with Segoe UI, sans-serif)

**Character:** One self-hosted English neo-grotesk, variable from 100 to 900. Display is light and slightly tightened; supporting copy is regular, quieter, and cream-soft. There is no second family and no mono costume.

### Hierarchy
- **Display** (400, `clamp(1.85rem, 5.2vw, 3rem)`, 1.12, −0.028em): Start title “Bubble Between Two Hands”. At `max-width: 640px` the size locks to `1.85rem`. Dark text-shadow keeps it readable over the idle bubble.
- **Title** (500, `0.95rem`): Settings heading “Feel settings”.
- **Body** (`1rem`, 1.55): Start lede, max width `28rem`, color ink-soft. At the small breakpoint, `0.95rem`.
- **Hint** (`0.9rem`, 1.45): Bottom play hint. At the small breakpoint, `0.86rem`. Status lines share the `0.9rem` size in warm.
- **Label** (`0.875rem`): Slider captions and the settings close control, ink-soft.
- **Action** (500): Primary and secondary start pills; size inherits.

### Named Rules
**The One Face Rule.** Every UI string is Hanken Grotesk. Segoe UI is the fallback stack, not a second voice.

**The Persian Room Rule.** The document is `lang="fa"` and `dir="rtl"`. Layout uses logical insets so corner chrome sits on the inline-start edge.

## Layout

The app is a single locked viewport: `100vw` by `100dvh`, overflow hidden, canvas stretched edge to edge. There is no page scroll, no content column, and no card grid.

The start overlay fills the viewport and centers a `min(34rem, 100%)` stack with `24px` padding. The stack is shifted down (`margin-top: 22vh`, `28vh` under `640px`) so the idle bubble remains visible in the upper field. Actions wrap with a `10px` gap.

After start, the HUD cluster sits at `inset-block-start` and `inset-inline-start` of `max(14px, safe-area)`, with `8px` between 44px circles. The settings panel opens below that cluster at `max(68px, safe-area + 54px)`, width `min(280px, 100vw - 28px)`. Play status sits under the HUD, centered, max `34rem`. The hint sits at the bottom, `max(18px, safe-area)`, max `36rem`. Horizontal hint and status insets are `16px`.

Rhythm is tight inside groups (`6px` slider stacks, `8px` HUD gap, `12px` slider top margin) and open across the canvas. The only layout breakpoint is `640px`. Canvas backing store caps device pixel ratio at 2.

## Elevation & Depth

Depth is atmospheric. The CSS room is a radial dusk. The canvas then paints webcam or demo sky, a dim wash driven by the sensory slider, and a radial vignette. Chrome lifts with one shared night shadow. The primary pill adds a warm cream shadow. Start type uses a dark text-shadow so it holds over the film. The bubble itself is lit on canvas: screen-blend bloom, translucent body, conic film, dual rim strokes, and specular arcs. There is no glass blur on panels.

### Shadow Vocabulary
- **Night lift** (`box-shadow: 0 18px 40px rgba(6, 4, 10, 0.38)`): Icon buttons and the settings panel.
- **Cream lift** (`box-shadow: 0 10px 24px rgba(231, 201, 164, 0.22)`): Primary start pill.
- **Title hold** (`text-shadow: 0 2px 22px rgba(8, 6, 12, 0.9)`): Start heading.
- **Lede hold** (`text-shadow: 0 2px 16px rgba(8, 6, 12, 0.88)`): Start lede.

### Named Rules
**The Atmosphere Rule.** Depth is dim, vignette, and canvas light. UI shadows stay soft night lifts with offset and blur; they do not become hard blocks or neon halos.

## Shapes

The signature silhouette is the bubble: a 72-point wobbling contour, stretched between palms, never a clipped circle in the play renderer. UI geometry is quieter and rounder. Icon buttons are circles. Start actions and the hint are pills. Play status uses a modest 14px corner. The settings panel is the only rectangular plate, at 18px. Palm markers are small stroked circles inside a warm-to-cyan radial glow. Borders are 1px hairlines. Icons are authored 24-viewBox strokes at 1.7 width, round caps and joins, 22px drawn size.

### Named Rules
**The Round Chrome Rule.** Controls are circles or pills. The sensory panel may be a soft rectangle; the play surface does not grow a card grid.

## Components

Quiet, tactile, and secondary to the film. Hover on buttons is a slight brightness lift (`filter: brightness(1.08)`). Disabled start actions drop to `0.6` opacity with a wait cursor. Focus is the gold outline.

### Buttons
- **Shape:** Pills (`999px`), minimum height `48px`, horizontal padding `20px`, weight 650.
- **Primary:** Cream vertical gradient (`cream-hi` to `cream-lo`), cream-ink type, warm lift shadow. Used for «شروع با وب‌کم».
- **Secondary:** Night fill at 55% opacity, cream type, hairline border. Used for «تست با ماوس».
- **Hover / Focus:** Brightness 1.08; gold 2px outline with 3px offset.
- **Icon:** 44px circles, night fill at 62% opacity, hairline, night lift, cream stroke icons. Sound waves drop to 0.2 opacity when muted (`aria-pressed="false"`).

### Settings panel
- **Corner Style:** Soft rectangle (`18px`).
- **Background:** Panel plum, hairline, night lift.
- **Internal Padding:** `16px 16px 18px`.
- **Header:** Title and a text close control on one baseline row, `12px` gap, `14px` below.
- **Sliders:** Label over native range, `6px` gap, full width, accent soap glow. Four live controls: pop stretch, iridescence, surface wobble, background dim.

### Hint and status
- **Hint:** Bottom-centered pill, night fill at 50% opacity, cream type, no pointer events. Opacity transition `280ms ease`, removed under reduced motion.
- **Play status:** Centered 14px toast, panel wash at 88% opacity, warm type, no pointer events.
- **Start status:** Warm `0.95rem` line under the actions, minimum height `1.6em`.

### Start overlay
Full-viewport veil, no card plate. Title, lede, two pills, status. Idle canvas preview keeps a bubble and two palm glows above the type.

### Navigation
There is no nav bar. Mode, mute, and settings live in the corner cluster. The mode control swaps camera and pointer strokes to match the active input.

### Soap bubble
Canvas-only signature. Held or floating film: screen bloom, clipped body gradient, conic cyan–magenta–violet–gold–mint wash scaled by iridescence, rotating film bands, dual hue-shifted rim, white specular arcs. Burst: expanding pale shockwave, droplets, mist, and sparks with hues from 170 across 160 degrees. Palm presence is a cream core fading to soap-glow fringe, plus a 16px cream ring.

## Do's and Don'ts

### Do:
- **Do** keep the canvas full-bleed and the bubble as the brightest object in the room.
- **Do** set Hanken Grotesk on every UI string, with English LTR and logical corner insets.
- **Do** paint thin-film color as cyan `#5af0ff`, magenta `#ff78dc`, violet `#aa82ff`, gold `#ffd66e`, and mint `#82ffc4`, with alpha driven by iridescence.
- **Do** use cream pills for the primary start action and night hairline pills or 44px circles for everything quieter.
- **Do** keep sensory tuning in the one 18px panel, live and reversible during play.
- **Do** show a gold 2px focus outline, offset 3px, and a mouse/touch path when the camera is unavailable.

### Don't:
- **Don't** introduce a dashboard, card grid, illustrated landing, or second type family.
- **Don't** use the film spectrum as button fills, panel decoration, or page chrome.
- **Don't** put a card plate behind the start title; the overlay is type on the night field.
- **Don't** replace the wobbling canvas contour with a static circular mask as the play bubble.
- **Don't** use hard offset block shadows or decorative glass blur on chrome.
- **Don't** hide mute, focus, or the non-camera demo path.
