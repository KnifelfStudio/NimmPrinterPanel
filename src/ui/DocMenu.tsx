// The top bar's document controls (UI spec 4 b/j, 9.9): name + 文档菜单, 保存 + 保存为模板 popover, 未保存 dialog.
import { useMemo, useRef, useState } from 'react'
import { useStore } from '../model/store'
import { exportTemplate } from '../storage/templates'
import { MOD } from './actions'
import { Dialog, useDismiss } from './Dialog'
import { guard, isDirty, newLabel, openFile, rename, requestSave, requestSaveAs, save, saveAs, suggestName, useSession } from './docs'
import { download } from './download'
import { Icon } from './icons'
import { pickFile } from './images'
import { toast } from './Toast'

const exportFile = () => {
  const { doc } = useStore.getState()
  void exportTemplate(doc).then((b) => download(b, doc.name)).catch((e) => toast(`导出失败：${e instanceof Error ? e.message : String(e)}`))
}
export const importFile = () => pickFile('.json,application/json', (f) => guard(() => void openFile(f)))

function useDirty() {
  const doc = useStore((s) => s.doc)
  const saved = useSession((s) => s.saved)
  return useMemo(() => isDirty(doc, saved), [doc, saved])
}

export function DocName() {
  const name = useStore((s) => s.doc.name)
  const dirty = useDirty()
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const close = () => { setOpen(false); setRenaming(false) }
  useDismiss(open, close, wrap)
  const item = (label: string, run: () => void, keys?: string) => (
    <button type="button" className="mitem" onClick={() => { close(); run() }}>{label}{keys && <span className="keys">{keys}</span>}</button>
  )
  return (
    <div className="docwrap" ref={wrap}>
      <button type="button" className="docname" title={name} aria-haspopup="dialog" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <span className="name">{name}</span>
        {dirty && <span className="dirty" role="img" aria-label="有未保存的修改" />}
        <Icon name="chev" size="sm" />
      </button>
      {open && (
        <div className="popover docmenu" role="dialog" aria-label="文档菜单">
          {renaming ? (
            <form className="popform" onSubmit={(e) => { e.preventDefault(); void rename(new FormData(e.currentTarget).get('name') as string); close() }}>
              <input name="name" className="tinput" aria-label="名称" defaultValue={name} autoFocus onFocus={(e) => e.target.select()} />
              <button className="btn sm primary">确定</button>
            </form>
          ) : (
            <>
              {item('新建空白标签', () => guard(newLabel))}
              <button type="button" className="mitem" onClick={() => setRenaming(true)}>重命名</button>
              {item('另存为…', requestSaveAs, `⇧${MOD}S`)}
              <div className="msep" />
              {item('导出为文件 (.json)', exportFile)}
              {item('从文件导入', importFile)}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function SaveForm({ as }: { as: boolean }) {
  const doc = useStore.getState().doc
  const rows = doc.data?.rows.length
  const [name, setName] = useState(() => (as ? doc.name : suggestName(doc)))
  const [withData, setWithData] = useState(useSession.getState().saved?.withData ?? true)
  const wrap = useRef<HTMLFormElement>(null)
  const cancel = () => useSession.setState({ popover: undefined, pending: undefined })
  useDismiss(true, cancel, wrap)
  return (
    <form ref={wrap} className="popover savepop" role="dialog" aria-label={as ? '另存为' : '保存为模板'}
      onSubmit={(e) => { e.preventDefault(); void saveAs(name, withData) }}>
      <b>{as ? '另存为' : '保存为模板'}</b>
      <label>名称<input className="tinput" value={name} autoFocus placeholder="未命名标签" onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} /></label>
      {!!rows && (
        <label className="check"><input type="checkbox" checked={withData} onChange={(e) => setWithData(e.target.checked)} />同时保存数据（{rows} 行）</label>
      )}
      <div className="popacts">
        <button type="button" className="btn sm" onClick={cancel}>取消</button>
        <button className="btn sm primary">保存</button>
      </div>
    </form>
  )
}

export function SaveButton() {
  const dirty = useDirty()
  const saved = useSession((s) => !!s.saved)
  const popover = useSession((s) => s.popover)
  const clean = saved && !dirty
  return (
    <div className="savewrap">
      <button type="button" className="btn save" aria-label="保存" aria-disabled={clean} data-tip={clean ? '没有修改' : `保存  ${MOD}S`} onClick={requestSave}>
        <Icon name="save" /><span className="lbl">保存</span>
      </button>
      {popover && <SaveForm key={popover} as={popover === 'saveAs'} />}
    </div>
  )
}

/** 未保存 (UI spec 9.9): [不保存] [取消] [保存] before the document is replaced. */
export function UnsavedDialog() {
  const pending = useSession((s) => s.pending)
  const popover = useSession((s) => s.popover)
  if (!pending || popover) return null
  const drop = () => useSession.setState({ pending: undefined })
  return (
    <Dialog title="未保存的修改" width={440} onClose={() => { if (!useSession.getState().popover) drop() }}
      footer={
        <>
          <button type="button" className="btn" onClick={() => { drop(); pending() }}>不保存</button>
          <button type="button" className="btn" onClick={drop}>取消</button>
          <button type="button" className="btn primary" data-autofocus onClick={() => void save()}>保存</button>
        </>
      }>
      「{useStore.getState().doc.name}」有未保存的修改
    </Dialog>
  )
}
