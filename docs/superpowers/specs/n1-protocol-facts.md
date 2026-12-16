# Niimbot N1 — protocol facts (Task 1 spike)

Date: 2026-12-13 · Owner's printer: N1, USB serial `/dev/cu.usbmodemN1_<序列号>`, firmware 5.11 / hardware 5.01.

This run had no one at the printer, so **nothing was printed**. Every fact below comes either from a **read-only probe of the owner's N1 over USB** or from the sources. The probe sent only connect, info, heartbeat, RFID and status queries (`spike/probe.ts`).

Status legend:
- **VERIFIED-ON-DEVICE** — read from the owner's N1 on 2026-12-13; raw bytes are in §4.
- **FROM-SOURCE** — taken from niimbluelib 0.50.0 source, the niimbot wiki (printers.niim.blue), or community reports. Not yet checked against a print.
- **UNVERIFIED** — a best guess. The owner confirms it (§7).

Sources:
- [S1] `@mmote/niimbluelib` 0.50.0 (npm, MIT, © MultiMote; files read: `printer_models.js`, `print_tasks/*`, `packets/*`, `utils/image_encoder.js`, `client/*`)
- [S2] niimbot wiki https://printers.niim.blue — `hardware/models`, `interfacing/proto`, `interfacing/print-tasks`, `interfacing/connecting`, `other/label-types`
- [S3] niimbluelib issue #1 "Tested models" — https://github.com/MultiMote/niimbluelib/issues/1, table row `N1 | FW 3.09 | HW 3.10 | B1`, plus comments 3588399904 and 3588523885 (N1 with HW 5.01 / FW 5.04, protocol v1: "B1 — prints one then stops … D110 — works perfect")
- [S5] `ioreg -p IOUSB` on the owner's Mac

---

## 1. Answers (a)–(h)

| # | Question | Fact | Evidence | Status |
|---|----------|------|----------|--------|
| a1 | Is the N1 in niimbluelib's model table? | **Yes.** `PrinterModel.N1`, id `3586`, dpi 203, `printDirection: "left"`, paperTypes `[1 WithGaps, 11 HeatShrinkTube, 5 Transparent, 10 BlackMarkGap, 3 Continuous]`, density 1–3, default 2. `findPrintTask(N1)` → **"B1"**. | [S1] `printer_models.js` L727, `print_tasks/index.js`; the device answers model id **3586** | Model id: VERIFIED-ON-DEVICE. Table: FROM-SOURCE |
| a2 | Does the lib run over browser Web Serial and Web Bluetooth? | **Yes, by its source.** It exports `NiimbotSerialClient` (Web Serial: `navigator.serial.requestPort()` or `authorizedPort`, `open({baudRate:115200})`), `NiimbotBluetoothClient` (Web Bluetooth: service `e7810a71-…`, picks a notify + writeWithoutResponse characteristic), `NiimbotVirtualClient`, and `NiimbotAbstractClient` for custom transports. Not run in a browser in this session. | [S1] `client/serial_impl.js`, `client/bluetooth_impl.js` | FROM-SOURCE |
| a3 | **Decision** | **Implement the packet protocol ourselves behind `Transport`**, using niimbluelib as the reference. Reasons in §2. | — | decision |
| b | Printhead width | **96 dots = 12 mm.** The printer **cannot report it**: `Heartbeat(3)` and `PrinterInfo(4)` both reply `NotSupported`. Hard-code it per model. One retailer page claims a 15 mm max width; the wiki marks 96 px as "verified", so 96 wins. | [S2] models table: `N1 3586 203 12mm / 96px (verified) left 1,11,5,10,3 1-[2]-3 thermal transfer`. [S3] N1 dump `printheadPixels: 96`. Probe §4 | 96: FROM-SOURCE. "Not reportable": VERIFIED-ON-DEVICE |
| c | Print direction | **"left"**: the feed axis is the label's **long** axis. Print rows run across the tape, one print row per dot of label length. A landscape (横向) design is rotated **90° clockwise** to become the print bitmap. **No mirroring.** Exact conventions in §3. | [S1] `ImageEncoder.encode` + `CanvasImageSource.getPixelColor(…,"left")`. [S2] models table. [S3] N1 printing readable labels with NiimBlue | FROM-SOURCE (owner confirms with the first test print) |
| d | Density range + default | **1–3, default 2.** The printer's currently stored density reads **3** (probably set by the official app for this roll). | [S1] [S2] `1-[2]-3`. Probe: `PrinterInfo/Density → 3` | Range/default: FROM-SOURCE. Stored 3: VERIFIED-ON-DEVICE |
| e | Speed setting | **No.** `PrinterInfo/Speed` → `NotSupported`. The print sequence for N1 (B1 or D110 style) has no speed byte either. **Hide the 速度 control.** | Probe §4. [S1] `B1PrintTask`, `D110PrintTask` | VERIFIED-ON-DEVICE |
| f | Battery and labels-remaining over USB | **Both yes.** Battery: `PrinterInfo(10)` → level `4` (0–4 scale, ×25 = 100 %); also byte 9 of `Heartbeat(1)`. Labels: `RfidInfo` → total 228, used 15, so **余 213 张**, consumables type 5. Bonus: the N1 is thermal-transfer, and `RfidInfo2` reads the **ribbon** tag (total 1600, used 68, units unknown). | Probe §4 | VERIFIED-ON-DEVICE |
| g | Label type for 透明 stock | **5 (`Transparent`).** The owner's transparent roll reports consumables type 5 over RFID, and the printer's stored label type is 5. Use `SetLabelType(5)` for 透明 and `1` (`WithGaps`) for 白色 die-cut. | [S1] [S2] `LabelType`. Probe: `PrinterInfo/LabelType → 5`, `RfidInfo … consumablesType 5` | VERIFIED-ON-DEVICE (read side; print-side gap detection not tested) |
| h | Unprintable bands on 14 mm tape | **8 dots = 1.0 mm on each long edge**, from (112 − 96) / 2, **assuming the head is centred on the tape**. The 打印偏移 calibration (设置, ±2 mm) corrects an off-centre head. | Derived from (b). Not measured, because no print was allowed | UNVERIFIED (owner: first test print) |

