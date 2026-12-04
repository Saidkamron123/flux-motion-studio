#!/usr/bin/env node
// LN Motion MCP server: lets Claude drive "TGS Editor" and "Flux Motion Studio".
// - Talks MCP (JSON-RPC 2.0) over stdio.
// - Runs a local bridge on http://127.0.0.1:47821 that the apps long-poll for commands.
// No dependencies — plain Node.js (18+).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const PORT = +(process.env.LN_BRIDGE_PORT || 47821);
const HERE = __dirname;
const log = (...a) => process.stderr.write('[ln-motion] ' + a.join(' ') + '\n');

/* ------------------------------------------------------------------ bridge */
const apps = {};               // name -> { waiters:[{res,timer}], queue:[cmd], last }
const pending = new Map();     // id -> { resolve, reject, timer }
let seq = 0, bridgeError = null;
const APP_TITLES = { tgs: 'TGS Editor', flux: 'Flux Motion Studio' };
const EXE = { tgs: 'TGS-Editor.exe', flux: 'FluxMotionStudio.exe' };
const A = n => apps[n] || (apps[n] = { waiters: [], queue: [], last: 0 });
const CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Private-Network': 'true', 'Cache-Control': 'no-store',
};
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (u.pathname === '/poll') {
    const a = A(u.searchParams.get('app') || '?'); a.last = Date.now();
    if (a.queue.length) { res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(a.queue.shift())); }
    const w = { res, timer: null };
    const drop = () => { const i = a.waiters.indexOf(w); if (i >= 0) a.waiters.splice(i, 1); };
    w.timer = setTimeout(() => { drop(); if (!res.writableEnded) { res.writeHead(204, CORS); res.end(); } }, 20000);
    res.on('close', () => { clearTimeout(w.timer); drop(); });
    a.waiters.push(w); return;
  }
  if (u.pathname === '/result' && req.method === 'POST') {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', () => {
      res.writeHead(200, CORS); res.end('ok');
      try {
        const m = JSON.parse(Buffer.concat(chunks).toString('utf8')); const p = pending.get(m.id);
        if (p) { pending.delete(m.id); clearTimeout(p.timer); m.error ? p.reject(new Error(m.error)) : p.resolve(m.result); }
      } catch (e) { log('bad result:', e.message); }
    });
    return;
  }
  if (u.pathname === '/status') { res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(status())); }
  res.writeHead(404, CORS); res.end();
});
server.on('error', e => {
  bridgeError = e.code === 'EADDRINUSE'
    ? `Порт ${PORT} уже занят — вероятно, мост уже запущен в другом сеансе Claude. Закройте тот сеанс и переподключите MCP-сервер.`
    : e.message;
  log(bridgeError);
});
server.listen(PORT, '127.0.0.1', () => log('bridge listening on 127.0.0.1:' + PORT));

const connected = n => { const a = apps[n]; return !!a && (a.waiters.length > 0 || Date.now() - a.last < 25000); };
const status = () => ({ bridge: bridgeError ? 'error: ' + bridgeError : 'ok', port: PORT,
  apps: Object.fromEntries(Object.keys(APP_TITLES).map(k => [k, connected(k) ? 'connected' : 'not connected'])) });

function send(app, name, args = {}, timeout = 120000) {
  return new Promise((resolve, reject) => {
    if (bridgeError) return reject(new Error(bridgeError));
    if (!connected(app)) return reject(new Error(`${APP_TITLES[app]} не подключён. Вызовите apps_launch с app="${app}" (или попросите пользователя открыть программу) и повторите.`));
    const id = ++seq, cmd = { id, name, args }, a = A(app);
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Приложение не ответило вовремя (таймаут ' + Math.round(timeout / 1000) + ' с)')); }, timeout);
    pending.set(id, { resolve, reject, timer });
    const w = a.waiters.shift();
    if (w) { clearTimeout(w.timer); w.res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); w.res.end(JSON.stringify(cmd)); }
    else a.queue.push(cmd);
  });
}

