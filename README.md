# Flux Motion Studio · TGS Editor · ln-motion MCP

Two lightweight creative tools for Windows (also run in any Chromium browser) and an MCP server that lets AI assistants such as Claude drive them.

| | |
|---|---|
| **Flux Motion Studio** | A layer-based motion-design compositor: keyframes, 2.5D camera, effects, text animators, motion blur, video export with sound. |
| **TGS Editor** | An editor for Telegram animated stickers (`.tgs` / Lottie): recolor, add vector texts and details, OCR + smart text replace. |
| **ln-motion** | A dependency-free MCP server (Node.js) exposing 46 tools so an AI agent can open, edit, preview and export in both apps. |

![Flux Motion Studio](docs/flux-motion-studio.png)

## Features

### Flux Motion Studio
- Layers: text, shapes, solids, images, video, audio, Lottie/TGS, particles, null, adjustment and **3D camera** layers
- Keyframes with professional easing curves (expo, quart, back, elastic, bounce, hold), expressions (`wiggle()`, `loopOut()`, `time`…)
- **2.5D**: 3D layers (Z depth, X/Y rotation) projected through a perspective camera with dolly/orbit and **depth of field**
- **Per-letter / per-word text animators**: rise from behind a line mask, blur-in, scale, rotate, slide, wave
- Per-layer **motion blur** (shutter angle, sample count)
- 22 effects: glow, blur, directional & radial blur, drop shadow, outline, **3D extrude**, **bevel**, **shine sweep**, **light rays**, **lens flare**, **light leaks**, chroma key, color correction, gradient fill, vignette, film grain, RGB split, wave, mosaic, object removal patch…
- Track mattes (alpha/luma), blend modes, parenting, point tracker for video
- Audio layers (MP3/WAV/OGG/M4A) with fades, mixed into the export
- Export MP4 (H.264 + AAC) and WebM (VP9 + Opus) via WebCodecs, PNG frames
- Undo/redo, project save/load, autosave, JavaScript scripting console and plugin API

### TGS Editor
- Opens `.tgs` (gzip Lottie) and `.json`, shows the palette and replaces colors everywhere, hue/saturation/lightness
- Adds text converted to vector shapes (Telegram does not render Lottie text layers), 20 built-in vector details, SVG import
- 10 built-in animations, drag & drop on the canvas, undo/redo
- OCR (Tesseract, Russian + English) to find text drawn as shapes, then **smart replace** that keeps color, size, outline and the original animation
- Checks Telegram limits (512×512, ≤3 s, ≤64 KB)

### ln-motion MCP server
- Talks MCP (JSON-RPC over stdio) and runs a local bridge on `127.0.0.1:47821`; nothing leaves the machine
- Tools: `apps_launch`, `apps_reload`, `tgs_open/info/preview/set_color/add_text/add_detail/replace_text/save…`, `flux_project/add_layer/set_property/add_keyframes/add_effect/apply_preset/preview/export…`
- Previews come back as images, so the agent can look at its result before saving
- `apps_reload` updates the running program in place while keeping the open project

## Getting started

**Windows apps** — download `FluxMotionStudio.exe` and `TGS-Editor.exe` from [Releases](../../releases). They are single files; Microsoft Edge WebView2 Runtime (preinstalled on Windows 10/11) is required. The binaries are not code-signed, so SmartScreen may ask for confirmation.

**In a browser** — open `apps/Flux-Motion-Studio.html` or `apps/TGS-Editor.html` in Chrome or Edge (libraries load from a CDN).

**MCP server** (Node.js 18+), e.g. for Claude Code:

```bash
claude mcp add -s user ln-motion -- node /path/to/mcp/server.js
```

Put the two `.exe` files next to `server.js` (or set `LN_BIN`) so `apps_launch` can start them.

## Building the .exe from source

```powershell
cd desktop
./fetch-deps.ps1   # WebView2 SDK + JS libraries (once)
./build.ps1        # -> ../dist/FluxMotionStudio.exe, ../dist/TGS-Editor.exe
```

Uses the C# compiler that ships with Windows (.NET Framework 4.x) — no Visual Studio needed. The shell serves the HTML app from embedded resources and relays MCP bridge messages to the page.

## Project layout

```
apps/      the two applications (single-file HTML/JS)
desktop/   WebView2 Windows shell (C#), build scripts
mcp/       ln-motion MCP server (Node.js, no dependencies)
docs/      screenshots
```

## License

MIT — see [LICENSE](LICENSE). Third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

**RU:** Flux Motion Studio — программа для моушн-дизайна (слои, ключевые кадры, 2.5D-камера, эффекты, экспорт видео со звуком), TGS Editor — редактор анимированных стикеров Telegram, ln-motion — MCP-сервер, через который ИИ-ассистент (например, Claude) управляет обеими программами.
