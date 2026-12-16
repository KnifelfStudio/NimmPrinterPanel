# Niimbot N1 标签编辑器 — Design

Status: awaiting owner approval. UI details live in `2026-12-13-ui-design.md` (approved by the owner on 2026-12-13); this document is the top-level design and wins on conflicts.

## Intent and why
A personal, desktop-browser label editor + printer client for the Niimbot N1. The owner labels everyday household items (barcodes and QR codes are required) and wants a friendlier, more convenient tool than command-line NiimBle-style clients, with editing that feels like the official Niimbot mobile app. USB is required; Bluetooth is kept.

## Goals
- Official-app-style editing on desktop: text (full style set), barcode, QR, image, shapes/border, time, serial number, align/mirror, undo/redo.
- Print to the N1 over USB (Web Serial) and Bluetooth (Web Bluetooth) through one shared protocol layer.
- Templates saved locally; batch printing from pasted/CSV data with `{列名}` bindings; copies count; density setting.
- Preview that is the print (same render function → 1-bit bitmap).
- Label stock selectable/custom (owner's stock: 14×30 mm transparent die-cut), horizontal/vertical.

## Non-goals (v1)
AI camera, scan, PDF print, forms, image recognition, tables, material/sticker library, accounts/cloud, red color (N1 is mono), continuous tape, xlsx import, grouping/layers panel, dark mode, PWA/offline install, Safari/iOS/Firefox support.

## Anti-goals
A UI that previews something different from what prints; barcodes/QR that silently print unscannable; a design needing a backend.

## Constraints
- Chrome/Edge desktop only (Web Serial, Web Bluetooth). Runs from `localhost` (Vite dev/preview); https not needed. The owner's N1 enumerates as `/dev/cu.usbmodemN1_<序列号>`, so USB serial is confirmed to exist.
- Pure front-end; data in localStorage/IndexedDB.
- ~8 px/mm printer resolution; UI unit is the printer dot (1 dot = 0.125 mm).
- UI language: Simplified Chinese.

## Approaches considered
- A. Hand-written Canvas editor — no deps, but selection/rotate/undo all hand-built. Rejected: most work.
- **B. Vite + React + TypeScript + Fabric.js (v6) + bwip-js, own protocol/transport layer based on niimbluelib — chosen by the owner.** Fabric gives selection/transform; the look is fully ours.
- C. Fork NiimBlue — fastest, but its UI would need to be largely rewritten and its licence was not checked. Rejected.

## Decisions (owner-confirmed 2026-12-13)
- Stack B as above; UI spec as written in `2026-12-13-ui-design.md`.
- Font size unit: **pt**.
- Stock: **die-cut single labels only**.
- **Bundle an OFL-licensed ~12-dot pixel CJK font** for crisp small text, alongside system fonts + user font upload.
- Hosting: **localhost only for now** ("先本地玩玩"); no PWA.

## Owner-delegated calls (mine, flag if wrong)
- Protocol layer: reuse `@mmote/niimbluelib` if it supports the N1 and works with a browser serial/BLE transport; otherwise implement the small packet protocol ourselves behind the same `Transport` interface. Decision made in the first plan task after reading the library.
- Unknown N1 facts — printhead width in dots, print direction, density range/default, speed setting, whether battery/labels-remaining are readable over USB — are **measured/verified against the owner's printer in the first plan task** (a throwaway spike page, kept out of the product). The UI spec's 1 mm unprintable bands assume a 12 mm head and must be corrected from the result. → Task 1 (`n1-protocol-facts.md`) settled these:
  - Head = 96 dots / 12 mm (from source), so the 1 mm bands stand. Centring is unverified until the first test print.
  - Protocol: implemented ourselves behind `Transport`, with niimbluelib (MIT) as the reference.
- Persisted state: templates and settings as versioned JSON in IndexedDB; autosave current document.
- Tests: unit tests (Vitest) for the render→1-bit pipeline, packet encoding, `{列名}` binding, serial/time generation; no browser E2E in v1. Printing is verified manually on the real printer.

- Serial number with copies > 1: each serial's copies print together (A-001, A-001, A-002, A-002).
- Barcode default height: 2.5 mm (UI spec §7.6 value wins over §5.1); verify it fits the real printhead.
- Batch: unticked data rows are skipped, and the serial advances only on printed rows.

## Left to the builder
Project layout, component breakdown, state management library (keep it small), exact Fabric custom-object implementation (see UI spec §15–16), bitmap threshold/dithering choice for images, CSV parsing library choice.

## Success
Owner can connect over USB, design a 14×30 label with text + QR + barcode in a way that feels like the official app, see an exact preview, print it, and reprint a batch from a pasted table.