/* ------------------------------------------------------------------ helpers */
const sleep = ms => new Promise(r => setTimeout(r, ms));
function resolvePath(p) {
  if (!p) throw new Error('Нужен путь к файлу');
  p = String(p).replace(/^~(?=[\\/]|$)/, os.homedir());
  return path.isAbsolute(p) ? p : path.join(os.homedir(), 'Documents', p);
}
function readB64(p) { const f = resolvePath(p); if (!fs.existsSync(f)) throw new Error('Файл не найден: ' + f); return { file: f, name: path.basename(f), b64: fs.readFileSync(f).toString('base64') }; }
function writeB64(p, b64) { const f = resolvePath(p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(b64, 'base64')); return { saved: f, bytes: fs.statSync(f).size }; }
const image = (b64, note) => ({ __mcp: [{ type: 'image', data: b64, mimeType: 'image/png' }, ...(note ? [{ type: 'text', text: note }] : [])] });
function findExe(app) {
  const cands = [process.env.LN_BIN, HERE, path.join(HERE, '..'), path.join(HERE, '..', 'dist')].filter(Boolean).map(d => path.join(d, EXE[app]));
  return cands.find(f => fs.existsSync(f));
}

/* ------------------------------------------------------------------ tool schema helpers */
const S = (type, description, extra = {}) => ({ type, description, ...extra });
const ANIMS = ['none', 'pulse', 'pop', 'bounce', 'float', 'shake', 'spin', 'heartbeat', 'fade', 'blink'];
const ITEM_PROPS = {
  x: S('number', 'Center X in sticker pixels (sticker is usually 512×512, 0 = left)'),
  y: S('number', 'Center Y in sticker pixels (0 = top)'),
  size: S('number', 'Text: font size in px. Detail: size of the shape in px'),
  color: S('string', 'Fill color #rrggbb'),
  stroke_color: S('string', 'Outline color #rrggbb'),
  stroke_width: S('number', 'Outline width in px (0 = none)'),
  rotation: S('number', 'Rotation in degrees'),
  opacity: S('number', 'Opacity 0..100'),
  animation: S('string', 'Built-in animation', { enum: ANIMS }),
  start_frame: S('number', 'Frame where the item appears (default: first frame)'),
  end_frame: S('number', 'Frame where the item disappears (default: last frame)'),
  flip: S('boolean', 'Mirror horizontally (details only)'),
  recolor: S('boolean', 'Details from SVG: true = paint whole detail with `color`, false = keep original colors'),
};
const tools = [];
function tool(name, description, properties, required, run) {
  tools.push({ name, description, inputSchema: { type: 'object', properties: properties || {}, required: required || [], additionalProperties: false }, run });
}
const pass = (app, name, timeout) => args => send(app, name, args, timeout);

/* ------------------------------------------------------------------ general tools */
tool('apps_status', 'Show which LN Motion apps (TGS Editor = "tgs", Flux Motion Studio = "flux") are open and connected to Claude.', {}, [], async () => status());
tool('apps_launch', 'Open TGS Editor ("tgs") or Flux Motion Studio ("flux") on the user\'s PC and wait until it connects.',
  { app: S('string', 'Which app', { enum: ['tgs', 'flux'] }) }, ['app'], async ({ app }) => {
    if (connected(app)) return APP_TITLES[app] + ' уже открыт и подключён.';
    const exe = findExe(app); if (!exe) throw new Error(`Не найден ${EXE[app]} рядом с сервером (${HERE}). Попросите пользователя открыть программу вручную.`);
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 40; i++) { await sleep(500); if (connected(app)) return APP_TITLES[app] + ' открыт и подключён.'; }
    throw new Error('Программа запущена, но не подключилась за 20 секунд.');
  });

