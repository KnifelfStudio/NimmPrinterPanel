# Niimbot N1 标签编辑器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A desktop Chrome/Edge web app to design labels (text, QR, barcode, image, shapes, time, serial) in an official-app style and print them to a Niimbot N1 over USB (Web Serial) or Bluetooth, with templates and batch printing.

**Architecture:** React owns a JSON document model (all geometry in printer dots); Fabric.js is an imperative view synced from it. One pure raster pipeline (`renderBitmap`) feeds preview, thumbnails and print. A `Transport` abstraction (serial / BLE) sits under a printer client that speaks the Niimbot packet protocol.

**Tech Stack:** Vite, React, TypeScript, Vitest, Fabric.js v6, bwip-js, zustand (state), idb (IndexedDB), papaparse (CSV), `@mmote/niimbluelib` (protocol — subject to Task 1).

**Spec:** `docs/superpowers/specs/2026-12-13-niim-n1-editor-design.md` (top-level, wins on conflicts) and `docs/superpowers/specs/2026-12-13-ui-design.md` (UI detail, section numbers `§n` below refer to it). Visual reference: `docs/superpowers/design/mockup.html`.

## Global Constraints

- Chrome/Edge desktop only; served from `localhost` (`vite` dev / `vite preview`); no backend, no PWA.
- UI language Simplified Chinese; light theme only; mono 1-bit output, no colour.
- Canvas/model unit = printer dot; **1 dot = 0.125 mm (8 dots/mm, 203 dpi)**; all positions/sizes are integers in dots; UI shows mm with 1 decimal. Zoom is whole-number steps (100% = 1 dot per CSS px).
- Default stock **14 × 30 mm 透明, die-cut only → 112 × 240 dots**; no continuous tape.
- Font size unit **pt** (1 pt = 203/72 ≈ 2.82 dots).
- Barcode module ≥ 2 dots and QR module ≥ 3 dots recommended; codes rotate only in 90° steps and are never free-scaled (D10).
- Warnings never block printing (D11).
- Preview, thumbnails and print all use `renderBitmap` (D6).
- Document model is the save format; never use Fabric `toJSON`/`loadFromJSON` (§16.1). `objectCaching: false` on custom objects.
- Bundle an OFL-licensed ~12-dot pixel CJK font (candidate: Zpix; confirm its licence file before bundling) plus system fonts and user font upload.
- Tests: Vitest unit tests only; printing verified manually on the owner's N1 (`/dev/cu.usbmodemN1_<序列号>` when connected).
- Frequent commits; never commit `node_modules`, `dist`.

## Review Focus

1. Empty or invalid code content (empty QR text, EAN13 with letters, text too long for the label) → no exception, an element-level warning, and nothing wrong printed silently. (Task 5, 11)
2. CSV/paste edge cases: GBK-encoded Chinese Excel export, quoted commas, blank lines, ragged rows, duplicate headers. (Task 15)
3. Unknown `{列名}` tokens and rows with empty cells → warning and literal/empty output, never a crash. (Tasks 4, 11)
4. Printer disconnect / cover open / out of labels mid-batch → job stops, reports the last confirmed label, offers "重打第 N 张 / 从第 N+1 张继续". (Task 13)
5. Degenerate geometry: zero/negative-size elements, elements entirely outside the label, 0 copies, labels wider than the printhead. (Tasks 3, 7, 11)

---

## File Structure

```
package.json  vite.config.ts  tsconfig.json  index.html  .gitignore
spike/                         throwaway hardware probe (Task 1), not shipped
src/main.tsx  src/App.tsx
src/model/types.ts             §15 types verbatim
src/model/defaults.ts          newDoc(), newElement(type, at)
src/model/history.ts           coalescing undo/redo (pure)
src/model/store.ts             zustand store: doc, selection, actions, history
src/core/units.ts              dot/mm/pt conversions, snapping
src/core/resolve.ts            token/time/serial content resolution
src/core/codes.ts              bwip-js wrapper for QR/barcode bitmaps + validation
src/core/textLayout.ts         pure text layout used by LabelText
src/core/bitmap.ts             Bitmap1 + threshold/mirror/rotate/fitHead/offset
src/core/warnings.ts           pure warning engine
src/core/csv.ts                paste/CSV parsing with encoding fallback
src/canvas/objects/{LabelText,LabelBitmap,LabelLine}.ts, factory.ts
src/canvas/render.ts           renderBitmap()
src/canvas/{CanvasView.tsx,sync.ts,snap.ts,PixelPreview.tsx}
src/ui/…                       TopBar, LeftPanel/*, RightPanel/*, dialogs, tokens.css
src/printer/{transport.ts,serial.ts,ble.ts,client.ts,job.ts}
src/storage/{db.ts,templates.ts,fonts.ts}
```
Tests sit beside the file as `*.test.ts`.

