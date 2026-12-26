# DefaultDynamic for [Spicetify](https://github.com/spicetify/cli) <a href="https://github.com/JulienMaille/spicetify-dynamic-theme/releases/latest"><img src="https://img.shields.io/github/release/JulienMaille/spicetify-dynamic-theme/all.svg"></a>

This is a tweaked version of the Default theme.  
The main differences are the automated light/dark toggle, the background cover and the dynamic highlight color, ie. it will match the current album art.

## Preview

![demo-base](./preview.gif)

## Install / Update

> [!IMPORTANT]
> Make sure you are using latest releases of Spicetify and [Spotify](https://www.spotify.com/us/download/other/).

#### Windows (PowerShell)

```powershell
Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/JulienMaille/spicetify-dynamic-theme/main/install.ps1" | Invoke-Expression
```

#### Linux/MacOS (Bash)

```bash
curl -fsSL https://raw.githubusercontent.com/JulienMaille/spicetify-dynamic-theme/main/install.sh | sh
```

#### Manual Install

1. Download the [Source code (zip)](https://github.com/JulienMaille/spicetify-dynamic-theme/archive/refs/heads/main.zip)
2. Extract the files to your [Spicetify/Themes folder](https://spicetify.app/docs/development/themes/) (rename the extracted folder to `DefaultDynamic`)
3. Copy `default-dynamic.js` and `Vibrant.min.js` to your [Spicetify/Extensions folder](https://spicetify.app/docs/advanced-usage/extensions#installing)
4. Run:

    ```
    spicetify config extensions default-dynamic.js extensions Vibrant.min.js
    spicetify config current_theme DefaultDynamic
    spicetify config color_scheme Dark-Base
    spicetify config inject_css 1 replace_colors 1
    spicetify apply
    ```

## Settings

- **Theme**: You can choose between `dark` and `light` theme in the Spicetify settings menu.
- **Animation**: You can toggle the animation on or off by changing the color scheme in the Spicetify settings menu.

## Performance

Same visuals, much less work per frame / per track change:

- **Recolour no longer waits on the network.** `songchange` used to `await` the album-info GraphQL request *before* extracting the highlight colour. Colour extraction now starts first; the album info only feeds the cosmetic `album • year` line, is cached per album (one request per album instead of one per track), and its date is patched in asynchronously.
- **No more polling for the now-playing `<img>`.** The Vibrant fallback used to poll up to 2.5s (10 × 250ms) before even starting. It now loads the cover once via CORS and proceeds immediately.
- **One cover decode instead of two downloads.** The 96px thumbnail (now drawn on a reused canvas) feeds both the CSS background and the Kawarp warp canvas. Kawarp downsamples every source to 128×128 internally, so it never needed its own full-size fetch of the same artwork — that second request/decode per track is gone, and cached tracks do zero work.
- **Kawarp render loop: ~30fps, capped resolution, paused when hidden.** The fullscreen WebGL warp (4 snoise evaluations + dither hash per pixel) now renders at ~30fps instead of 60fps (it is a slow-moving blur — indistinguishable), the canvas backing store is capped at ~0.55 Mpx, resize is debounced, and the loop stops completely while the window is hidden/minimised (no GPU/battery burn in the background).
- **Theme writes are deduplicated.** Applying the same palette + mode writes zero CSS variables (previously ~20 `setProperty` calls on the root on every track change / toggle pass). Within a flush, unchanged vars are also skipped.
- **Release check cached for 12h** in `localStorage` instead of hitting the GitHub API on every startup (with numeric version compare so 5.10 > 5.9 works).
- **Dead legacy CSS pruned.** The `:has()` / `[style*="background"]` rules that the stylesheet itself documented as matching nothing on Spotify 1.3.x (old `.main-topBar-container` / `.main-trackList-trackListHeader*` hooks) are removed — they cost style invalidation on every topbar/tracklist mutation while never matching. A duplicated NPV light-mode selector was merged. The fork targets current Spotify (1.3.x); use upstream for older builds.

Regression tests: `node tests/dj-background.test.js` and `node tests/perf-paths.test.js`.

## Uninstall

#### Windows (PowerShell)

```powershell
Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/JulienMaille/spicetify-dynamic-theme/main/uninstall.ps1" | Invoke-Expression
```

#### Linux/MacOS (Bash)

```bash
curl -fsSL https://raw.githubusercontent.com/JulienMaille/spicetify-dynamic-theme/main/uninstall.sh | sh
```

#### Manual Uninstall

```
spicetify config current_theme " " color_scheme " " extensions default-dynamic.js- extensions Vibrant.min.js-
spicetify apply
```

## Credits

Original theme and all design work: [JulienMaille/spicetify-dynamic-theme](https://github.com/JulienMaille/spicetify-dynamic-theme) (MIT). Upstream fixes also incorporated from [BotAlejandro/spicetify-dynamic-theme](https://github.com/BotAlejandro/spicetify-dynamic-theme).