Other facts for later tasks:

| Fact | Value | Status |
|------|-------|--------|
| USB ids (for the `requestPort` filter) | VID **0x3513** (13587, "NIIMBOT"), PID **0x0002**, product "N1 LABEL PRINTER", iSerial "N1-<序列号>" | VERIFIED-ON-DEVICE [S5] |
| Serial line | USB CDC. niimbluelib opens it at 115200 baud, and the baud rate is irrelevant for CDC. Raw 8-bit, no echo. | VERIFIED-ON-DEVICE (probe at 115200 raw) |
| Connect result / protocol version | `Connect` → `2` = ConnectedNew → **protocolVersion 1**. So no `PrinterStatusData`, `GetPaperInfo` or `GetPrinterCapabilities` (all three reply NotSupported, or an odd `0xb4` packet for status data). | VERIFIED-ON-DEVICE |
| Firmware / hardware | SW `05 0b` → **5.11**, HW `05 01` → **5.01**, serial "TEST000000", BT address （略） | VERIFIED-ON-DEVICE |
| Print sequence variant | niimbluelib auto-selects **B1** (7-byte PrintStart, 6-byte SetPageSize). An N1 on the same hardware 5.01 with firmware 5.04 **hangs after the first page with B1 and works with the D110 sequence** [S3]. The owner's N1 is HW 5.01 / FW 5.11, so **use the D110 sequence** (§5). | UNVERIFIED: a community report on another firmware (owner: 2-label test) |
| Lid/cover state | `Heartbeat(1)` returns a 10-byte payload; byte 8 is the lid flag. It read `1`. niimbluelib maps `0` to closed for the N1, but it inverts the flag for the N1's siblings B18 (3584) and D110, which suggests `1` means closed. **Don't show 盖子 state until the owner confirms the polarity.** Paper-present is not in this 10-byte format. | UNVERIFIED |
| Status payload | `PrintStatus` → `0xb3`, 4 bytes `[page u16, printPct, feedPct]`, with no error byte. Errors arrive as separate `0xdb In_PrintError [code]` packets. | VERIFIED-ON-DEVICE (idle read) |
| BLE | service `e7810a71-73ae-499d-8c15-faa9aef0c3f2`, characteristic `bef8d6c9-9c21-4c9e-b632-bd58c1009f9f` (notify + writeWithoutResponse). The N1's advertised name is unknown. | FROM-SOURCE [S1][S2] |

## 2. Decision: implement the protocol ourselves behind `Transport` (don't depend on niimbluelib)

