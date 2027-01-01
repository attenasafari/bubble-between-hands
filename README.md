# Bubble Between Two Hands

Live: https://attenasafari.github.io/bubble-between-hands/

A playful webcam soap-bubble toy. Bring both palms together to birth a small bubble, then pull apart to grow it. The bubble floats between the hands and pops when a palm reaches the side of the frame. Mouse and touch demo mode works without a camera: drag sideways to pull the simulated palms apart.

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
