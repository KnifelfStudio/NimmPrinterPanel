import { useState } from 'react'
import { ptHelp, snapPt } from '../../core/arrange'
import { resolveContent } from '../../core/resolve'
import { layoutText } from '../../core/textLayout'
import { dotsToPt, ptToDots } from '../../core/units'
import { fontCss, type TextEl } from '../../canvas/objects/LabelText'
import type { TextStyle } from '../../model/types'
import {
  canQuerySystemFonts, favFonts, fontsAvailable, loadSystemFonts, pushRecentFont, recentFonts, registerFont, toggleFav,
  useFonts, type FontInfo,
} from '../../storage/fonts'
import { SegButtons } from '../controls/SegButtons'
import { Slider } from '../controls/Slider'
import { Stepper } from '../controls/Stepper'
import { Switch, Toggle } from '../controls/Toggle'
import { Icon } from '../icons'
import { pickFile } from '../images'
import { toast } from '../Toast'
import { edit, Fields, LiveText, previewRecord, Row } from './parts'

const graphemes = (t: string) => [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(t)].length

/** 文本 · 内容 (UI spec 7.2): the text, live; tokens stay plain `{品名}` text. */
export function TextContent({ el }: { el: Extract<TextEl, { type: 'text' }> }) {
  return (
    <>
      <div className="field">
        <div className="fl">文本内容</div>
        <LiveText multiline tokens label="文本内容" value={el.text} onChange={(text) => edit([el.id], () => ({ text }), `type:${el.id}`)} />
        <div className="meta"><span className="num">{graphemes(el.text)} 字</span><span>Enter 换行</span></div>
        <Fields el={el} what="文本" />
      </div>
      <div className="field help">提示：在画布上双击文本，或选中后按 <span className="kbd">Enter</span>，会直接跳到这里。</div>
    </>
  )
}

// Each key's value when all the elements agree, else undefined ("—" in the controls, UI spec 7.9).
function common(styles: TextStyle[]): Partial<TextStyle> {
  const out: Partial<Record<keyof TextStyle, unknown>> = {}
  for (const k of Object.keys(styles[0]) as (keyof TextStyle)[]) if (styles.every((s) => s[k] === styles[0][k])) out[k] = styles[0][k]
  return out as Partial<TextStyle>
}

const COLORS = [
  ['black', <><span className="swt b">A</span>黑字</>],
  ['white', <><span className="swt w">A</span>白字</>],
  ['invert', <><span className="swt i">A</span>反白</>],
] as const
const H_ALIGN = [['left', <Icon name="taL" size="sm" />, '左对齐'], ['center', <Icon name="taC" size="sm" />, '居中'],
  ['right', <Icon name="taR" size="sm" />, '右对齐'], ['justify', <Icon name="taJ" size="sm" />, '两端对齐']] as const
const V_ALIGN = [['top', <Icon name="vaT" size="sm" />, '顶部'], ['middle', <Icon name="vaM" size="sm" />, '垂直居中'],
  ['bottom', <Icon name="vaB" size="sm" />, '底部']] as const

let probe: CanvasRenderingContext2D | null | undefined
// The size 自动缩小 actually lands on, in half points (UI spec 7.2 "实际 11.5"), for the previewed data row;
// undefined without a 2D canvas.
function fittedPt(el: TextEl): number | undefined {
  const ctx = (probe ??= document.createElement('canvas').getContext('2d'))
  if (!ctx) return undefined
  const text = resolveContent(el, { row: previewRecord(), now: new Date(), serialIndex: 0 }).text
  const { fontDots } = layoutText(text, el.style, el, (g, st) => {
    ctx.font = fontCss(st, ptToDots(st.sizePt))
    return ctx.measureText(g).width
  })
  return snapPt(dotsToPt(fontDots))
}