Implement it ourselves. Cite niimbluelib (MIT) as the reference, and credit it under 设置 › 关于 as "协议参考 niimbluelib (MIT)".

| Factor | niimbluelib 0.50.0 | Own code |
|--------|--------------------|----------|
| N1 support | It knows the N1, but on N1 firmware 5.x it auto-selects the B1 task, which hangs on multi-page jobs [S3]. Its `fetchPrinterInfo` asks for heartbeat 3, which the N1 doesn't support, so it falls back. Its lid flag is likely inverted for the N1. We would override or work around all three. | We encode exactly the N1 facts in this file. |
| Size / packaging | CJS + UMD only (`main: dist/cjs`, no ESM or `exports`). The UMD build is 205 KB (95 KB minified). Depends on `async-mutex`, `crc-32`, `eventemitter3`. Vite can bundle CJS, but tree-shaking is poor (firmware upgrade, grayscale and red-colour code all ride along). | About 300 lines for the subset we need: framing, ~15 commands, row encoder, status poll. |
| Testability | It starts its own 2 s heartbeat `setInterval` on connect, has a hidden mutex, a 10 ms per-packet sleep and event-emitter flow. A fake-`Transport` test would have to subclass `NiimbotAbstractClient` and fight the timers. | A fake `Transport` sees and controls every byte. Task 13's tests (disconnect after page 2, abort, progress) are straightforward. |
| Browser transports | Has Web Serial and Web Bluetooth clients. | Web Serial and Web Bluetooth are about 40 lines each (see `spike/spike.ts`). |
| Maintenance | Pre-1.0 and fast-moving (0.50.0, last published 2026-12-06), so API churn is likely. MIT licence. | Frozen. The protocol for this one printer won't change under us. |

If an own-code print ever misbehaves, compare the bytes with niimbluelib's `PacketGenerator` output. `spike/proto.ts` already mirrors its framing.

## 3. Image conventions (for Task 7 `rotate`/`fitToHead`/`toPacked` and Task 13)

The **print bitmap P** is what goes on the wire:
- **Width = cross-feed axis = head**, exactly 96 dots after `fitToHead`.
- **Height = feed axis = label length**, e.g. 240 dots for 30 mm.
- **Row 0 is sent (printed) first.**
- Within a row, bit x sits in byte `x >> 3` under mask `0x80 >> (x & 7)` (MSB-first, 1 = black). A 96-dot row is **12 bytes**.

From the editor's bitmap D (`renderBitmap`, in the displayed orientation, mirror already applied per §16.3):

| Doc orientation | D size (14 × 30 stock) | Transform to P | Then |
|-----------------|------------------------|----------------|------|
| 竖向 `'v'` | 112 w × 240 h | **none**: P = D | `fitToHead(P, 96, offset)` crops x 0–7 and 104–111 |
| 横向 `'h'` | 240 w × 112 h | **`rotate(D, 90)` clockwise**: `P(x', y') = D(x = y', y = H−1−x')`, P is 112 w × 240 h | same crop |

- For 横向, this is exactly niimbluelib's `ImageEncoder` with `printDirection "left"`: print row r is landscape column r, and bit 0 is the landscape **bottom** row. **No mirror.**
- 横向 bands are the **top and bottom** 8-dot strips of the displayed label (y 0–7 and 104–111). 竖向 bands are the **left and right** strips.
- Task 7's `rotate(b, 90)` must mean clockwise as defined above, and Task 7's tests should pin that mapping.
- The calibration offset shifts P along x (cross-feed) and y (feed).
- Rotating 90° counter-clockwise would only turn the label upside down on a rectangular die-cut label. It is still not mirrored. Use clockwise so we match the reference implementation byte for byte.

## 4. Device evidence (probe on 2026-12-13, `node spike/probe.ts`, run twice; results identical except heartbeat bytes 3 and 5)