tool('apps_reload', 'Reload the program code of an open app (after its files were updated in %LOCALAPPDATA%\\LNMotion\\www) WITHOUT closing the window. The open project/sticker, media and playhead are kept.',
  { app: S('string', 'Which app', { enum: ['tgs', 'flux'] }) }, ['app'], async ({ app }) => {
    await send(app, 'reload', {}, 20000);
    // the window stays connected while the page reloads; wait until the new page answers
    for (let i = 0; i < 20; i++) { await sleep(1000); try { await send(app, app === 'flux' ? 'capabilities' : 'list_shapes', {}, 3000); return APP_TITLES[app] + ' обновлён без закрытия окна, проект восстановлен.'; } catch {} }
    throw new Error('Программа перезагрузилась, но не подключилась за 20 секунд.');
  });
/* ------------------------------------------------------------------ TGS Editor */
tool('tgs_open', 'Open a .tgs (Telegram animated sticker) or Lottie .json file from disk in TGS Editor. Returns sticker info.',
  { path: S('string', 'Absolute path, or a path relative to the user\'s Documents folder') }, ['path'],
  async ({ path: p }) => { const f = readB64(p); return send('tgs', 'open', { name: f.name, b64: f.b64 }); });
tool('tgs_info', 'Get the current sticker state in TGS Editor: size, frames, palette colors (original → current), layers, added texts and details (with ids), recognized text.', {}, [], pass('tgs', 'info'));
tool('tgs_preview', 'Render a frame of the current sticker (with all edits) as a PNG image so you can see it.',
  { frame: S('number', 'Frame number (default: current)'), background: S('string', '"transparent", "white", "dark" or a #rrggbb color (default dark gray)') }, [],
  async a => { const r = await send('tgs', 'preview', a); return image(r.png, `Кадр ${r.frame} из ${r.frames}`); });
tool('tgs_set_color', 'Replace one palette color everywhere in the sticker. `from` must be an original palette color from tgs_info.',
  { from: S('string', 'Original color #rrggbb (from palette)'), to: S('string', 'New color #rrggbb, or empty to restore') }, ['from'], pass('tgs', 'set_color'));
tool('tgs_adjust', 'Global color correction of the whole sticker (0 = unchanged).',
  { hue: S('number', 'Hue shift -180..180°'), saturation: S('number', '-100..100'), lightness: S('number', '-100..100') }, [], pass('tgs', 'adjust'));
tool('tgs_reset_colors', 'Undo all palette and color-correction changes.', {}, [], pass('tgs', 'reset_colors'));
tool('tgs_add_text', 'Add a text caption (converted to vector shapes so Telegram shows it). Returns the new item id.',
  { text: S('string', 'Text, use \\n for new lines'), ...ITEM_PROPS }, ['text'], pass('tgs', 'add_text'));
tool('tgs_list_shapes', 'List built-in decorative shapes ("details") that can be added with tgs_add_detail.', {}, [], pass('tgs', 'list_shapes'));
tool('tgs_add_detail', 'Add a decorative vector detail from the built-in library (heart, star, sparkle, bubble, crown, fire...). Returns the new item id.',
  { shape: S('string', 'Shape id from tgs_list_shapes'), ...ITEM_PROPS }, ['shape'], pass('tgs', 'add_detail'));
tool('tgs_add_svg', 'Add an SVG image as a vector detail. Give either a file path or the SVG markup.',
  { path: S('string', 'Path to an .svg file'), svg: S('string', 'SVG markup'), name: S('string', 'Name for the detail'), ...ITEM_PROPS }, [],
  async a => { const args = { ...a }; if (a.path) { const f = resolvePath(a.path); args.svg = fs.readFileSync(f, 'utf8'); args.name = a.name || path.basename(f, '.svg'); } delete args.path; if (!args.svg) throw new Error('Нужен path или svg'); return send('tgs', 'add_svg', args); });
tool('tgs_add_sparkles', 'Add several twinkling sparkles around the sticker.', { count: S('number', 'How many (default 6)'), color: S('string', '#rrggbb') }, [], pass('tgs', 'add_sparkles'));
tool('tgs_update_item', 'Change an added text or detail (use ids from tgs_info). Only the given fields change.',
  { id: S('number', 'Item id'), text: S('string', 'New text (texts only)'), ...ITEM_PROPS }, ['id'], pass('tgs', 'update_item'));
