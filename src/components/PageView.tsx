import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { PDFDocumentProxy } from '../lib/pdf';
import type { NewFieldSpec } from '../lib/formBuilder';
import type { Annot, AnnotKind, PageSize, Pt, Style, Tool } from '../lib/types';
import {
  annotBounds,
  baseAnnot,
  clamp,
  cssFont,
  isBoxKind,
  moveAnnot,
  wrapText,
} from '../lib/geometry';

const kindForTool: Partial<Record<Tool, AnnotKind>> = {
  highlight: 'highlight',
  text: 'text',
  note: 'note',
  ink: 'ink',
  rect: 'rect',
  ellipse: 'ellipse',
  line: 'line',
  arrow: 'arrow',
  redact: 'redact',
};

interface Props {
  pdf: PDFDocumentProxy;
  pageIndex: number;
  pageSize: PageSize;
  scale: number;
  annotations: Annot[];
  tool: Tool;
  style: Style;
  selectedId: string | null;
  editingId: string | null;
  current: boolean;
  visible: boolean;
  onSelect: (id: string | null) => void;
  onBeginEdit: () => void;
  onUpdate: (id: string, patch: Partial<Annot>) => void;
  onCreate: (annot: Annot) => void;
  onDelete: (id: string) => void;
  onStartTextEdit: (id: string | null) => void;
  setPageEl: (el: HTMLDivElement | null) => void;
  fieldPlacement: NewFieldSpec | null;
  onPlaceField: (pageIndex: number, x: number, y: number) => void;
}

interface Gesture {
  mode: 'draw' | 'move' | 'resize';
  start: Pt;
  id?: string;
  original?: Annot;
  handle?: string;
}

function arrowHead(a: Annot): string {
  const x1 = a.x1 ?? a.x;
  const y1 = a.y1 ?? a.y;
  const x2 = a.x2 ?? a.x;
  const y2 = a.y2 ?? a.y;
  const len = Math.max(8, a.strokeWidth * 4);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const p1 = { x: x2 - len * Math.cos(ang - 0.42), y: y2 - len * Math.sin(ang - 0.42) };
  const p2 = { x: x2 - len * Math.cos(ang + 0.42), y: y2 - len * Math.sin(ang + 0.42) };
  return `${x2},${y2} ${p1.x},${p1.y} ${p2.x},${p2.y}`;
}

function textLines(a: Annot): string[] {
  const font = cssFont(a.fontFamily, a.bold, a.italic);
  const width = Math.max(a.w - 2, 10);
  return wrapText(a.text ?? '', width, a.fontSize, font);
}