| Query | TX | RX | Decoded |
|-------|----|----|---------|
| Connect | `03 55 55 c1 01 01 c1 aa aa` | `55 55 c2 01 02 c1 aa aa` | 2 = ConnectedNew → protocol v1 |
| PrinterStatusData | `55 55 a5 01 01 a5 aa aa` | `55 55 b4 02 00 96 20 aa aa` | unexpected cmd 0xb4 (not 0xb5); unused for v1 |
| PrinterInfo ModelId (8) | `55 55 40 01 08 49 aa aa` | `55 55 48 02 0e 02 46 aa aa` | 0x0e02 = **3586 = N1** |
| PrinterInfo SoftwareVersion (9) | `55 55 40 01 09 48 aa aa` | `55 55 49 02 05 0b 45 aa aa` | 5.11 |
| PrinterInfo HardwareVersion (12) | `55 55 40 01 0c 4d aa aa` | `55 55 4c 02 05 01 4a aa aa` | 5.01 |
| PrinterInfo SerialNumber (11) | `55 55 40 01 0b 4a aa aa` | `55 55 4b 0a 54 45 53 54 30 30 30 30 30 30 57 aa aa` | "TEST000000" |
| PrinterInfo BluetoothAddress (13) | `55 55 40 01 0d 4c aa aa` | `55 55 4d 06 00 00 00 00 00 00 4b aa aa` | 00:00:00:00:00:00 |
| PrinterInfo Battery (10) | `55 55 40 01 0a 4b aa aa` | `55 55 4a 01 04 4f aa aa` | level 4/4 = 100 % (on USB power) |
| PrinterInfo Density (1) | `55 55 40 01 01 40 aa aa` | `55 55 41 01 03 43 aa aa` | 3 |
| PrinterInfo Speed (2) | `55 55 40 01 02 43 aa aa` | `55 55 00 01 01 00 aa aa` | **NotSupported** |
| PrinterInfo LabelType (3) | `55 55 40 01 03 42 aa aa` | `55 55 43 01 05 47 aa aa` | **5 Transparent** |
| PrinterInfo PrintheadWidth (4) | `55 55 40 01 04 45 aa aa` | `55 55 00 01 01 00 aa aa` | NotSupported |
| PrinterInfo Language (6) / PrintMode (14) | … | `55 55 00 01 01 00 aa aa` | NotSupported |
| PrinterInfo AutoShutdownTime (7) | `55 55 40 01 07 46 aa aa` | `55 55 47 01 01 47 aa aa` | 1 (≈15 min) |
| PrinterInfo Area (15) | `55 55 40 01 0f 4e aa aa` | `55 55 4f 02 00 01 4c aa aa` | 00 01 (meaning unknown) |
| Heartbeat PrinterInfo (3) | `55 55 dc 01 03 de aa aa` | `55 55 00 01 01 00 aa aa` | **NotSupported**, so no head width from the device |
| Heartbeat Advanced1 (1) | `55 55 dc 01 01 dc aa aa` | `55 55 dd 0a 21 15 00 4c 00 2c 32 54 01 04 e0 aa aa` | 10-byte form: [8] lid flag = 1, [9] battery = 4 |
| Heartbeat Basic (2) | `55 55 dc 01 02 df aa aa` | `55 55 df 0c 00 00 00 13 00 00 00 00 00 00 00 00 c0 aa aa` | 12 bytes, not parsed (cmd 0xdf) |
| Heartbeat Advanced2 (4) | `55 55 dc 01 04 d9 aa aa` | `55 55 00 01 01 00 aa aa` | NotSupported |
| RfidInfo (label roll) | `55 55 1a 01 01 1a aa aa` | `55 55 1b 28 00 11 22 33 44 55 66 77 09 30 33 32 38 32 34 31 38 33 10 54 45 53 54 30 30 30 30 30 30 30 30 30 30 30 30 00 e4 00 0f 05 e7 aa aa` | uuid 0011223344556677, barCode "032824183", serial "TEST000000000000", total **228**, used **15**, type **5** |
| RfidInfo2 (ribbon) | `55 55 1c 01 01 1c aa aa` | `55 55 1d 2c 00 11 22 33 44 55 66 78 0d 36 39 37 37 33 38 38 33 39 31 33 31 37 10 54 45 53 54 30 30 30 30 30 30 30 30 30 30 30 31 06 40 00 44 06 02 aa aa` | barCode "6977388391317", serial "TEST000000000001", total 1600, used 68, type byte 6 |
| GetPaperInfo / GetPrinterCapabilities | `55 55 59 …` / `55 55 af …` | `55 55 00 01 01 00 aa aa` | NotSupported (protocol < 4) |
| PrintStatus | `55 55 a3 01 01 a3 aa aa` | `55 55 b3 04 00 01 64 64 b6 aa aa` | page 1, 100 %, 100 % (last job), 4-byte form |