tool('tgs_remove_item', 'Delete an added text or detail. For a text that replaced original text, the original comes back.', { id: S('number', 'Item id') }, ['id'], pass('tgs', 'remove_item'));
tool('tgs_recognize_text', 'Run OCR on the current frame to read text drawn as shapes in the sticker (Russian + English). Needs internet on first use.',
  { frame: S('number', 'Frame to read (default current)') }, [], pass('tgs', 'recognize_text', 300000));
tool('tgs_replace_text', 'Smart find & replace of text in the sticker: recognized (OCR) text drawn as shapes, added texts and text layers. Keeps color/size/outline. Run tgs_recognize_text first for shape text.',
  { find: S('string', 'Text to find (fuzzy, case-insensitive)'), replace: S('string', 'Replacement'), keep_case: S('boolean', 'Keep letter case pattern (default true)') }, ['find', 'replace'], pass('tgs', 'replace_text', 120000));
tool('tgs_hide_layer', 'Hide or show an original layer of the sticker (index from tgs_info).', { index: S('number', 'Layer index'), hidden: S('boolean', 'true = hide (default)') }, ['index'], pass('tgs', 'hide_layer'));
tool('tgs_undo', 'Undo the last change in TGS Editor.', {}, [], pass('tgs', 'undo'));
tool('tgs_redo', 'Redo in TGS Editor.', {}, [], pass('tgs', 'redo'));
tool('tgs_save', 'Save the edited sticker to disk as .tgs (for Telegram) or .json (Lottie). Reports size; Telegram requires ≤64 KB, 512×512, ≤3 s.',
  { path: S('string', 'Target file path (absolute or relative to Documents)'), format: S('string', 'tgs or json', { enum: ['tgs', 'json'] }) }, ['path'],
  async ({ path: p, format }) => { const fmt = format || (/\.json$/i.test(p) ? 'json' : 'tgs'); const r = await send('tgs', 'export', { format: fmt }); return { ...writeB64(p, r.b64), size_kb: r.size_kb, telegram_ok: r.telegram_ok, warnings: r.warnings }; });
tool('tgs_run_js', 'Advanced: run JavaScript inside TGS Editor (has access to its internal functions/state, e.g. texts, details, original, render()). Return a JSON-able value.',
  { code: S('string', 'Async function body; use `return` for the result') }, ['code'], pass('tgs', 'run_js'));

/* ------------------------------------------------------------------ Flux Motion Studio */
const LAYER = S('string', 'Layer id (number as string) or exact layer name');
tool('flux_capabilities', 'List what Flux Motion Studio supports: layer types and their properties, effects and their parameters, presets, easings, blend modes. Call this before building scenes.', {}, [], pass('flux', 'capabilities'));
tool('flux_project', 'Get the current composition and all layers with their property values, keyframes and effects.', {}, [], pass('flux', 'project'));
tool('flux_new_project', 'Start a new empty project.',
  { name: S('string', 'Composition name'), width: S('number', 'px'), height: S('number', 'px'), fps: S('number', 'Frames per second'), duration: S('number', 'Seconds'), background: S('string', '#rrggbb') }, [], pass('flux', 'new_project'));
tool('flux_comp_settings', 'Change composition settings of the current project.',
  { name: S('string', ''), width: S('number', ''), height: S('number', ''), fps: S('number', ''), duration: S('number', 'Seconds'), background: S('string', '#rrggbb') }, [], pass('flux', 'comp_settings'));
tool('flux_add_layer', 'Add a layer. Types: text, shape, solid, particles, null, adjust, camera (3D camera: position/z/rotX/rotY/zoom/focus/aperture). `props` uses property keys from flux_capabilities (e.g. {"text":"Hi","size":120,"fill":"#fff","position":[960,540]}).',
  { type: S('string', 'Layer type'), name: S('string', 'Layer name'), props: S('object', 'Initial property values'), in: S('number', 'Start time, s'), out: S('number', 'End time, s'), parent: LAYER, blend: S('string', 'Blend mode'), threeD: S('boolean', '3D layer'), motion_blur: S('boolean', 'Motion blur') }, ['type'], pass('flux', 'add_layer'));
