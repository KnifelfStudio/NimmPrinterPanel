# Manual checklist (owner, real N1)

Things only a person holding the printed label can check. Background and raw bytes: `docs/superpowers/specs/n1-protocol-facts.md` §8.

## A. First print test label (printed 2026-12-14 by `spike/print-test.ts`, 14 × 30 透明, 横向)

Hold the label the way the editor shows a 横向 label: the long side horizontal, with the arrow on the left and the QR on the right.

1. **Orientation and mirroring:** the arrow points **up** and has **one barb, on its left**. "N1" reads normally, not mirrored. The diagonal runs from **top-left to bottom-right**.
   - Arrow points down with the barb on its right, so the whole label is turned 180°: switch `prepareForPrint` to `rotate(b, 270)`.
   - Arrow points up but the barb is on the right, or "N1" is mirrored: the print is mirrored. Report it, because facts §1c says no mirror.
2. **Long edges (top and bottom), the head margins:** the border lines along the top and bottom long edges should **not** print, because they fall in the 1 mm bands outside the 12 mm head. Both **dashed lines** should be visible, each about **1.0 mm** from its long edge. Measure both gaps.
   - Gaps are equal: the head is centred and facts §1h is confirmed.
   - One dashed line is cut or missing, or the gaps differ: in 设置 › 打印偏移, set **垂直 = (bottom gap − top gap) / 2** mm. Positive moves the print **down**.
3. **Short edges (left and right), feed position:** the left and right border lines should sit on the label's short edges. If the print is shifted along the label, set **水平 = (right gap − left gap) / 2** mm. Positive moves the print **right**. Do this only after check 1 passes, because the offset sign assumes the orientation is right.
4. **Offset sign:** after setting 垂直 or 水平, print the calibration label and confirm the print moved the way the setting says.
5. **QR:** scan it with a phone. It should open `https://example.com`. If it won't scan, note whether the modules look smeared (try density 2) or faint.
6. **Density:** the test used density 3, the printer's stored value. Judge whether the text and QR are crisp or bleeding on 透明 stock, and compare against density 2 (facts §7 item 3).
7. **Battery and labels-left:** at connect the printer reported battery level **4/4** and **206 left** (228 total, 22 used), and **205** right after the test (used 23). Compare with the official app or the roll.
8. **2+ labels, D110 vs B1:** not tested, because only one label was allowed. Print a 2-label job from the app. It must finish both labels and not hang after the first. Two failure patterns mean different fixes:
   - **Label 2 never prints** and the job hangs or times out after label 1: the D110 sequence stalls on this firmware. Switch to the B1 sequence (facts §5 fallback).
   - **Label 2 prints, but the job reports "printed 1" plus a timeout:** the page counter resets per page (for example on PrintClear) instead of counting up. Make `waitPage`'s target per-page (`1`) instead of "labels sent so far". This is not a reason to switch to B1.
   Record which one happened in facts §8.

## B. Bluetooth (not yet printed over BLE)

1. **Connect:** connect over 蓝牙 and note the N1's advertised name. The chip should show battery and 余 N 张 like USB.
2. **One-label Bluetooth print:** print exactly one label. It should look the same as the USB print. Packets go out whole (up to 25 bytes), as niimbluelib does.
   - **Fallback if the label is garbled or the job times out over BLE while USB works:** split each write into 20-byte chunks in `BleTransport.write` (the 20-byte default ATT payload), then repeat this check.

## C. Connection chip and print dialog in Chrome (Task 14; verified only against the fake printer)

The UI was tested end to end in headless Chrome against a fake N1 (`npm run smoke:print`). No browser has opened the real printer's port yet.

1. **First connect:** click the chip (连接打印机), then USB 数据线. Chrome's chooser should list "N1 LABEL PRINTER". After you pick it, the dialog shows 打开串口 → 握手 → 读取打印机信息 and closes. The chip then reads **N1 · USB**, a battery glyph and **余 N 张**.
2. **Roll:** a toast offers 关联到当前尺寸. Accept it, unplug and replug: the chip reconnects without a click (9.5) and no new toast appears.
3. **Silent reconnect:** reload the page. The chip goes 正在连接… → N1 · USB with no dialog.
4. **Print from the dialog:** 打印 → 份数 2 → 开始打印 2 张. Both labels print and the progress reads 1 / 2, then 2 / 2. This also covers check A8 (D110 vs B1).
5. **Unplug mid-job:** start 3 copies and pull the cable during label 2. The dialog shows 打印中断：连接已断开 with 从第 3 张继续 and 重新连接并继续. Replug, then choose 重新连接并继续. Label 2 is reprinted and label 3 follows. If the printer misbehaves after the reconnect, power-cycle it and note it in facts §8 (the reset by PrintStart is UNVERIFIED).
6. **Offset sign:** in 设置 › 打印偏移 set 水平 +0.5 mm and click 打印校准标签. The cross should move **right** on the label as shown on screen. Set 垂直 +0.5 mm: it should move **down**. If either goes the other way, flip that sign in `prepareForPrint` and update the help text.

## D. Acceptance on the real N1 (plan Task 17)

Run `npm run dev`, open the printed address in Chrome, and connect over USB. Turn on 像素预览 (`P`) before each print: it shows the bitmap that is sent.

- [ ] 1. **USB:** connect from the chip, reload the page → it reconnects without a dialog. (C1–C3)
- [ ] 2. **Text + QR + barcode on 14 × 30:** the QR scans with a phone and the barcode scans.
- [ ] 3. **Preview matches paper:** same position and orientation, nothing clipped that the preview shows. (A1–A4)
- [ ] 4. **竖排, 反白, 整体镜像** print as previewed.
- [ ] 5. **Image:** a photo (抖动) and a logo (阈值) look right; adjust 阈值 and print again.
- [ ] 6. **Batch:** 3 rows with `{列名}` and a 序列号 print 3 different labels. Pull the USB cable mid-batch → the dialog offers to resume at the right label. (C5)
- [ ] 7. **Bluetooth:** connect and print. (B1–B2)
- [ ] 8. **Templates:** 保存, open, 导出全部, then 导入 the file. With an image and an uploaded font, both come back.
- [ ] 9. **Undo / redo** through a burst of typing, a drag and a slider: one step each.
- [ ] 10. **Shortcuts** (press `?` for the list): all work, and none fire while typing Chinese with an IME.
- [ ] 11. **Pixel font:** choose 缝合像素 12px for small text (字号 ≈ 4–6 pt) and compare with 苹方 on paper.
