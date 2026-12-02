import {
  ArrowUpRight,
  Circle,
  Eraser,
  Highlighter,
  ImagePlus,
  Minus,
  MousePointer2,
  PenLine,
  PenTool,
  Redo2,
  Square,
  StickyNote,
  Type,
  Undo2,
  Hand,
  ShieldAlert,
} from 'lucide-react';
import type { Style, Tool } from '../lib/types';
import { HIGHLIGHT_COLORS, INK_COLORS, SWATCHES } from '../lib/geometry';

interface Props {
  tool: Tool;
  setTool: (t: Tool) => void;
  style: Style;
  setStyle: (patch: Partial<Style>) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onPickImage: () => void;
  onSignature: () => void;
}

const TOOLS: { id: Tool; label: string; icon: typeof Type; hint: string }[] = [
  { id: 'select', label: 'Select', icon: MousePointer2, hint: 'Select and move mark-ups (V)' },
  { id: 'hand', label: 'Pan', icon: Hand, hint: 'Pan the document (H)' },
  { id: 'text', label: 'Text', icon: Type, hint: 'Add a text box (T)' },
  { id: 'note', label: 'Note', icon: StickyNote, hint: 'Add a sticky note (N)' },
  { id: 'highlight', label: 'Highlight', icon: Highlighter, hint: 'Highlight an area (M)' },
  { id: 'ink', label: 'Ink', icon: PenTool, hint: 'Freehand draw (D)' },
  { id: 'rect', label: 'Box', icon: Square, hint: 'Draw a rectangle (R)' },
  { id: 'ellipse', label: 'Circle', icon: Circle, hint: 'Draw an ellipse (O)' },
  { id: 'line', label: 'Line', icon: Minus, hint: 'Draw a line (L)' },
  { id: 'arrow', label: 'Arrow', icon: ArrowUpRight, hint: 'Draw an arrow (A)' },
  { id: 'redact', label: 'Redact', icon: ShieldAlert, hint: 'Mark content for redaction (X)' },
  { id: 'eraser', label: 'Erase', icon: Eraser, hint: 'Click a mark-up to delete it (E)' },
];

export default function Toolbar({
  tool,
  setTool,
  style,
  setStyle,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onPickImage,
  onSignature,
}: Props) {
  const showFont = tool === 'text' || tool === 'note';
  const showStroke = ['ink', 'rect', 'ellipse', 'line', 'arrow', 'redact'].includes(tool);
  const showFill = tool === 'rect' || tool === 'ellipse';
  const showOpacity = ['highlight', 'ink', 'rect', 'ellipse', 'line', 'arrow', 'text', 'note', 'image'].includes(tool);
  const swatches = tool === 'highlight' ? HIGHLIGHT_COLORS : tool === 'ink' ? INK_COLORS : SWATCHES;

  return (
    <div className="toolbar">
      <button
        className="btn icon ghost"
        onClick={onUndo}
        disabled={!canUndo}
        title="Undo (Ctrl/Cmd+Z)"
        aria-label="Undo"
      >
        <Undo2 size={16} />
      </button>
      <button
        className="btn icon ghost"
        onClick={onRedo}
        disabled={!canRedo}
        title="Redo (Ctrl/Cmd+Shift+Z)"
        aria-label="Redo"
      >
        <Redo2 size={16} />
      </button>
      <div className="divider-v" />

      {TOOLS.map(({ id, label, icon: Icon, hint }) => (
        <button
          key={id}
          className={`tool${tool === id ? ' active' : ''}`}
          onClick={() => setTool(id)}
          title={hint}
          aria-pressed={tool === id}
        >
          <Icon size={16} />
          <span className="tool-label">{label}</span>
        </button>
      ))}

      <button className="tool" onClick={onPickImage} title="Insert an image or signature PNG">
        <ImagePlus size={16} />
        <span className="tool-label">Image</span>
      </button>
      <button className="tool" onClick={onSignature} title="Draw a signature">
        <PenLine size={16} />
        <span className="tool-label">Sign</span>
      </button>

      <div className="divider-v" />

      <div className="style-group">
        {tool === 'redact' ? (
          <span className="field-label">Redaction boxes export black</span>
        ) : (
          <div className="swatch-row">
            {swatches.map((c) => (
              <button
                key={c}
                className={`swatch${style.color.toLowerCase() === c ? ' selected' : ''}`}
                style={{ background: c }}
                onClick={() => setStyle({ color: c })}
                title={`Colour ${c}`}
                aria-label={`Colour ${c}`}
              />
            ))}
          </div>
        )}
      </div>

      {showOpacity && (
        <div className="style-group">
          <span className="field-label">Opacity</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={style.opacity}
            onChange={(e) => setStyle({ opacity: Number(e.target.value) })}
            title={`Opacity ${Math.round(style.opacity * 100)}%`}
          />
        </div>
      )}

      {showStroke && (
        <div className="style-group">
          <span className="field-label">Stroke</span>
          <input
            type="number"
            className="num-input"
            min={0.5}
            max={30}
            step={0.5}
            value={style.strokeWidth}
            onChange={(e) => setStyle({ strokeWidth: Math.max(0.5, Number(e.target.value) || 1) })}
            title="Stroke width in points"
          />
        </div>
      )}

      {showFill && (
        <label className="check-row" style={{ fontSize: 11 }}>
          <input
            type="checkbox"
            checked={style.filled}
            onChange={(e) => setStyle({ filled: e.target.checked })}
          />
          Filled
        </label>
      )}

      {showFont && (
        <div className="style-group">
          <select
            className="select-input"
            style={{ width: 96, height: 26, padding: '0 20px 0 7px', fontSize: 11 }}
            value={style.fontFamily}
            onChange={(e) => setStyle({ fontFamily: e.target.value as Style['fontFamily'] })}
            title="Font family"
          >
            <option value="Helvetica">Helvetica</option>
            <option value="Times">Times</option>
            <option value="Courier">Courier</option>
          </select>
          <input
            type="number"
            className="num-input"
            min={6}
            max={96}
            value={style.fontSize}
            onChange={(e) => setStyle({ fontSize: Math.max(6, Number(e.target.value) || 12) })}
            title="Font size"
          />
          <button
            className={`btn sm icon${style.bold ? ' primary' : ' ghost'}`}
            onClick={() => setStyle({ bold: !style.bold })}
            title="Bold"
            aria-pressed={style.bold}
          >
            <strong>B</strong>
          </button>
          <button
            className={`btn sm icon${style.italic ? ' primary' : ' ghost'}`}
            onClick={() => setStyle({ italic: !style.italic })}
            title="Italic"
            aria-pressed={style.italic}
          >
            <em>I</em>
          </button>
        </div>
      )}
    </div>
  );
}
