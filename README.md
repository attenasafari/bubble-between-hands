# Bubble Between Two Hands

Live: https://attenasafari.github.io/bubble-between-hands/

A playful webcam soap-bubble toy. Bring two hands close in front of the camera to form a bubble, stretch it, and pop it. Mouse and touch demo mode works without a camera.

## Run

```bash
npm install
npm run dev
```

Open the local URL, then choose **Start with webcam** or **Try with mouse**. Camera access needs localhost or HTTPS.

## Build

```bash
npm run build
npm run preview
```

The production build uses relative asset paths (`base: './'`), so the `dist/` folder can be hosted at a GitHub Pages subpath such as `/bubble-between-two-hands/`. Include `.nojekyll` in the published site. `.github/workflows/deploy.yml` builds and publishes `dist/` with GitHub Pages.
