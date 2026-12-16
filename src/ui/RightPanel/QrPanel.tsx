import { fitCode } from '../../core/arrange'
import { qrLayout, rawQr } from '../../core/codes'
import { resolveContent } from '../../core/resolve'
import { dotsToMm, fmtMm } from '../../core/units'
import type { El } from '../../model/types'
import { SegButtons } from '../controls/SegButtons'
import { Stepper } from '../controls/Stepper'
import { edit, Fields, LiveText, previewRecord, Row, Status } from './parts'

type QrEl = Extract<El, { type: 'qr' }>
const ECC = (['L', 'M', 'Q', 'H'] as const).map((v) => [v, v] as const)

// Every change goes through fitCode, so a fixed module keeps the box = the symbol (D10, w = h); `{列名}` from the preview row.
const set = (el: QrEl, p: Partial<QrEl>, key?: string) => edit([el.id], (e) => fitCode(e, p, previewRecord()), key)

/** 二维码 · 内容 (UI spec 7.5). */
export function QrContent({ el }: { el: QrEl }) {
  return (
    <div className="field">
      <div className="fl">内容</div>
      <LiveText multiline tokens label="二维码内容" value={el.text} onChange={(text) => set(el, { text }, `type:${el.id}`)} />
      <div className="meta"><span className="num">{[...el.text].length} 字符</span></div>
      <Fields el={el} what="二维码" />
    </div>
  )
}

/** 二维码 · 样式 (UI spec 7.5): ECC, module, quiet zone, and the stats block that says why a long URL won't scan. */
export function QrStyle({ el }: { el: QrEl }) {
  const q = rawQr(resolveContent(el, { row: previewRecord(), now: new Date(), serialIndex: 0 }).text, el.ecc)
  const { moduleDots: k, wDots } = q.ok ? qrLayout(q.size, el.quiet, el.module, Math.min(el.w, el.h)) : { moduleDots: 0, wDots: 0 }
  const total = q.ok ? q.size + 2 * Math.max(0, el.quiet) : 0
  return (
    <>
      <Row label="纠错等级">
        <SegButtons className="seg wide" label="纠错等级" value={el.ecc} options={ECC} onChange={(ecc) => set(el, { ecc })} />
      </Row>
      <Row label="模块大小">
        <select className="sel" aria-label="模块大小" value={el.module}
          onChange={(e) => set(el, { module: e.target.value === 'auto' ? 'auto' : +e.target.value })}>
          <option value="auto">自动{q.ok && el.module === 'auto' ? `（${k} 点）` : ''}</option>
          {[2, 3, 4, 5, 6].map((m) => <option key={m} value={m}>{m} 点</option>)}
        </select>
      </Row>
      <Row label="留白">
        <div className="dline">
          <Stepper label="留白（模块）" min={0} max={4} step={1} value={el.quiet} onChange={(quiet) => set(el, { quiet }, `step:${el.id}:quiet`)} />
          <span className="help">模块</span>
        </div>
      </Row>
      <div className="divider" />
      {q.ok ? (
        <>
          <Row label="规格"><span className="stat num">版本 {(q.size - 17) / 4} · {q.size} × {q.size} 模块</span></Row>
          <Row label="尺寸"><span className="stat num">{total} 模块 × {k} 点 = {wDots} 点 ≈ {fmtMm(wDots)} mm</span></Row>
          <Row label="状态">
            {k >= 3 ? <Status level="ok">手机可扫</Status> : (
              <Status level="warn">
                模块偏小（{k} 点 ≈ {dotsToMm(k)} mm），建议缩短内容{el.ecc === 'L' ? '' : '或改用 L 级'}
              </Status>
            )}
          </Row>
        </>
      ) : <Row label="状态"><Status level="err">{q.message}</Status></Row>}
    </>
  )
}