/** 样式 for text, 时间 and 序列号 (UI spec 7.2); with several text-like elements it edits them all (7.9). */
export function TextStyleTab({ els }: { els: TextEl[] }) {
  const ids = els.map((e) => e.id)
  const s = common(els.map((e) => e.style))
  const set = (p: Partial<TextStyle>, key?: string, live?: boolean) =>
    edit(ids, (e) => ({ style: { ...(e as TextEl).style, ...p } }), key, live)
  const k = (field: string) => `${ids.join(',')}:${field}`
  const fitted = els.length === 1 && s.autoFit ? fittedPt(els[0]) : undefined
  return (
    <>
      <Row label="字形">
        <div className="tgroup">
          <Toggle label="加粗" pressed={s.bold} onChange={(bold) => set({ bold })}><b>B</b></Toggle>
          <Toggle label="斜体" pressed={s.italic} onChange={(italic) => set({ italic })}><i className="serif">I</i></Toggle>
          <Toggle label="下划线" pressed={s.underline} onChange={(underline) => set({ underline })}><u>U</u></Toggle>
          <Toggle label="删除线" pressed={s.strike} onChange={(strike) => set({ strike })}><s>S</s></Toggle>
        </div>
      </Row>
      <Row label="方向">
        <SegButtons label="文字方向" value={s.vertical === undefined ? undefined : s.vertical ? 'v' : 'h'}
          options={[['h', '横排'], ['v', '竖排']]} onChange={(v) => set({ vertical: v === 'v' })} />
      </Row>
      <Row label="颜色">
        <SegButtons className="colors" label="颜色" value={s.color} options={COLORS} onChange={(color) => set({ color })} />
      </Row>
      <Row label="字号" top>
        <div className="col">
          <div className="sizeline">
            <Slider label="字号" min={3} max={40} step={0.5} value={s.sizePt}
              onChange={(sizePt, done) => set({ sizePt }, `slider:${k('sizePt')}`, !done)} />
            <Stepper label="字号（磅）" min={3} max={120} step={0.5} value={s.sizePt}
              onChange={(sizePt) => set({ sizePt }, `step:${k('sizePt')}`)} />
          </div>
          {s.sizePt !== undefined && (
            <div className="help num">{ptHelp(s.sizePt)}{fitted !== undefined && fitted < s.sizePt && ` · 实际 ${fitted}`}</div>
          )}
          <label className="check">
            <input type="checkbox" checked={!!s.autoFit} ref={(i) => { if (i) i.indeterminate = s.autoFit === undefined }}
              onChange={(e) => set({ autoFit: e.target.checked })} />
            自动缩小以适应文本框
          </label>
        </div>
      </Row>
      <Row label="对齐">
        <div className="aligns">
          <SegButtons className="seg icon" label="水平对齐" value={s.align} options={H_ALIGN} onChange={(align) => set({ align })} />
          <SegButtons className="seg icon" label="垂直对齐" value={s.valign} options={V_ALIGN} onChange={(valign) => set({ valign })} />
        </div>
      </Row>
      <div className="pair">
        <div>
          <span className="rl">字距</span>
          <Stepper label="字距（毫米）" unit="mm" digits={1} min={-1} max={5} step={0.1} value={s.letterMm}
            onChange={(letterMm) => set({ letterMm }, `step:${k('letterMm')}`)} />
        </div>
        <div>
          <span className="rl">行距</span>
          <Stepper label="行距（毫米）" unit="mm" digits={1} min={-2} max={5} step={0.1} value={s.lineMm}
            onChange={(lineMm) => set({ lineMm }, `step:${k('lineMm')}`)} />
        </div>
      </div>
      <div className="swrow">
        <div><div className="t">按单词换行</div><div className="help">仅影响英文；中文始终逐字换行</div></div>
        <Switch label="按单词换行" checked={s.wordWrap} onChange={(wordWrap) => set({ wordWrap })} />
      </div>
    </>
  )
}

const CJK = /\p{Script=Han}/u
const SAMPLE = '花椒 Abc 123'
const FILTERS = [['recent', '最近'], ['fav', '收藏'], ['cjk', '中文'], ['latin', '西文'], ['uploaded', '已上传']] as const
type Filter = (typeof FILTERS)[number][0]