tool('flux_set_layer', 'Change layer settings: name, timing, parent, blend mode, track matte, visibility, order.',
  { layer: LAYER, name: S('string', ''), in: S('number', 's'), out: S('number', 's'), parent: S('string', 'Parent layer id/name, or "" for none'), blend: S('string', ''), matte: S('string', '"", alpha, alphaInv, luma, lumaInv'), visible: S('boolean', ''), index: S('number', 'New position in the layer stack (0 = top)'), threeD: S('boolean', 'Make it a 3D layer (props z, rotX, rotY; seen through the camera layer with perspective and depth of field)'), motion_blur: S('boolean', 'Per-layer motion blur') }, ['layer'], pass('flux', 'set_layer'));
tool('flux_set_property', 'Set a property of a layer (or of one of its effects). With `time` it creates/updates a keyframe at that time (animation); without `time` it sets a static value.',
  { layer: LAYER, prop: S('string', 'Property key, e.g. position, scale, rotation, opacity, fill, size, text'), value: { description: 'Value: number, [x, y] array, "#rrggbb" color, text or boolean' }, time: S('number', 'Seconds (optional, makes a keyframe)'), ease: S('string', 'Easing to the next keyframe'), effect: S('string', 'Effect id or type if the property belongs to an effect') }, ['layer', 'prop', 'value'], pass('flux', 'set_property'));
tool('flux_add_keyframes', 'Add several keyframes to one property at once.',
  { layer: LAYER, prop: S('string', 'Property key'), effect: S('string', 'Effect id/type (optional)'), replace: S('boolean', 'Remove existing keyframes first'),
    keyframes: S('array', 'List of {time, value, ease}', { items: { type: 'object', properties: { time: { type: 'number' }, value: {}, ease: { type: 'string' } }, required: ['time', 'value'] } }) }, ['layer', 'prop', 'keyframes'], pass('flux', 'add_keyframes'));
tool('flux_set_expression', 'Attach an expression to a property, e.g. "wiggle(2, 30)", "value + time*90", "loopOut()". Empty string removes it.',
  { layer: LAYER, prop: S('string', ''), code: S('string', 'Expression'), effect: S('string', 'Effect id/type (optional)') }, ['layer', 'prop', 'code'], pass('flux', 'set_expression'));
tool('flux_add_effect', 'Add an effect to a layer (glow, blur, shadow, chroma, gradient, ... see flux_capabilities). Returns effect id.',
  { layer: LAYER, effect: S('string', 'Effect type'), params: S('object', 'Parameter values') }, ['layer', 'effect'], pass('flux', 'add_effect'));
tool('flux_remove_effect', 'Remove an effect from a layer.', { layer: LAYER, effect: S('string', 'Effect id or type') }, ['layer', 'effect'], pass('flux', 'remove_effect'));
tool('flux_delete_layer', 'Delete a layer.', { layer: LAYER }, ['layer'], pass('flux', 'delete_layer'));
tool('flux_apply_preset', 'Apply a ready-made animation preset (fade in, slide, pop, typewriter, wiggle...) to a layer at a time.',
  { layer: LAYER, preset: S('string', 'Preset name or index from flux_capabilities'), time: S('number', 'Seconds (default current time)') }, ['layer', 'preset'], pass('flux', 'apply_preset'));
tool('flux_set_time', 'Move the playhead.', { time: S('number', 'Seconds') }, ['time'], pass('flux', 'set_time'));
tool('flux_import', 'Import a file from disk into the project as a layer: image, video, .tgs/.json Lottie, or a font (.ttf/.otf).',
  { path: S('string', 'File path') }, ['path'], async ({ path: p }) => { const f = readB64(p); return send('flux', 'import', { name: f.name, b64: f.b64 }, 300000); });
tool('flux_preview', 'Render a frame of the composition as a PNG image so you can see it.',
  { time: S('number', 'Seconds (default current)'), scale: S('number', 'Resolution scale 0.1..1 (default 0.5)') }, [],
  async a => { const r = await send('flux', 'preview', a, 60000); return image(r.png, `Время ${r.time} с`); });
