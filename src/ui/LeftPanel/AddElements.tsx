import { Fragment, useState } from 'react'
import { addTile, TILE_MIME, TILES, type Tile } from '../actions'
import { Icon, type IconName } from '../icons'
import { pickImage } from '../images'

const GROUPS: [string, Tile[]][] = [
  ['基础', ['text', 'time', 'serial']],
  ['条码', ['barcode', 'qr']],
  ['图形', ['image', 'rect', 'ellipse', 'line', 'frame']],
]
const ICONS: Record<Tile, IconName> = {
  text: 'text', time: 'clock', serial: 'serial', barcode: 'barcode', qr: 'qr',
  image: 'image', rect: 'rect', ellipse: 'ellipse', line: 'line', frame: 'frame',
}
const TIP_KEY = 'n1.tip.add.dismissed'
const label = (t: Tile) => TILES.find((x) => x.tile === t)!.label

const tipDismissed = () => {
  try {
    return localStorage.getItem(TIP_KEY) === '1'
  } catch {
    return false
  }
}

/** 添加元素 (UI spec 5.1): click adds centred and selected; drag drops it on the canvas at the drop point. */
export function AddElements({ onAdded }: { onAdded: () => void }) {
  const [tip, setTip] = useState(() => !tipDismissed())
  const dismiss = () => {
    setTip(false)
    try {
      localStorage.setItem(TIP_KEY, '1')
    } catch {
      // stays dismissed for this session only
    }
  }
  return (
    <>
      {GROUPS.map(([title, tiles]) => (
        <Fragment key={title}>
          <div className="sec">{title}</div>
          <div className="tiles">
            {tiles.map((t) => (
              <button key={t} className="tile" data-tile={t} draggable
                onClick={() => { if (t === 'image') pickImage(); else addTile(t); onAdded() }}
                onDragStart={(e) => { e.dataTransfer.setData(TILE_MIME, t); e.dataTransfer.effectAllowed = 'copy' }}
                onDragEnd={(e) => e.dataTransfer.dropEffect !== 'none' && onAdded()}>
                <span className="tw"><Icon name={ICONS[t]} /></span>{label(t)}
              </button>
            ))}
          </div>
        </Fragment>
      ))}
      {tip && (
        <div className="tipcard">
          <Icon name="info" size="sm" />
          <span>点击添加到标签中央，或直接拖到画布上。</span>
          <button className="ibtn xs" aria-label="关闭提示" data-tip="不再显示" onClick={dismiss}><Icon name="x" size="sm" /></button>
        </div>
      )}
    </>
  )
}