/** 字体 (UI spec 7.2): search, filters, a live preview per font; picking applies to every selected text element. */
export function FontTab({ els }: { els: TextEl[] }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>()
  const [fav, setFav] = useState(favFonts)
  useFonts((s) => s.version) // an upload or the system list adds rows
  const current = els.every((e) => e.style.font === els[0].style.font) ? els[0].style.font : undefined
  const own = els.length === 1 ? resolveContent(els[0], { now: new Date(), serialIndex: 0 }).text.split('\n')[0] : ''
  const sample = own && graphemes(own) <= 12 ? own : SAMPLE
  const recent = recentFonts()
  const pass: Record<Filter, (f: FontInfo) => boolean> = {
    recent: (f) => recent.includes(f.family), fav: (f) => fav.includes(f.family), cjk: (f) => f.cjk, latin: (f) => !f.cjk,
    uploaded: (f) => !!f.uploaded,
  }
  let list = fontsAvailable().filter((f) => (!filter || pass[filter](f)) && `${f.name} ${f.family}`.toLowerCase().includes(q.trim().toLowerCase()))
  if (filter === 'recent') list = list.sort((a, b) => recent.indexOf(a.family) - recent.indexOf(b.family))
  const pick = (font: string) => {
    edit(els.map((e) => e.id), (e) => ({ style: { ...(e as TextEl).style, font } }))
    pushRecentFont(font)
  }
  // Uploading picks the font at once: that's why it was uploaded.
  const upload = () => pickFile('.ttf,.otf,.woff2', (f) => void registerFont(f)
    .then((family) => { pick(family); toast(`已上传字体 ${family}`) })
    .catch(() => toast('这个字体文件打不开')))
  const allSystem = () => void loadSystemFonts()
    .then((n) => toast(n ? `已列出 ${n} 个系统字体` : '没有读到系统字体（可能未授权）'))
    .catch(() => toast('没有读取系统字体的权限'))
  return (
    <>
      <label className="search"><Icon name="search" size="sm" /><input placeholder="搜索字体" aria-label="搜索字体" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="chips">
        {FILTERS.map(([id, text]) => (
          <button key={id} type="button" className="chip" aria-pressed={filter === id} onClick={() => setFilter(filter === id ? undefined : id)}>{text}</button>
        ))}
      </div>
      {list.length ? (
        <ul className="fonts" aria-label="字体">
          {list.map((f) => {
            const latinOnly = !f.cjk && CJK.test(sample)
            return (
              <li key={f.family} className={f.family === current ? 'on' : undefined}>
                <button type="button" className="fpick" aria-pressed={f.family === current} onClick={() => pick(f.family)}>
                  <span className="fn">{f.name}{latinOnly && <span className="tag">不含中文</span>}</span>
                  <span className="fp" style={{ fontFamily: `"${f.family}"` }}>{latinOnly ? 'Abc 123' : sample}</span>
                </button>
                <span className="fa">
                  <button type="button" className={fav.includes(f.family) ? 'star on' : 'star'} aria-pressed={fav.includes(f.family)}
                    aria-label={`收藏 ${f.name}`} onClick={() => { toggleFav(f.family); setFav(favFonts()) }}>
                    <Icon name="star" size="sm" />
                  </button>
                  {f.family === current && <span className="ck"><Icon name="check" size="sm" /></span>}
                </span>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="hintbox nofont">{filter === 'uploaded' ? '还没有上传字体' : filter === 'fav' ? '点 ☆ 收藏常用字体' : '没有匹配的字体'}</div>
      )}
      <div className="ffoot">
        <button type="button" className="btn sm" onClick={upload}><Icon name="upload" size="sm" />上传字体</button>
        {canQuerySystemFonts() && <button type="button" className="link" onClick={allSystem}>显示全部系统字体 ›</button>}
      </div>
      <div className="help" style={{ marginTop: 8 }}>支持 .ttf .otf .woff2，保存在本机浏览器中。</div>
    </>
  )
}