Reproduce with `node spike/probe.ts [/dev/cu.usbmodem…]` (Node ≥ 23.6, no dependencies). In Chrome, run `npx vite spike`, open the URL, then click 连接 USB or 连接蓝牙.

## 5. Protocol summary (for Task 13)

**Framing** (all requests and responses): `55 55 CMD LEN DATA[LEN] CS AA AA`, where `CS = CMD ^ LEN ^ DATA[0] ^ … ^ DATA[LEN−1]`. Rules:
- **Connect only** is prefixed with `03`.
- A "simple" request has `DATA = [01]`, so the checksum equals CMD.
- Responses can be **split across reads or merged together** (serial and BLE), so parse a byte stream: skip junk until `55 55`, wait for `LEN`, check the tail and checksum. `spike/proto.ts` `parsePackets` does this.
- Reply `0x00` means NotSupported. `0xdb [code]` is a print error and can arrive at any time during a job.

**Commands we need** (request → response):

| Purpose | Request | Data | Response |
|---------|---------|------|----------|
| Handshake | `0xC1` Connect (with `03` prefix) | `01` | `0xC2 [result]` (N1: 2) |
| Model id | `0x40` PrinterInfo | `08` | `0x48 [u16]` = 3586 |
| Battery | `0x40` | `0A` | `0x4A [0..4]` ×25 % |
| Firmware / hardware | `0x40` | `09` / `0C` | `0x49` / `0x4C [major, minor]` |
| Status heartbeat | `0xDC` Heartbeat | `01` | `0xDD` 10 bytes: `[8]` lid flag (polarity UNVERIFIED), `[9]` battery 0–4 |
| Label roll | `0x1A` RfidInfo | `01` | `0x1B`: LEN 1 means no tag. Else uuid[8], barCode (u8 len + ascii), serial (u8 len + ascii), total u16, used u16, type u8 |
| Set density | `0x21` | `[1..3]` | `0x31 [01]` |
| Set label type | `0x23` | `[5 transparent / 1 gap]` | `0x33 [01]` |
| Print start | `0x01` | `01` (1-byte variant) | `0x02 [01]` |
| Clear page | `0x20` | `01` | `0x30` |
| Page start | `0x03` | `01` | `0x04 [01]` |
| Page size | `0x13` | `rows u16, cols u16` (4-byte variant): rows = feed length in dots, cols = 96 | `0x14` |
| Quantity | `0x15` | `u16` copies of this page | `0x16` |
| Blank rows | `0x84` (one-way) | `row u16, repeat u8` | — |
| Bitmap row | `0x85` (one-way) | `row u16, c1, c2, c3, repeat u8, 12 bytes` | — |
| Sparse row (threshold unchecked; this client never sends it) | `0x83` (one-way) | `row u16, c1, c2, c3, repeat u8, (x u16)…` | — |
| Page end | `0xE3` | `01` | `0xE4 [01]` |
| Poll status | `0xA3` | `01` | `0xB3 [page u16, printPct, feedPct]` |
| Print end | `0xF3` | `01` | `0xF4 [01 done / 00 busy]` |

Row encoding details:
- `c1 c2 c3` are black-dot counts for the three 4-byte (32-dot) thirds of the 12-byte row. niimbluelib calls this "split" mode, with chunk = ⌊96/8/3⌋ = 4 bytes. The wiki says printers accept zeros here.
- Merge consecutive identical rows into one packet with `repeat`. **Cap `repeat` at 255**, because it is one byte. niimbluelib doesn't cap it for 1-bit images, and a 32 mm or longer blank run would overflow.
- Wait ≥ 10 ms between packets. niimbluelib's `packetIntervalMs` defaults to 10 (niimblue issue #5).

**Print sequence (D110 style, recommended for the N1 on firmware 5.x):**
```
SetDensity(d) → SetLabelType(t) → PrintStart(1-byte)
for each page i = 1..N:
    PrintClear → PageStart → SetPageSize(rows=feed dots, cols=96) → PrintQuantity(q)
    → rows (0x84 / 0x85 / 0x83, one-way) → PageEnd
    → poll PrintStatus every 300 ms (5 s timeout without progress)
      until status.page == pages sent so far (counting quantities)
    → report page i done; on 0xdb error, stop and report i-1
PrintEnd (also on error/abort, best effort)
```
Error codes from `0xdb`, mapped to UI spec §9.7:

| Code | Meaning | UI message |
|------|---------|------------|
| 1 | CoverOpen | 打印机盖未合上 |
| 2 | LackPaper | 未检测到标签 |
| 3 | LowBattery | 电量过低 |
| 7 | Overheat | 打印头过热 |
| 8 | PaperOutException | 标签用完或出纸异常，请检查标签卷 |
| 9 | PrinterBusy | 打印机忙，请稍候再试 |
| other | — | 打印机无响应（错误码 0x..） |

The full list is the `PrinterErrorCode` enum in [S1].

Fallback if the D110 sequence misbehaves on the owner's printer: the **B1 sequence** is `PrintStart(7 bytes: total u16, 0,0,0,0, pageColor 0)` and per page `PageStart → SetPageSize(6 bytes: rows, cols, copies) → rows → PageEnd`, with no PrintClear or PrintQuantity, then poll and PrintEnd.

**Constants** for `src/printer` (one model, so a plain object):
```ts
export const N1 = {
  modelId: 3586, dpi: 203, headDots: 96, printDirection: 'left',
  density: { min: 1, max: 3, default: 2 }, speed: false,
  labelType: { gap: 1, transparent: 5 },
  usb: { vendorId: 0x3513, productId: 0x0002 },
  ble: { service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', characteristic: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f' },
} as const
```
RFID roll mapping (UI §9.6): key the mapping on the roll's **`barCode`** (product code "032824183"), not `uuid`, which is per physical roll.

## 6. Spike files

- `spike/proto.ts`: framing, stream parser, decoders, and the read-only query list. It contains no print commands.
- `spike/probe.ts`: Node CLI over the raw tty.
- `spike/index.html` + `spike/spike.ts`: Chrome page with the same queries over Web Serial (VID filter 0x3513) or Web Bluetooth.

All are type-checked with `npx tsc -p spike` and kept out of the root `tsconfig`/build. Throwaway: nothing in `src/` imports them.

## 7. Owner confirmation needed

1. **First test print** (Task 13 step 6) on 14 × 30 透明, 横向: a border, a diagonal, "N1" and an asymmetric arrow. Check:
   - text is not mirrored (c);
   - which long edges are cut, and how much: expect 1.0 mm on both (b)(h);
   - if the cut is uneven, set 打印偏移 in 设置.
2. **A 2-label batch** completes with the D110 sequence. If it hangs after label 1, switch to the B1 sequence (§5).
3. **Density** 2 vs 3 on transparent stock. The printer's stored value was 3.
4. **Cover flag polarity:** with the cover open, rerun `node spike/probe.ts` and see whether `Heartbeat(1)` byte 8 changes from 1 to 0. Also confirm the cover was closed during the probe on 2026-12-13.
5. **Bluetooth:** `npx vite spike` → 连接蓝牙. Record the N1's advertised name and whether the queries answer.
6. **Web Serial in Chrome:** `npx vite spike` → 连接 USB. Confirm the chooser lists "N1 LABEL PRINTER" with the VID filter and the queries answer. The Node probe proved the bytes; the browser path itself is untested.
7. **Same-stock roll:** when the next 14 × 30 透明 roll goes in, check that it reports the same `barCode` (032824183). Otherwise the roll mapping must use something else.

## 8. First print test (Task 13, 2026-12-14)

**One label printed. The job completed, `{"printed":1}`, with no printer error.** Run once with `spike/print-test.ts`, which bundles the real `src/printer` client and `prepareForPrint` and sends them over the raw tty, the same method as the probe. No retries. Full log: the run's stdout, condensed below.

**What was sent.** A 14 × 30 横向 design, 240 × 112 displayed dots:
- a 2-dot border at the label edge;
- dashed lines on displayed rows 8–9 and 102–103, the first and last head rows if the head is centred;
- a diagonal from top-left to bottom-right;
- an arrow at the left that points to the displayed **top**, with **one barb, on its left**;
- "N1" in 5 × 7 blocks;
- QR `https://example.com` (25 modules × 3 dots) on the right, with a white quiet zone that cuts the diagonal.

