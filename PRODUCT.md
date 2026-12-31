# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: Vite + vanilla TypeScript. The brief allowed React or vanilla TS and asked for whichever is cleanest and fastest; a single full-screen canvas loop with MediaPipe, physics, and Web Audio is simpler without a component framework.

## Users

Atena Safari, a designer, playing and tuning a sensory interactive prototype. She may use a laptop webcam or, when a camera is unavailable, a mouse or touch demo. [Inferred from the brief: the piece is designed for Atena Safari.]

## Product Purpose

«حباب بین دو دست» (Bubble Between Two Hands) is a playful webcam toy: two hands in front of the camera form, stretch, and pop a glowing soap bubble. Success is an immediately playable, tactile loop that feels alive in the first minute, including a mouse/touch fallback.

## Positioning

The bubble is a physical object held between the player's own palms, with stretch, wobble, tension, and burst driven by hand distance and speed. A neighboring AR filter or particle toy could not truthfully claim that palm-to-palm soap-bubble mechanic.

## Operating Context

Used in a browser, typically on a laptop, facing a webcam in ordinary room light. Camera permission and audio unlock happen on the start tap. A collapsible sensory panel lets Atena tune elasticity, iridescence, wobble, and background dim while playing.

## Capabilities and Constraints

- Mirrored webcam feed with MediaPipe HandLandmarker (`@mediapipe/tasks-vision`).
- Smoothed palm centers, two-hand form / stretch / pop, one-hand float and poke, clap-to-pop.
- Mouse and touch demo mode when the webcam is unavailable or declined.
- Canvas-rendered iridescent bubble, procedural Web Audio, mute toggle.
- English LTR UI, Hanken Grotesk, start overlay, adaptive hint, corner controls, sensory settings.
- No backend, no accounts, no saved scores.
- Open: public hosting URL depends on publish tooling available in this environment.

## Brand Commitments

- Name: «حباب بین دو دست» / Bubble Between Two Hands.
- Voice: warm, playful, concise Persian.
- Type: Hanken Grotesk with a clean fallback.
- Visual: atmospheric mirrored video, luminous iridescent soap bubble (cyan, magenta, violet, gold, mint).

## Evidence on Hand

No photography, brand marks, or prior UI. The live webcam image and the generated bubble are the only visuals. Do not invent testimonials, usage numbers, or partner logos.

## Product Principles

1. The bubble is the interface; chrome stays quiet.
2. Hands (or the demo pointer) must feel immediately connected to the bubble.
3. Slow play and fast play should feel different in stretch, sound, and burst.
4. The piece must be playable without a webcam.
5. Tuning stays live and reversible while the toy is running.

## Accessibility & Inclusion

Persian RTL layout, visible focus, mute control, and a non-camera demo path. Camera use is optional. Motion is the core of the toy; reduced-motion preference should still leave the bubble readable and the controls usable.
