export type Doc = {
  id: string; name: string; updatedAt: number;
  label: { widthMm: number; lengthMm: number; material: 'clear' | 'white';
           orientation: 'h' | 'v'; density: number; speed?: number; mirror: boolean };
  elements: El[];                                   // array order = z-order
  // header: 第一行是表头 (UI spec 5.3; absent = on); checked[i] === false = row i unticked (missing = ticked).
  data?: { name: string; columns: string[]; rows: string[][]; checked: boolean[]; previewRow: number; header?: boolean };
};
export type Base = { id: string; x: number; y: number; w: number; h: number;
              angle: number; flipX: boolean; flipY: boolean; locked: boolean };
export type TextStyle = { font: string; sizePt: number; autoFit: boolean;
  bold: boolean; italic: boolean; underline: boolean; strike: boolean; vertical: boolean;
  color: 'black' | 'white' | 'invert'; align: 'left' | 'center' | 'right' | 'justify';
  valign: 'top' | 'middle' | 'bottom'; letterMm: number; lineMm: number; wordWrap: boolean };
export type El =
  | Base & { type: 'text';   text: string; style: TextStyle }
  | Base & { type: 'time';   format: string; source: 'print' | 'fixed'; fixed?: string;
             offset: { n: number; unit: 'd' | 'm' | 'y' }; prefix: string; suffix: string; style: TextStyle }
  | Base & { type: 'serial'; start: number; step: number; digits: number; prefix: string; suffix: string;
             // carryOver: grow past `digits` (else wrap); continueAfterPrint: 打印后接着编号 (UI spec 7.4)
             carryOver: boolean; continueAfterPrint: boolean; style: TextStyle }
  | Base & { type: 'qr';      text: string; ecc: 'L' | 'M' | 'Q' | 'H'; module: number | 'auto'; quiet: number }
  | Base & { type: 'barcode'; symbology: 'code128' | 'ean13' | 'ean8' | 'upca' | 'code39' | 'itf14';
             text: string; module: 1 | 2 | 3 | 4; showText: boolean; textSizePt: number }
  | Base & { type: 'image';   blobId: string; mode: 'dither' | 'threshold'; threshold: number; invert: boolean }
  | Base & { type: 'shape';   shape: 'rect' | 'round' | 'ellipse' | 'line'; strokeDots: number;
             dashed: boolean; fill: boolean; radiusMm: number;
             // 边框样式 (core/borders): 'none' = a plain stroke; any other id draws that pattern in a 矩形/圆角's box
             border: string };