---

### Task 0: Scaffold

**Files:** Create `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `.gitignore`, `src/main.tsx`, `src/App.tsx`, `src/smoke.test.ts`.

**Produces:** `npm run dev`, `npm test` (Vitest, jsdom), `npm run build`.

- [ ] **Step 1:** Scaffold Vite React-TS; add deps `fabric@^6 bwip-js zustand idb papaparse` and dev deps `vitest jsdom @types/papaparse`; `.gitignore` covers `node_modules dist`.
- [ ] **Step 2:** `src/smoke.test.ts`: `expect(1+1).toBe(2)`; run `npm test` → PASS.
- [ ] **Step 3:** Run `npm run build` → succeeds; `npm run dev` serves a blank "N1 标签" page.
- [ ] **Step 4:** Commit `chore: scaffold vite react ts`.

### Task 1: Hardware spike (owner at the printer)

Throwaway; answers the open protocol questions before anything depends on them.

**Files:** Create `spike/index.html`, `spike/spike.ts` (own vite entry, not imported by `src/`), `docs/superpowers/specs/n1-protocol-facts.md`.

**Produces:** `n1-protocol-facts.md` stating, with evidence: (a) is the N1 in `@mmote/niimbluelib`'s model table and does the lib work over a browser Web Serial and Web Bluetooth transport — **decision: use the lib, or implement the packet protocol ourselves behind `Transport`**; (b) printhead width in dots; (c) print direction (which image axis is the feed axis, mirrored or not); (d) density range + default; (e) speed setting yes/no; (f) battery and labels-remaining readable over USB yes/no; (g) label-type value for 透明 stock; (h) measured unprintable bands on 14 mm tape.

- [ ] **Step 1:** Read niimbluelib's README/source for N1 support; write findings to the facts file.
- [ ] **Step 2:** Spike page: "连接 USB" via `navigator.serial.requestPort()`, send the lib's handshake/info commands, print the model/battery/RFID info on the page.
- [ ] **Step 3:** Print a test bitmap (border + diagonal + "N1" + an asymmetric arrow) on the real 14×30 stock; ask the owner to describe orientation, cutoff and margins; record (b)(c)(h) in the facts file.
- [ ] **Step 4:** Ask the owner to try Bluetooth the same way; record result.
- [ ] **Step 5:** Update the design doc's/UI spec's unprintable-band assumption (UI spec §1) with the measured value. Commit `docs: n1 protocol facts + spike`.

### Task 2: Units and geometry

**Files:** Create `src/core/units.ts`, `src/core/units.test.ts`.

**Produces:**
```ts
export const DOTS_PER_MM = 8;
export const mmToDots: (mm: number) => number;      // rounds to integer dots
export const dotsToMm: (d: number) => number;
export const ptToDots: (pt: number) => number;      // pt * 203/72
export const dotsToPt: (d: number) => number;
export const snapDot: (v: number) => number;        // Math.round
export const labelSizeDots: (l: Doc['label']) => { w: number; h: number }; // orientation-aware
```

- [ ] **Step 1:** Tests: `mmToDots(14)===112`, `mmToDots(30)===240`, `dotsToMm(112)===14`, `ptToDots(7.5)` rounds to 21 (±1), `labelSizeDots({widthMm:14,lengthMm:30,orientation:'h'})` → `{w:240,h:112}` and `'v'` → `{w:112,h:240}`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: unit helpers`.

### Task 3: Document model, defaults, history

**Files:** Create `src/model/types.ts` (copy §15 types verbatim, export all), `src/model/defaults.ts`, `src/model/history.ts`, `src/model/store.ts`; tests `defaults.test.ts`, `history.test.ts`.