export default function PageView(props: Props) {
  const {
    pdf,
    pageIndex,
    pageSize,
    scale,
    annotations,
    tool,
    style,
    selectedId,
    editingId,
    current,
    visible,
    onSelect,
    onBeginEdit,
    onUpdate,
    onCreate,
    onDelete,
    onStartTextEdit,
    setPageEl,
    fieldPlacement,
    onPlaceField,
  } = props;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawnRef = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const draftRef = useRef<Annot | null>(null);
  const [draft, setDraft] = useState<Annot | null>(null);
  const applyDraft = (next: Annot | null) => {
    draftRef.current = next;
    setDraft(next);
  };
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const width = pageSize.width * scale;
  const height = pageSize.height * scale;

  useEffect(() => {
    // Off-screen pages keep their shell (so layout and scroll position stay
    // exact) but never hold a canvas bitmap: one that has been scrolled away is
    // released, and painted again when it comes back into the window.
    if (!visible) {
      const canvas = canvasRef.current;
      if (canvas && drawnRef.current) {
        canvas.width = 1;
        canvas.height = 1;
        drawnRef.current = false;
      }
      return;
    }
    let cancelled = false;
    let task: { cancel: () => void } | null = null;
    if (!drawnRef.current) setLoading(true);
    setFailed(false);
    (async () => {
      try {
        const page = await pdf.getPage(pageIndex + 1);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const vp = page.getViewport({ scale: scale * dpr });
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const renderTask = page.render({ canvasContext: ctx, viewport: vp });
        task = renderTask;
        await renderTask.promise;
        if (!cancelled) {
          drawnRef.current = true;
          setLoading(false);
        }
      } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        if (!cancelled && name !== 'RenderingCancelledException') {
          setFailed(true);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        /* already finished */
      }
    };
  }, [pdf, pageIndex, scale, pageSize, visible]);

  useEffect(() => {
    if (editingId) {
      const el = textareaRef.current;
      if (el) {
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }, [editingId]);

  const localPoint = (e: ReactPointerEvent): Pt => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * pageSize.width,
      y: ((e.clientY - rect.top) / rect.height) * pageSize.height,
    };
  };

  const startDrawing = (e: ReactPointerEvent) => {
    const kind = kindForTool[tool];
    if (!kind || e.button !== 0) return;
    e.preventDefault();
    const p = localPoint(e);
    const base = baseAnnot(pageIndex, style, {
      kind,
      x: p.x,
      y: p.y,
      w: 0,
      h: 0,
    });
    if (kind === 'line' || kind === 'arrow') {
      base.x1 = p.x;
      base.y1 = p.y;
      base.x2 = p.x;
      base.y2 = p.y;
    }
    if (kind === 'ink') {
      base.points = [p];
      base.strokeWidth = Math.max(1, style.strokeWidth);
    }
    if (kind === 'redact') {
      base.color = '#000000';
      base.opacity = 1;
      base.filled = true;
    }
    if (kind === 'highlight') {
      base.opacity = Math.min(style.opacity, 0.5);
      base.filled = true;
    }
    gesture.current = { mode: 'draw', start: p };
    applyDraft(base);
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
    onSelect(null);
  };

  const startMove = (e: ReactPointerEvent, a: Annot) => {
    e.stopPropagation();
    if (tool !== 'select') return;
    onSelect(a.id);
    onBeginEdit();
    const p = localPoint(e);
    gesture.current = { mode: 'move', start: p, id: a.id, original: a };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const startResize = (e: ReactPointerEvent, a: Annot, handle: string) => {
    e.stopPropagation();
    const p = localPoint(e);
    onBeginEdit();
    gesture.current = { mode: 'resize', start: p, id: a.id, original: a, handle };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const p = localPoint(e);
    const current = draftRef.current;
    if (g.mode === 'draw' && current) {
      if (current.kind === 'ink') {
        const pts = current.points ?? [];
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.7) {
          applyDraft({ ...current, points: [...pts, p] });
        }
        return;
      }
      if (current.kind === 'line' || current.kind === 'arrow') {
        applyDraft({ ...current, x2: p.x, y2: p.y });
        return;
      }
      const x = Math.min(g.start.x, p.x);
      const y = Math.min(g.start.y, p.y);
      applyDraft({
        ...current,
        x,
        y,
        w: Math.abs(p.x - g.start.x),
        h: Math.abs(p.y - g.start.y),
      });
      return;
    }
    if (g.mode === 'move' && g.id && g.original) {
      const moved = moveAnnot(g.original, p.x - g.start.x, p.y - g.start.y);
      onUpdate(g.id, {
        x: moved.x,
        y: moved.y,
        x1: moved.x1,
        y1: moved.y1,
        x2: moved.x2,
        y2: moved.y2,
        points: moved.points,
      });
      return;
    }
    if (g.mode === 'resize' && g.id && g.original) {
      const o = g.original;
      const dx = p.x - g.start.x;
      const dy = p.y - g.start.y;
      let { x, y, w, h } = o;
      if (g.handle?.includes('w')) {
        x = o.x + dx;
        w = o.w - dx;
      }
      if (g.handle?.includes('e')) w = o.w + dx;
      if (g.handle?.includes('n')) {
        y = o.y + dy;
        h = o.h - dy;
      }
      if (g.handle?.includes('s')) h = o.h + dy;
      if (w < 8) {
        if (g.handle?.includes('w')) x = o.x + o.w - 8;
        w = 8;
      }
      if (h < 8) {
        if (g.handle?.includes('n')) y = o.y + o.h - 8;
        h = 8;
      }
      onUpdate(g.id, { x, y, w, h });
    }
  };

  const finish = (e: ReactPointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const current = draftRef.current;
    if (!g || g.mode !== 'draw' || !current) return;
    let annot = current;
    const tooSmall = annot.w < 3 && annot.h < 3;
    if (annot.kind === 'text') {
      annot = {
        ...annot,
        w: Math.max(annot.w, Math.max(180, annot.fontSize * 12)),
        h: Math.max(annot.h, annot.fontSize * 1.6),
        text: annot.text ?? '',
        color: annot.color === '#f5c518' ? '#111827' : annot.color,
      };
    } else if (annot.kind === 'note') {
      annot = {
        ...annot,
        x: tooSmall ? annot.x : annot.x,
        y: tooSmall ? annot.y : annot.y,
        w: Math.max(annot.w, 190),
        h: Math.max(annot.h, 96),
        text: annot.text ?? '',
        fontSize: Math.min(annot.fontSize, 11),
        color: '#3b2f00',
      };
    } else if (annot.kind === 'highlight') {
      if (tooSmall) {
        applyDraft(null);
        return;
      }
    } else if (annot.kind === 'redact') {
      if (tooSmall) {
        applyDraft(null);
        return;
      }
    } else if (annot.kind === 'ink') {
      if ((annot.points ?? []).length < 2) {
        applyDraft(null);
        return;
      }
    } else if (annot.kind === 'line' || annot.kind === 'arrow') {
      if (Math.hypot((annot.x2 ?? 0) - (annot.x1 ?? 0), (annot.y2 ?? 0) - (annot.y1 ?? 0)) < 4) {
        applyDraft(null);
        return;
      }
    } else if (annot.kind === 'rect' || annot.kind === 'ellipse') {
      if (tooSmall) {
        applyDraft(null);
        return;
      }
    }
    applyDraft(null);
    onCreate(annot);
    if (annot.kind === 'text' || annot.kind === 'note') {
      onStartTextEdit(annot.id);
    }
  };

  const pageAnnotations = annotations.filter((a) => a.page === pageIndex);
  const selected = selectedId
    ? pageAnnotations.find((a) => a.id === selectedId)
    : undefined;
  const editing = editingId ? pageAnnotations.find((a) => a.id === editingId) : undefined;
  const drawing = !!kindForTool[tool] || (tool === 'field' && !!fieldPlacement);
  const layerClass = drawing
    ? 'annot-layer draw'
    : tool === 'hand'
      ? 'annot-layer hand'
      : 'annot-layer selectable';

  const renderAnnot = (a: Annot, isDraft = false) => {
    const common = {
      key: a.id,
      opacity: a.opacity,
      className: `annot${tool === 'select' ? ' movable' : ''}`,
      style: { cursor: tool === 'select' ? 'move' : 'crosshair' } as const,
      onPointerDown: (e: ReactPointerEvent) => {
        if (tool === 'eraser') {
          e.stopPropagation();
          onDelete(a.id);
          return;
        }
        if (tool === 'select') startMove(e, a);
      },
      onDoubleClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        if (a.kind === 'text' || a.kind === 'note') {
          onSelect(a.id);
          onStartTextEdit(a.id);
        }
      },
    };

    if (a.kind === 'highlight') {
      return <rect {...common} x={a.x} y={a.y} width={a.w} height={a.h} fill={a.color} rx={1.5} />;
    }
    if (a.kind === 'redact') {
      return <rect {...common} x={a.x} y={a.y} width={a.w} height={a.h} fill="#000000" rx={0.5} />;
    }
    if (a.kind === 'rect') {
      return (
        <rect
          {...common}
          x={a.x}
          y={a.y}
          width={a.w}
          height={a.h}
          rx={2}
          fill={a.filled ? a.color : 'none'}
          stroke={a.color}
          strokeWidth={a.strokeWidth}
        />
      );
    }
    if (a.kind === 'ellipse') {
      return (
        <ellipse
          {...common}
          cx={a.x + a.w / 2}
          cy={a.y + a.h / 2}
          rx={Math.max(a.w / 2, 0.5)}
          ry={Math.max(a.h / 2, 0.5)}
          fill={a.filled ? a.color : 'none'}
          stroke={a.color}
          strokeWidth={a.strokeWidth}
        />
      );
    }
    if (a.kind === 'line' || a.kind === 'arrow') {
      const x1 = a.x1 ?? a.x;
      const y1 = a.y1 ?? a.y;
      const x2 = a.x2 ?? a.x;
      const y2 = a.y2 ?? a.y;
      return (
        <g {...common}>
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={a.color} strokeWidth={a.strokeWidth} strokeLinecap="round" />
          {a.kind === 'arrow' && <polygon points={arrowHead(a)} fill={a.color} />}
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="transparent"
            strokeWidth={Math.max(12, a.strokeWidth + 8)}
            strokeLinecap="round"
          />
        </g>
      );
    }
    if (a.kind === 'ink') {
      const pts = a.points ?? [];
      if (!pts.length) return null;
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
      return (
        <g {...common}>
          <path
            d={d}
            fill="none"
            stroke={a.color}
            strokeWidth={a.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={d}
            fill="none"
            stroke="transparent"
            strokeWidth={Math.max(12, a.strokeWidth + 10)}
            strokeLinecap="round"
          />
        </g>
      );
    }
    if (a.kind === 'image') {
      return (
        <g {...common}>
          <image
            href={a.imageData}
            x={a.x}
            y={a.y}
            width={a.w}
            height={a.h}
            preserveAspectRatio="none"
          />
          <rect x={a.x} y={a.y} width={a.w} height={a.h} fill="transparent" />
        </g>
      );
    }
    if (a.kind === 'text') {
      const font = cssFont(a.fontFamily, a.bold, a.italic);
      const lines = textLines(a);
      return (
        <g {...common}>
          <rect x={a.x} y={a.y} width={Math.max(a.w, 8)} height={Math.max(a.h, 8)} fill="transparent" />
          {lines.map((line, i) => (
            <text
              key={i}
              x={a.x + 1}
              y={a.y + a.fontSize * 0.96 + i * a.fontSize * 1.28}
              fontFamily={font}
              fontSize={a.fontSize}
              fontWeight={a.bold ? 700 : 400}
              fontStyle={a.italic ? 'italic' : 'normal'}
              fill={a.color}
              xmlSpace="preserve"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }
    if (a.kind === 'note') {
      const lines = textLines(a);
      return (
        <g {...common}>
          <rect
            x={a.x}
            y={a.y}
            width={a.w}
            height={a.h}
            fill="#fff7c2"
            stroke="#e0b400"
            strokeWidth={1}
            rx={2}
          />
          <path d={`M${a.x + a.w - 14} ${a.y} L${a.x + a.w} ${a.y + 14}`} stroke="#e0b400" strokeWidth={1} fill="#ffe97a" />
          {lines.slice(0, Math.max(1, Math.floor((a.h - 8) / (a.fontSize * 1.32)))).map((line, i) => (
            <text
              key={i}
              x={a.x + 5}
              y={a.y + 5 + a.fontSize + i * a.fontSize * 1.32}
              fontFamily="Helvetica, Arial, sans-serif"
              fontSize={a.fontSize}
              fill="#3b2f00"
              xmlSpace="preserve"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }
    return null;
  };

  const bounds = selected ? annotBounds(selected) : null;
  const hs = 7 / Math.max(scale, 0.2);
  // A page zoomed down to a phone's fit-width has no room for a legible caret
  // inside the mark-up box, and a control under 16px makes iOS zoom the whole
  // page on focus, so the editor becomes a fixed bottom sheet there.
  const narrow = typeof window !== 'undefined' && window.innerWidth < 600;
  // The editor is always readable; the stored point size is what gets exported.
  const editorFont = Math.max(16, editing ? editing.fontSize * scale : 16);

  return (
    <div
      ref={(el) => setPageEl(el)}
      className={`page-shell${current ? ' current' : ''}`}
      style={{ width, height }}
      data-page={pageIndex}
    >
      <canvas ref={canvasRef} className="page-canvas" style={{ width, height }} />
      {loading && visible && (
        <div className="page-loading">Rendering page {pageIndex + 1}…</div>
      )}
      {failed && <div className="page-loading">This page could not be rendered.</div>}

      <svg
        ref={svgRef}
        className={layerClass}
        viewBox={`0 0 ${pageSize.width} ${pageSize.height}`}
        preserveAspectRatio="none"
        onPointerDown={(e) => {
          if (e.target === svgRef.current) {
            if (tool === 'field' && fieldPlacement) {
              const p = localPoint(e);
              onPlaceField(pageIndex, p.x, p.y);
              return;
            }
            if (drawing) startDrawing(e);
            else if (tool === 'select' || tool === 'eraser') {
              onSelect(null);
              onStartTextEdit(null);
            }
          }
        }}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        {pageAnnotations.map((a) => (editingId === a.id ? <g key={a.id} opacity={0} /> : renderAnnot(a)))}
        {draft && renderAnnot(draft, true)}
        {bounds && !editing && (
          <g pointerEvents="none">
            <rect className="sel-box" x={bounds.x - 2} y={bounds.y - 2} width={bounds.w + 4} height={bounds.h + 4} />
            {isBoxKind(selected!.kind) &&
              [
                ['nw', bounds.x - 2, bounds.y - 2],
                ['ne', bounds.x + bounds.w + 2, bounds.y - 2],
                ['sw', bounds.x - 2, bounds.y + bounds.h + 2],
                ['se', bounds.x + bounds.w + 2, bounds.y + bounds.h + 2],
              ].map(([handle, hx, hy]) => (
                <rect
                  key={handle as string}
                  className="sel-handle"
                  x={(hx as number) - hs / 2}
                  y={(hy as number) - hs / 2}
                  width={hs}
                  height={hs}
                  style={{ cursor: handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                  pointerEvents="all"
                  onPointerDown={(e) => startResize(e, selected!, handle as string)}
                />
              ))}
          </g>
        )}
      </svg>

      {editing && (editing.kind === 'text' || editing.kind === 'note') && (
        <textarea
          ref={textareaRef}
          className={`text-edit${narrow ? ' sheet' : ''}`}
          style={{
            color: editing.color,
            fontFamily: cssFont(editing.fontFamily, editing.bold, editing.italic),
            ...(narrow
              ? {
                  left: 8,
                  right: 8,
                  bottom: 52,
                  background: editing.kind === 'note' ? '#fff7c2' : '#ffffff',
                  minHeight: 96,
                  maxHeight: '45vh',
                  fontSize: 16,
                  padding: 10,
                }
              : {
                  background: editing.kind === 'note' ? '#fff7c2' : 'rgba(255,255,255,0.97)',
                  left: `${(editing.x / pageSize.width) * 100}%`,
                  top: `${(editing.y / pageSize.height) * 100}%`,
                  width: `${(Math.max(editing.w, 40) / pageSize.width) * 100}%`,
                  minHeight: `${Math.max(editing.h * scale, editorFont * 1.5)}px`,
                  fontSize: `${editorFont}px`,
                  padding: editing.kind === 'note' ? `${Math.max(4 * scale, 3)}px` : `${Math.max(2 * scale, 2)}px`,
                }),
          }}
          value={editing.text ?? ''}
          placeholder={editing.kind === 'text' ? 'Type text…' : 'Write a note…'}
          onChange={(e) => onUpdate(editing.id, { text: e.target.value })}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={() => onStartTextEdit(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
            e.stopPropagation();
          }}
        />
      )}

      <div className="page-overlay">
        <div className="page-badge">{pageIndex + 1}</div>
      </div>
    </div>
  );
}