tool('flux_export', 'Render the composition to a video file (mp4 / webm) or the current frame to PNG and save it to disk. Can take a while.',
  { path: S('string', 'Target file path (.mp4, .webm or .png)'), format: S('string', 'mp4, webm, webmA (transparent if supported), png', { enum: ['mp4', 'webm', 'webmA', 'png'] }), scale: S('number', 'Resolution scale, default 1'), mbps: S('number', 'Bitrate Mbit/s'), from: S('number', 'Start s'), to: S('number', 'End s') }, ['path'],
  async a => { const fmt = a.format || (/\.webm$/i.test(a.path) ? 'webm' : /\.png$/i.test(a.path) ? 'png' : 'mp4'); const r = await send('flux', 'export', { ...a, format: fmt }, 3600000); return { ...writeB64(a.path, r.b64), frames: r.frames, audio: r.audio }; });
tool('flux_save_project', 'Save the project (.fluxproj) to disk. Videos are referenced by name and not embedded.', { path: S('string', 'Target path') }, ['path'],
  async ({ path: p }) => { const r = await send('flux', 'save_project', {}); return writeB64(p, Buffer.from(r.json, 'utf8').toString('base64')); });
tool('flux_open_project', 'Open a .fluxproj project file from disk.', { path: S('string', 'File path') }, ['path'],
  async ({ path: p }) => { const f = resolvePath(p); return send('flux', 'open_project', { json: fs.readFileSync(f, 'utf8') }); });
tool('flux_run_script', 'Run an automation script with the app\'s scripting API (`app.addLayer`, `app.key`, `app.set`, `app.addEffect`, `app.layers()`, `app.comp()`...).',
  { code: S('string', 'JavaScript; use `return` for a result') }, ['code'], pass('flux', 'run_script'));
tool('flux_undo', 'Undo the last change in Flux Motion Studio.', {}, [], pass('flux', 'undo'));
tool('flux_redo', 'Redo in Flux Motion Studio.', {}, [], pass('flux', 'redo'));
tool('flux_run_js', 'Advanced: run JavaScript inside Flux Motion Studio with access to its internals (P, newLayer, addKey, refreshAll...).', { code: S('string', 'Async function body') }, ['code'], pass('flux', 'run_js'));

/* ------------------------------------------------------------------ MCP over stdio */
const INSTRUCTIONS = `Controls two desktop apps on the user's Windows PC:
• TGS Editor (tools tgs_*) — edits Telegram animated stickers (.tgs): recolor, add texts and decorative details, OCR + replace text, save .tgs.
• Flux Motion Studio (tools flux_*) — motion-design compositor: layers, keyframes, effects, presets, video export.
The app must be open: check apps_status, use apps_launch if needed. After edits, look at the result with tgs_preview / flux_preview before saving. Paths may be absolute or relative to the user's Documents folder.`;
function write(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
async function handle(m) {
  const { id, method, params } = m;
  try {
    if (method === 'initialize') return write({ jsonrpc: '2.0', id, result: { protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'ln-motion', version: '1.0.0' }, instructions: INSTRUCTIONS } });
    if (method === 'tools/list') return write({ jsonrpc: '2.0', id, result: { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    if (method === 'tools/call') {
      const t = tools.find(x => x.name === params.name);
      if (!t) return write({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Unknown tool: ' + params.name }], isError: true } });
      try {
        const r = await t.run(params.arguments || {});
        const content = r && r.__mcp ? r.__mcp : [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r ?? { ok: true }, null, 1) }];
        return write({ jsonrpc: '2.0', id, result: { content } });
      } catch (e) { return write({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Ошибка: ' + e.message }], isError: true } }); }
    }
    if (method === 'ping') return write({ jsonrpc: '2.0', id, result: {} });
    if (id !== undefined && id !== null && method) write({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } });
  } catch (e) { if (id !== undefined) write({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } }); }
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    handle(m);
  }
});
process.stdin.on('end', () => process.exit(0));