**Produces:**
```ts
newDoc(): Doc   // 14×30 clear, 'h', density from facts file default, mirror false, elements []
newElement(type: El['type'], center: {x:number;y:number}): El  // sensible defaults per §7 (text "双击编辑"→"文本", qr module auto ecc M, barcode code128 module 2 height 2.5 mm...)
class History { push(doc: Doc, key?: string): void; undo(): Doc|undefined; redo(): Doc|undefined; canUndo: boolean; canRedo: boolean }
// push with the same `key` within `windowMs` (default 600) replaces the top entry (coalescing, §16.4); cap 100.
useStore: { doc, selectedIds, set/commit(doc, coalesceKey?), select(ids), add(el), update(id, patch), remove(ids), reorder, undo(), redo() }
```

- [ ] **Step 1:** Tests: `newDoc().elements` empty and label 14/30; `newElement('barcode',c)` has `module>=2`; History: 3 pushes → undo twice returns the first doc; push with same key within window coalesces (one undo returns pre-burst doc); 101 pushes keep 100; redo cleared by a new push after undo.
- [ ] **Step 2:** FAIL → **Step 3:** implement (pure `History`, `structuredClone` snapshots) and zustand store wiring → **Step 4:** PASS → **Step 5:** Commit.

### Task 4: Content resolution (tokens, time, serial)

**Files:** Create `src/core/resolve.ts`, `src/core/resolve.test.ts`.

**Produces:**
```ts
type ResolveCtx = { row?: Record<string,string>; now: Date; serialIndex: number };
resolveContent(el: El, ctx: ResolveCtx): { text: string; unknownTokens: string[] }
// text/qr/barcode: substitute {列名} from row; unknown tokens stay literal and are reported
// time: format with tokens yyyy MM dd HH mm ss (+ source 'fixed' uses el.fixed), offset {n,unit} applied
// serial: prefix + zero-padded (start + serialIndex*step, `digits`) + suffix; carryOver=false wraps within digits
```

- [ ] **Step 1:** Tests: `{品名}` with row `{品名:'螺丝'}` → "螺丝"; `{缺}` → text unchanged `"{缺}"`, `unknownTokens==['缺']`; empty cell → ""; time `yyyy-MM-dd` at 2026-12-13 with offset +1d → "2026-12-14"; serial start 1 step 1 digits 3 index 2 prefix "A-" → "A-003"; digits 3 start 999 index 1 carryOver false → "000".
- [ ] **Step 2–5:** FAIL → implement → PASS → Commit.

### Task 5: Code generation (QR / barcode) and validation

**Files:** Create `src/core/codes.ts`, `src/core/codes.test.ts`.

**Produces:**
```ts
type CodeResult = { ok: true; canvas: HTMLCanvasElement | OffscreenCanvas; modules: number; wDots: number; hDots: number }
                | { ok: false; reason: 'empty' | 'invalid' | 'toolong'; message: string };
makeQr(text: string, ecc, moduleDots: number|'auto', quietModules: number, maxWDots: number): CodeResult
makeBarcode(symbology, text, moduleDots: 1|2|3|4, heightDots: number, showText: boolean, textSizePt: number): CodeResult
qrStats(text, ecc): { modules: number } | null
```
Output has exactly 1 canvas px = 1 dot horizontally (§16.2); quiet zone drawn as padding.

