// 模板 tab (UI spec 5.2): the library, and the only backup path (导出全部 / 导入).
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../model/store'
import { loadUserFonts } from '../../storage/fonts'
import { exportAll, importAll, listTemplates, loadTemplate, setThumb, type TemplateInfo } from '../../storage/templates'
import { useDismiss } from '../Dialog'
import { duplicateTemplate, guard, newLabel, openTemplate, removeTemplate, renameTemplate, thumbnail, useSession } from '../docs'
import { ago, download } from '../download'
import { Icon } from '../icons'
import { pickFile } from '../images'
import { sameSize, sizeText } from '../stock'
import { toast } from '../Toast'

const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e))

export const backup = () => void exportAll().then((b) => download(b, `N1标签备份-${new Date().toISOString().slice(0, 10)}`)).catch(fail)
export const restoreBackup = () => pickFile('.json,application/json', (f) => void f.text().then(importAll).then(async (r) => {
  await loadUserFonts()
  useSession.setState((s) => ({ library: s.library + 1 }))
  toast(r.added || r.fonts ? `已导入 ${r.added} 个模板${r.fonts ? `、${r.fonts} 个字体` : ''}` : '没有新的内容可导入')
}).catch(fail))

const drawn = new Set<string>() // templates whose missing thumbnail was tried this session

function Card({ t, open }: { t: TemplateInfo; open: boolean }) {
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(menu, () => setMenu(false), ref)
  // Imported templates arrive without a picture.
  useEffect(() => {
    if (t.thumb || drawn.has(t.id)) return
    drawn.add(t.id)
    void loadTemplate(t.id).then(thumbnail).then(async (png) => {
      if (!png) return
      await setThumb(t.id, png)
      useSession.setState((s) => ({ library: s.library + 1 }))
    }).catch(() => {})
  }, [t.id, t.thumb])
  const show = () => guard(() => void openTemplate(t.id))
  const item = (label: string, run: () => void) => (
    <button type="button" className="mitem" onClick={() => { setMenu(false); run() }}>{label}</button>
  )
  return (
    <div className={open ? 'tcard on' : 'tcard'} ref={ref}>
      <button type="button" className="topen" aria-current={open || undefined} onClick={show}>
        <span className={`tthumb ${t.material}`}>{t.thumb && <img src={t.thumb} alt="" />}</span>
        {!renaming && <span className="tname" title={t.name}>{t.name}</span>}
      </button>
      {renaming && (
        <form onSubmit={(e) => { e.preventDefault(); void renameTemplate(t.id, new FormData(e.currentTarget).get('name') as string).catch(fail); setRenaming(false) }}>
          <input name="name" className="tinput" aria-label="模板名称" defaultValue={t.name} autoFocus onFocus={(e) => e.target.select()}
            onBlur={() => setRenaming(false)} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) setRenaming(false) }} />
        </form>
      )}
      <span className="tmeta num">{sizeText(t).replace(' mm', '').replace(' × ', '×')} · {ago(t.updatedAt)}</span>
      <button type="button" className="ibtn xs tmore" aria-label={`${t.name} 的更多操作`} aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="more" size="sm" /></button>
      {menu && (
        <div className="popover tmenu" role="dialog" aria-label="模板操作">
          {item('打开', show)}
          {item('创建副本', () => void duplicateTemplate(t.id).catch(fail))}
          {item('重命名', () => setRenaming(true))}
          {item('删除', () => void removeTemplate(t.id).catch(fail))}
        </div>
      )}
    </div>
  )
}

export function Templates() {
  const library = useSession((s) => s.library)
  const openId = useSession((s) => s.saved?.id)
  const label = useStore((s) => s.doc.label)
  const [list, setList] = useState<TemplateInfo[]>()
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  useEffect(() => {
    let on = true
    void listTemplates().then((l) => on && setList(l)).catch(() => on && setList([]))
    return () => { on = false }
  }, [library])
  const found = (list ?? []).filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()))
  const shown = all ? found : found.filter((t) => sameSize(t, label))
  // 全部 is grouped by size.
  const groups = [...new Set(all ? shown.map(sizeText) : [''])]
  return (
    <div className="tpl">
      <label className="search"><Icon name="search" size="sm" /><input placeholder="搜索模板" aria-label="搜索模板" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="chips">
        <button type="button" className="chip" aria-pressed={!all} onClick={() => setAll(false)}>当前尺寸</button>
        <button type="button" className="chip" aria-pressed={all} onClick={() => setAll(true)}>全部</button>
        <span className="spacer" />
        <button type="button" className="chip" onClick={() => guard(newLabel)}><Icon name="plus" size="sm" />新建空白</button>
      </div>
      {list && !list.length ? (
        <div className="empty">
          <div className="ew"><Icon name="template" size="lg" /></div>
          <p>还没有模板 · 编辑好标签后按 Ctrl+S 保存到这里</p>
        </div>
      ) : list && !shown.length ? (
        <div className="hintbox">{q ? '没有匹配的模板' : '这个尺寸还没有模板，点「全部」查看其他尺寸。'}</div>
      ) : groups.map((g) => (
        <section key={g}>
          {g && <div className="sec">{g}</div>}
          <div className="tcards">
            {shown.filter((t) => !g || sizeText(t) === g).map((t) => <Card key={t.id} t={t} open={t.id === openId} />)}
          </div>
        </section>
      ))}
      <div className="tfoot">
        <button type="button" className="btn sm" onClick={backup}>导出全部</button>
        <button type="button" className="btn sm" onClick={restoreBackup}>导入</button>
      </div>
    </div>
  )
}
