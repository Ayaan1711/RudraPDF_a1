import { Copy, Lock, PanelRightClose, ShieldCheck, Trash2 } from 'lucide-react';
import type { Annot, DocMetadata } from '../lib/types';
import { cssFont, formatBytes, isBoxKind } from '../lib/geometry';

interface Props {
  selected: Annot | null;
  onUpdate: (patch: Partial<Annot>) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  meta: DocMetadata;
  onMeta: (patch: Partial<DocMetadata>) => void;
  fileName: string;
  pageCount: number;
  bytesSize: number;
  dirty?: boolean;
  onOpenSecurity: () => void;
  onClose: () => void;
}

const COLORS = ['#111827', '#e11d48', '#ea580c', '#f5c518', '#059669', '#2563eb', '#7c3aed', '#ffffff'];

export default function RightPanel({
  selected,
  onUpdate,
  onDelete,
  onDuplicate,
  meta,
  onMeta,
  fileName,
  pageCount,
  bytesSize,
  dirty,
  onOpenSecurity,
  onClose,
}: Props) {
  return (
    <aside className="right-panel">
      <div className="panel-head">
        <span className="panel-title">{selected ? 'Properties' : 'Document'}</span>
        <button className="mini-btn" onClick={onClose} title="Hide panel">
          <PanelRightClose size={13} />
        </button>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
        {selected ? (
          <>
            <div className="right-section">
              <h4>{selected.kind} mark-up</h4>
              <div className="prop-grid">
                {selected.kind !== 'image' && (
                  <div className="prop-row">
                    <span>Colour</span>
                    <div className="row-ctl">
                      <div className="swatch-row">
                        {COLORS.map((c) => (
                          <button
                            key={c}
                            className={`swatch${selected.color.toLowerCase() === c ? ' selected' : ''}`}
                            style={{ background: c }}
                            onClick={() => onUpdate({ color: c })}
                            title={c}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                {selected.kind !== 'image' && (
                  <div className="prop-row">
                    <span>Opacity</span>
                    <div className="row-ctl">
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={selected.opacity}
                        onChange={(e) => onUpdate({ opacity: Number(e.target.value) })}
                      />
                      <span className="panel-sub">{Math.round(selected.opacity * 100)}%</span>
                    </div>
                  </div>
                )}
                {['rect', 'ellipse', 'line', 'arrow', 'ink'].includes(selected.kind) && (
                  <div className="prop-row">
                    <span>Stroke</span>
                    <div className="row-ctl">
                      <input
                        type="number"
                        className="num-input"
                        min={0.5}
                        max={30}
                        step={0.5}
                        value={selected.strokeWidth}
                        onChange={(e) => onUpdate({ strokeWidth: Number(e.target.value) || 1 })}
                      />
                    </div>
                  </div>
                )}
                {['rect', 'ellipse'].includes(selected.kind) && (
                  <label className="check-row" style={{ marginTop: 2 }}>
                    <input
                      type="checkbox"
                      checked={selected.filled}
                      onChange={(e) => onUpdate({ filled: e.target.checked })}
                    />
                    Filled shape
                  </label>
                )}
                {['text', 'note'].includes(selected.kind) && (
                  <>
                    <div className="prop-row">
                      <span>Font</span>
                      <div className="row-ctl">
                        <select
                          className="select-input"
                          style={{ width: 105 }}
                          value={selected.fontFamily}
                          onChange={(e) => onUpdate({ fontFamily: e.target.value as Annot['fontFamily'] })}
                        >
                          <option>Helvetica</option>
                          <option>Times</option>
                          <option>Courier</option>
                        </select>
                        <input
                          type="number"
                          className="num-input"
                          min={6}
                          max={96}
                          value={selected.fontSize}
                          onChange={(e) => onUpdate({ fontSize: Number(e.target.value) || 12 })}
                        />
                      </div>
                    </div>
                    <div className="form-row">
                      <label>Text</label>
                      <textarea
                        className="textarea-input"
                        value={selected.text ?? ''}
                        onChange={(e) => onUpdate({ text: e.target.value })}
                        rows={4}
                        style={{
                          fontFamily: cssFont(selected.fontFamily, selected.bold, selected.italic),
                          fontSize: Math.min(selected.fontSize, 15),
                        }}
                      />
                    </div>
                  </>
                )}
                {isBoxKind(selected.kind) && (
                  <div className="form-grid-2" style={{ marginTop: 2 }}>
                    <div className="form-row">
                      <label>X</label>
                      <input
                        type="number"
                        className="text-input"
                        value={Math.round(selected.x)}
                        onChange={(e) => onUpdate({ x: Number(e.target.value) })}
                      />
                    </div>
                    <div className="form-row">
                      <label>Y</label>
                      <input
                        type="number"
                        className="text-input"
                        value={Math.round(selected.y)}
                        onChange={(e) => onUpdate({ y: Number(e.target.value) })}
                      />
                    </div>
                    <div className="form-row">
                      <label>Width</label>
                      <input
                        type="number"
                        className="text-input"
                        value={Math.round(selected.w)}
                        onChange={(e) => onUpdate({ w: Math.max(4, Number(e.target.value)) })}
                      />
                    </div>
                    <div className="form-row">
                      <label>Height</label>
                      <input
                        type="number"
                        className="text-input"
                        value={Math.round(selected.h)}
                        onChange={(e) => onUpdate({ h: Math.max(4, Number(e.target.value)) })}
                      />
                    </div>
                  </div>
                )}
                <div className="btn-row" style={{ marginTop: 4 }}>
                  <button className="btn sm" style={{ flex: 1 }} onClick={() => onDuplicate(selected.id)}>
                    <Copy size={12} /> Duplicate
                  </button>
                  <button className="btn sm danger" style={{ flex: 1 }} onClick={() => onDelete(selected.id)}>
                    <Trash2 size={12} /> Delete
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="right-section">
              <h4>File</h4>
              <div className="kv"><span>Name</span><b style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fileName}</b></div>
              <div className="kv"><span>Pages</span><b>{pageCount}</b></div>
              <div className="kv"><span>Size</span><b>{formatBytes(bytesSize)}</b></div>
              <div className="kv"><span>Saved</span><b>{dirty ? 'Not yet' : 'Saved'}</b></div>
            </div>

            <div className="right-section">
              <h4>Metadata</h4>
              <div className="prop-grid">
                <div className="form-row">
                  <label>Title</label>
                  <input className="text-input" value={meta.title} onChange={(e) => onMeta({ title: e.target.value })} />
                </div>
                <div className="form-row">
                  <label>Author</label>
                  <input className="text-input" value={meta.author} onChange={(e) => onMeta({ author: e.target.value })} />
                </div>
                <div className="form-row">
                  <label>Subject</label>
                  <input className="text-input" value={meta.subject} onChange={(e) => onMeta({ subject: e.target.value })} />
                </div>
                <div className="form-row">
                  <label>Keywords</label>
                  <input className="text-input" value={meta.keywords} onChange={(e) => onMeta({ keywords: e.target.value })} placeholder="comma, separated" />
                </div>
              </div>
            </div>

            <div className="right-section">
              <h4>Security</h4>
              <div className="callout good" style={{ marginBottom: 8 }}>
                <ShieldCheck size={14} style={{ flex: '0 0 auto', marginTop: 1 }} />
                <span>No protection banner or watermark is ever added to exports.</span>
              </div>
              <div className="btn-row">
                <button className="btn sm" style={{ flex: 1 }} onClick={onOpenSecurity}>
                  <Lock size={12} /> Password
                </button>
              </div>
              <p className="hint" style={{ marginTop: 8 }}>
                Protect a copy with AES-256, or unlock a document you already have the password for.
              </p>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