- [ ] **Step 1:** Tests (jsdom canvas is unavailable → test the layer that doesn't need a canvas by having a `rawQr`/`rawBarcode` helper returning module matrix/bar widths via `bwipjs.raw`): `makeQr('', …)` → `{ok:false, reason:'empty'}`; `makeBarcode('ean13','12345678901X',…)` → `reason:'invalid'`; `makeBarcode('ean13','5901234123457',…)` ok; `qrStats('https://a.b','M').modules === 25`; `makeBarcode('code128','AB',…)` width in dots = (bars width in modules) × module.
- [ ] **Step 2–5:** FAIL → implement (catch every bwip-js throw → `ok:false`) → PASS → Commit.

### Task 6: Text layout

**Files:** Create `src/core/textLayout.ts`, `src/core/textLayout.test.ts`.

**Produces:**
```ts
type Measure = (grapheme: string, style: TextStyle) => number;   // injected; px/dots
layoutText(text: string, style: TextStyle, box: {w:number;h:number}, measure: Measure):
  { lines: { glyphs: { ch: string; x: number; y: number }[]; w: number }[]; fontDots: number; overflow: boolean }
```
Implements §16.2 text row: `Intl.Segmenter` word breaks (按单词换行 on) vs any grapheme (off), letter/line spacing in mm→dots, line height 1.2 em, align left/center/right/justify, valign, vertical (竖排) columns right→left, `autoFit` binary-search down to 4 pt.

- [ ] **Step 1:** Tests with a fake monospaced `measure` (each grapheme = fontDots wide): wrap "ABCDEF" in a box 3 glyphs wide → 2 lines; center-aligned line x offset = (box.w - line.w)/2; `valign:'middle'` centres the block; `vertical:true` places 2nd char below the 1st in the same column; `autoFit` shrinks until `overflow===false` and never below 4 pt; letterMm adds `mmToDots(letterMm)` between glyphs; empty text → `lines:[]`, no throw; zero-size box → `overflow:true`, no throw.
- [ ] **Step 2–5:** FAIL → implement → PASS → Commit.

### Task 7: Bitmap ops and print preparation

**Files:** Create `src/core/bitmap.ts`, `src/core/bitmap.test.ts`.

**Produces:**
```ts
type Bitmap1 = { w: number; h: number; data: Uint8Array };   // 1 byte per dot, 1 = black
fromImageData(img: {width:number;height:number;data:Uint8ClampedArray}, threshold=128): Bitmap1
mirrorH(b: Bitmap1): Bitmap1
rotate(b: Bitmap1, deg: 0|90|180|270): Bitmap1
fitToHead(b: Bitmap1, headDots: number, offsetDots: number): Bitmap1   // crop/pad cross-feed axis centred, then shift by offset
toPacked(b: Bitmap1): Uint8Array[]                                      // MSB-first 1bpp rows, as the protocol wants
```
Axis/direction conventions come from `n1-protocol-facts.md`.

- [ ] **Step 1:** Tests: luminance 127→black, 128→white; mirrorH of `[1,0,0]` row → `[0,0,1]`; rotate 90 of a 2×3 bitmap has w=3,h=2 and the expected pixel mapping; rotate 4× 90 equals identity; `fitToHead` of 112-wide into head 96 crops 8 each side; into head 120 pads 4 each side; offset +2 shifts content by 2 dots with white fill; `toPacked` of 10 dots yields 2 bytes/row with trailing bits 0; zero-size bitmap → no throw.
- [ ] **Step 2–5:** FAIL → implement → PASS → Commit.

### Task 8: Fabric objects and `renderBitmap`

**Files:** Create `src/canvas/objects/LabelText.ts`, `LabelBitmap.ts`, `LabelLine.ts`, `src/canvas/objects/factory.ts`, `src/canvas/render.ts`; test `src/canvas/render.test.ts` (pure parts only).

**Produces:**
```ts
createObject(el: El, ctx: ResolveCtx): FabricObject   // LabelText for text/time/serial; LabelBitmap for qr/barcode/image; Rect/Ellipse/LabelLine for shapes (stroke offset rule §16.2)
updateObject(obj: FabricObject, el: El, ctx: ResolveCtx): void
renderBitmap(doc: Doc, opts: { row?: Record<string,string>; serialIndex?: number; now: Date }): Promise<Bitmap1>
// steps 1–4 of §16.3: resolve → StaticCanvas(W,H) at zoom 1, white → render → threshold → mirror if label.mirror
```
`await document.fonts.load(...)` for every used font before rendering (§16.2 Fonts).

- [ ] **Step 1:** Unit-test what doesn't need a real canvas: `factory` maps each `El['type']` to the right class name; geometry round-trips (`w`,`h` baked from scale, integers); `renderBitmap` size equals `labelSizeDots` (jsdom skipped if canvas absent — gate with `describe.runIf(hasCanvas)` and cover rendering in the manual checklist, Task 17).
- [ ] **Step 2:** Implement `LabelText._render` using `layoutText` + `ctx.measureText`; 反白 fills the box then draws white; underline/strike are rects ≥ 1 dot. `LabelBitmap._render` sets `imageSmoothingEnabled=false`, draws the cached code/image canvas; QR/barcode regenerate only when inputs change; invalid codes render a hatched placeholder.
- [ ] **Step 3:** Implement `renderBitmap`; **Step 4:** tests PASS; **Step 5:** Commit.

### Task 9: Canvas view (sync, zoom, selection, snapping)

**Files:** Create `src/canvas/CanvasView.tsx`, `sync.ts`, `snap.ts`, `src/canvas/snap.test.ts`.

**Consumes:** store (Task 3), `createObject/updateObject` (Task 8), units (Task 2).
**Produces:** `<CanvasView/>`; `sync(canvas, doc, ctx)` diffing by `id`; `snapMove(rect, others, labelRect, zoom): { x:number; y:number; guides: Guide[] }`; `fitZoom(viewport, label): number` (largest whole step that fits).

Behaviour per §6 and §16.1: one Fabric canvas, whole-number zoom via `viewportTransform`, paper/bands/安全区/grid in `before:render`, guides/badges in `after:render`, `object:modified` writes geometry back baked to whole dots, selection ↔ store, multi-select hides controls, code elements lock rotation/free scaling, Alt bypasses snap, keyboard (Delete, arrows = 1 dot / Shift 8 dots, Ctrl+D/Z/Shift+Z/C/V/S — all ignored while an input or IME composition has focus, §11).

- [ ] **Step 1:** Tests: `fitZoom({w:1000,h:600},{w:240,h:112}) === 4` (largest integer fitting with padding per §6); `snapMove` snaps to label centre within `6/zoom` dots and returns a centre guide; farther than threshold → unchanged; Alt flag disables.
- [ ] **Step 2–5:** FAIL → implement → PASS → Commit. Then manually: `npm run dev`, add an element via a temporary button, drag/resize/undo — confirm it matches the mockup canvas.

### Task 10: App shell and left panel

**Files:** Create `src/ui/tokens.css` (tokens from §13), `src/ui/TopBar.tsx`, `src/ui/LeftPanel/{index,AddElements,Templates,DataSource}.tsx`, update `src/App.tsx`.

Layout per §3–§5 and `mockup.html`: top bar (undo/redo/clear, label-stock selector, connection chip placeholder, 保存/打印), left tabs 添加元素 (v1 tiles only: 文本, 图片, 时间, 条形码, 二维码, 序列号, 边框, 形状), 模板, 数据源 (stubs filled in Tasks 14–15). Clear asks confirmation.

- [ ] **Step 1:** Component test (Testing Library not installed → test the store actions the tiles call): `add('qr')` puts a qr element centred and selected; Clear resets elements and is undoable.
- [ ] **Step 2–5:** Implement → manual check against mockup → Commit.

### Task 11: Right panel — 标签设置 and per-element panels

**Files:** Create `src/ui/RightPanel/{index,LabelSettings,TextPanel,QrPanel,BarcodePanel,ImagePanel,ShapePanel,TimePanel,SerialPanel,AlignTab}.tsx`, `src/ui/controls/{Stepper,Slider,Toggle,SegButtons}.tsx`.

Content per §7 for each element type: tabs 内容/样式/字体/对齐; 样式 has B/U/S/I, direction, 黑字/白字/反白, pt slider with −/+, h/v align, 字距/行距, 按单词换行; 对齐 has align-to-label, nudge, distribute (multi-select), 镜像. QR/barcode panels show live stats (`qrStats`, e.g. "29 模块 × 3 点 ≈ 10.9 mm") and module-size selectors. Edits go through `store.update(id, patch)` with coalescing keys (sliders release, typing 500 ms).

- [ ] **Step 1:** Tests for the pure pieces: align-to-label (`alignToLabel(el, label, 'hcenter')` sets `x=(W-w)/2` rounded), `distribute(els,'h')` equalises gaps, nudge clamps nothing and moves 1 dot; `pt` slider value round-trips through `ptToDots`.
- [ ] **Step 2–5:** FAIL → implement logic in `src/core/arrange.ts` → PASS → build panels → manual check vs mockup → Commit.

### Task 12: Warnings engine

**Files:** Create `src/core/warnings.ts`, `src/core/warnings.test.ts`; UI badges in `CanvasView` after-render + status-bar count.

**Produces:**
```ts
type Warning = { elementId: string; code: 'text-small'|'outside'|'overflow'|'module-small'|'quiet-overlap'|'code-invalid'|'font-missing'|'field-missing'|'empty'; message: string };
computeWarnings(doc: Doc, ctx: { headDots: number; fontsAvailable: (f:string)=>boolean; columns?: string[] }): Warning[]
```
Messages per §8.

- [ ] **Step 1:** Tests: text at 3 pt → `text-small`; element entirely right of label → `outside`; QR with module 2 → `module-small`; barcode ean13 with letters → `code-invalid`; `{缺}` not in columns → `field-missing`; empty QR text → `empty`; zero-size element → no throw and `outside`/`empty` not both duplicated; label wider than head → no crash. Warnings never mutate doc.
- [ ] **Step 2–5:** FAIL → implement → PASS → wire UI → Commit.

### Task 13: Printer transport and client

**Files:** Create `src/printer/transport.ts`, `serial.ts`, `ble.ts`, `client.ts`, `job.ts`; tests `client.test.ts`, `job.test.ts` with a fake `Transport`.

**Produces:**
```ts
interface Transport { kind: 'serial'|'ble'; open(): Promise<void>; close(): Promise<void>; write(d: Uint8Array): Promise<void>; onData(cb:(d:Uint8Array)=>void): () => void; onClose(cb:()=>void): () => void }
type PrinterInfo = { model: string; headDots: number; battery?: number; labelsLeft?: number };
class PrinterClient { connect(t: Transport): Promise<PrinterInfo>; disconnect(): Promise<void>; state: 'idle'|'connecting'|'ready'|'printing'|'error';
  print(labels: Bitmap1[], o: { density:number; speed?:number; labelType:'gap'|'transparent'; headDots:number; offsetDots:number; signal?: AbortSignal },
        onProgress:(done:number)=>void): Promise<{ printed: number; error?: PrintError }> }
type PrintError = { code: 'disconnected'|'cover-open'|'no-labels'|'timeout'|'aborted'|'other'; message: string }
expandJobs(doc: Doc, o: { copies: number; now: Date }): Array<{ rowIndex?: number; serialIndex: number }>   // §9 batch semantics
```
Implementation follows the Task 1 decision (niimbluelib or own protocol behind these interfaces). USB: `navigator.serial.getPorts()` silent auto-reconnect on load; BLE: `requestDevice`. Error-message table per §9.

- [ ] **Step 1:** Tests with fake transport: `print` of 3 labels reports `printed===3` and progress 1,2,3; transport `onClose` after label 2 → resolves `{printed:2, error:{code:'disconnected'}}` (never throws, never claims 3); abort signal stops after the current label; `expandJobs` with 2 rows ×2 copies and serial → serialIndex sequence 0,0,1,1; unticked rows skipped and serialIndex advances only on printed rows; `copies:0` → `[]`.
- [ ] **Step 2–5:** FAIL → implement → PASS → Commit.
- [ ] **Step 6 (manual, owner):** Print a 1-label test from a temporary button over USB; confirm orientation matches the on-screen preview. Fix `fitToHead` direction constants if not. Commit.

### Task 14: Print dialog, connection chip, settings

**Files:** Create `src/ui/PrintDialog.tsx`, `src/ui/ConnectionChip.tsx`, `src/ui/SettingsDialog.tsx`, `src/storage/settings.ts`.

Per §9–§10: chip states (未连接 / 连接中 / 已连接 + battery/labels if available / 错误), Chrome-only notice, USB-recommended connect popover, ready → printing → done/failed states with progress and "重打第 N 张 / 从第 N+1 张继续", warnings checklist (non-blocking), copies, density, speed (only if the facts file says supported), print-offset calibration. Settings persisted in localStorage.

- [ ] **Step 1:** Test `settings.ts`: defaults, round-trip, unknown stored keys ignored, corrupt JSON → defaults.
- [ ] **Step 2–5:** FAIL → implement → PASS → build dialogs → manual end-to-end print from the dialog on the N1 → Commit.

### Task 15: Data source (batch)

**Files:** Create `src/core/csv.ts`, `src/core/csv.test.ts`, `src/ui/LeftPanel/DataSource.tsx` (fill stub).

**Produces:** `parseTable(input: string | ArrayBuffer): { columns: string[]; rows: string[][]; encoding: 'utf-8'|'gbk' }` — tab-separated paste or CSV; decodes UTF-8 first, falls back to GBK (`TextDecoder('gbk')`) if invalid; pads ragged rows; dedupes duplicate headers (`名称`, `名称_2`); drops fully blank lines.

- [ ] **Step 1:** Tests: UTF-8 CSV with quoted comma `"a,b"` → one cell; GBK-encoded bytes of "品名,数量" → columns `['品名','数量']`, `encoding==='gbk'`; ragged row padded with ""; blank lines dropped; duplicate headers deduped; tab-pasted Excel text parsed; header-only → zero rows.
- [ ] **Step 2–5:** FAIL → implement (papaparse) → PASS → UI: paste box, file picker, row checkboxes, preview-row selector driving `renderBitmap({row})`, token chips insertable into content → Commit.

### Task 16: Templates, fonts, images, clipboard

**Files:** Create `src/storage/db.ts`, `templates.ts`, `fonts.ts`, `src/canvas/clipboard.ts`, `src/ui/LeftPanel/Templates.tsx` (fill), `ImagePanel` wiring; bundle the pixel font under `public/fonts/` with its licence file.

**Produces:**
```ts
saveTemplate(doc: Doc): Promise<void>; listTemplates(): Promise<{id,name,updatedAt,thumb:string}[]>; loadTemplate(id): Promise<Doc>; deleteTemplate(id); exportTemplate(doc): Blob; importTemplate(json: string): Doc  // images base64-inlined
registerFont(file: File): Promise<string>        // FontFace → document.fonts.add, persisted
processImage(img: ImageBitmap, wDots: number, hDots: number, mode, threshold, invert): Bitmap1   // resample THEN dither (§16.2)
copyElements(els): void; parseClipboard(e: ClipboardEvent): { els?: El[]; image?: File; text?: string }   // priority §16.5
```
Autosave the current doc (debounced) and restore on load.

- [ ] **Step 1:** Tests (fake-indexeddb): save → list → load round-trips a doc incl. an image element; `importTemplate` rejects malformed JSON with a thrown typed error; `processImage` output size equals target dots and threshold mode on a half-black image yields half black; `parseClipboard` prefers our MIME over text.
- [ ] **Step 2–5:** FAIL → implement → PASS → UI → Commit.

### Task 17: Pixel preview, polish, manual acceptance

**Files:** Create `src/canvas/PixelPreview.tsx`; update `CanvasView`; create `docs/superpowers/plans/manual-checklist.md`.

像素预览 (`P`): a second `<canvas>` between Fabric's lower and upper canvases drawing `renderBitmap` output with smoothing off (§16.2).

- [ ] **Step 1:** Write the manual checklist (below) to `manual-checklist.md`.
- [ ] **Step 2:** Implement the overlay; verify toggling `P` shows the bitmap and that selecting/dragging still works.
- [ ] **Step 3:** Run the checklist with the owner on the real N1; fix defects as small commits.
- [ ] **Step 4:** `npm test` and `npm run build` pass; commit `feat: pixel preview and acceptance`.

Manual checklist: (1) USB connect from chip, reload → silent reconnect; (2) 14×30 label with text + QR + barcode prints, QR scans with phone, barcode scans; (3) preview bitmap matches printed output (position, orientation, no clipping); (4) vertical text, 反白, mirror print correctly; (5) image dithering looks right on the label; (6) batch of 3 rows with `{列名}` and a serial prints 3 distinct labels; unplug USB mid-batch → dialog offers resume at the right label; (7) Bluetooth connect and print; (8) save/load/export/import a template; (9) undo/redo through a typing burst, a drag and a slider; (10) all shortcuts, and none fire while typing Chinese with an IME.

---

## Self-Review

- **Spec coverage:** elements (T8,T11), undo/redo (T3), align/mirror (T11), templates (T16), batch + serial (T4,T13,T15), copies/density/speed/calibration (T14), preview = print (T8,T17), warnings (T12), connection USB/BLE + error table (T13,T14), label size/orientation (T2,T10,T11), keyboard/IME (T9), image (T16), fonts + pixel font (T16), open protocol facts (T1), clipboard (T16). Responsive layout to 1100 px and accessibility basics (§12, §14) are applied while building T10/T11 panels — checked in T17 step 3.
- **Type consistency:** `Bitmap1`, `ResolveCtx`, `PrinterInfo.headDots`, `expandJobs` serialIndex names are used identically across tasks.
- **Known soft spots:** rendering/Fabric behaviour is verified manually (jsdom has no canvas); Task 1 outcomes may change `fitToHead` constants, Task 14's speed control, and the unprintable-band value.