Prepared with `prepareForPrint(D, 'h', {headDots: 96, offsetXDots: 0, offsetYDots: 0})`, so 96 × 240. Density 3 (the printer's stored value) and label type 5 (透明). Both match what the printer already held, so nothing stored changed.

| t (ms) | TX | RX | Note |
|--------|----|----|------|
| 15 | `c1 [01]` | `c2 [02]` | connect |
| 21–43 | `40 [08]` `[09]` `[0a]` `[03]` | `48 [0e 02]` `49 [05 0b]` `4a [04]` `43 [05]` | N1, 5.11, battery 4/4, label type 5 |
| 43 | `1a [01]` | `1b […] 00 e4 00 16 05` | roll 032824183: 228 total, **22 used** |
| 49 | `a3 [01]` (read-only peek) | `b3 [00 01 64 64]` | before the job: the previous job's page 1, 100 %, 100 % |
| 451 | `21 [03]` | `31 [01]` | SetDensity |
| 458 | `23 [05]` | `33 [01]` | SetLabelType |
| 463 | `01 [01]` | `02 [01]` | PrintStart (1-byte) |
| 469 | `20 [01]` | `30 [01]` | PrintClear |
| 475 | `03 [01]` | `04 [01]` | PageStart |
| 481 | `13 [00 f0 00 60]` | `14 [01]` | SetPageSize: 240 rows, 96 cols |
| 485 | `15 [00 01]` | `16 [01]` | PrintQuantity 1 |
| 492–2482 | 186 row packets (`84` / `85`), 10 ms apart | `d3 [00 c7 01]` at 2230, `d3 [00 ef 01]` at 2473 | **0xD3 In_PrinterCheckLine**, see below |
| 2482 | `e3 [01]` | `e4 [01]` | PageEnd |
| 2484 | `a3` | `b3 [00 00 00 00]` | **page counter reset to 0** by the new job |
| 2791 | `a3` | `b3 [00 00 38 00]` | printing 56 % |
| 3097 | `a3` | `b3 [00 00 64 0d]` | printed 100 %, feed 13 % |
| 3399 | `a3` | `b3 [00 01 64 64]` (159 ms reply) | **page 1 confirmed** → progress 1 |
| 3558 | `f3 [01]` | `f4 [01]` | PrintEnd: done |
| 3563 | `a3` (read-only peek) | `b3 [00 01 64 64]` | after the job |

**Findings** (all VERIFIED-ON-DEVICE, one label):
- **D110 single page works** on N1 HW 5.01 / FW 5.11: every request got its reply with data `[01]`. The reply map in `src/printer/protocol.ts` holds, including `0x20 → 0x30`.
- **The page counter resets to 0 when a job starts.** The previous job's stale page 1 doesn't carry over, so polling for "page == labels sent so far" doesn't over-claim the first label.
- **Status during a job:** page stays at the old count while `printPct` climbs, then `feedPct` climbs, and the page increments at 100 % / 100 %. About 1.1 s from PageEnd to confirmation for 30 mm.
- **0xD3 `[u16, 01]` is niimbluelib's `In_PrinterCheckLine`** (ResponseCommandId 211 = 0xD3). In niimbluelib it belongs with PageEnd (Task 13 review). On the N1 it arrived unasked while rows were still streaming in, before our PageEnd, carrying row 199 and then row 239, the last row index. It is a check-line report, not flow control: the label completed without our waiting on it, and the client ignores it.
- **Row transfer dominates:** 186 packets × 10 ms = 2.0 s of the 3.5 s per label. Shortening `gapMs` or adding 0x83 sparse rows is the speed knob, but neither is tested.
- **The printer updates the RFID used count itself:** a read-only probe right after the job read **used 23** (22 before), so 余 N 张 stays accurate without our writing the tag.
- **Lid flag:** `Heartbeat(1)` byte 8 read **1** right after a successful print, which supports "1 = closed". It is still owner-unconfirmed (open the cover and re-probe, §7 item 4), so the UI doesn't show it.
- **Disconnect mid-job (UNVERIFIED):** after the link drops during a job, no PrintEnd can be sent. The client assumes the next job's PrintStart resets the printer, which the page counter's reset at job start suggests but doesn't prove. If a reconnect-and-continue misbehaves, power-cycle the printer first, then record it here.
- **Not tested:** 2+ labels (D110 vs B1 multi-page, §7 item 2), Web Serial in Chrome, BLE. Only one label was allowed.

**Owner:** check the physical label against `docs/superpowers/plans/manual-checklist.md` (orientation, the two long-edge margins, offset sign, QR scan).
