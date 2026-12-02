import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Eraser, PenLine, Trash2, X } from 'lucide-react';
import { deleteSignature, listSignatures, saveSignature, type SavedSignature } from '../lib/signatures';

interface Props {
  open: boolean;
  onClose: () => void;
  onInsert: (dataUrl: string, aspect: number) => void;
}

interface Crop {
  dataUrl: string;
  aspect: number;
}

/** Trim the transparent border off a drawn signature and return its PNG. */
function cropCanvas(canvas: HTMLCanvasElement): Crop | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data.data[(y * width + x) * 4 + 3];
      if (alpha > 8) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  if (minX >= maxX || minY >= maxY) return null;
  const pad = 10;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width, maxX + pad);
  maxY = Math.min(height, maxY + pad);
  const out = document.createElement('canvas');
  out.width = maxX - minX;
  out.height = maxY - minY;
  const octx = out.getContext('2d');
  if (!octx) return null;
  octx.drawImage(canvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return { dataUrl: out.toDataURL('image/png'), aspect: out.width / out.height };
}

export default function SignatureDialog({ open, onClose, onInsert }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);
  const [saved, setSaved] = useState<SavedSignature[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setHasInk(false);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor((rect.width || 560) * dpr));
    canvas.height = Math.max(1, Math.floor((rect.height || 180) * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = 2.6 * dpr;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0b1220';
    void listSignatures().then(setSaved);
  }, [open]);

  if (!open) return null;

  const point = (e: ReactPointerEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const clear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const insert = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const crop = cropCanvas(canvas);
    if (!crop) return;
    onInsert(crop.dataUrl, crop.aspect);
    onClose();
  };

  const saveCurrent = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const crop = cropCanvas(canvas);
    if (!crop) return;
    setSaving(true);
    try {
      const record = await saveSignature(crop.dataUrl, crop.aspect);
      setSaved((previous) => [record, ...previous]);
    } finally {
      setSaving(false);
    }
  };

  const reuse = (signature: SavedSignature) => {
    onInsert(signature.dataUrl, signature.aspect);
    onClose();
  };

  const remove = async (id: string) => {
    await deleteSignature(id);
    setSaved((previous) => previous.filter((signature) => signature.id !== id));
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog">
        <div className="dialog-head">
          <div>
            <div className="dialog-title">
              <PenLine size={17} /> Draw your signature
            </div>
            <p className="dialog-desc">
              It is inserted as a transparent image mark-up, so you can move, resize or remove it later.
              Saved signatures stay on this device.
            </p>
          </div>
          <button className="btn icon ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="dialog-body">
          {saved.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div className="field-label" style={{ marginBottom: 6 }}>Saved signatures</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {saved.map((signature) => (
                  <div
                    key={signature.id}
                    style={{
                      position: 'relative',
                      border: '1px solid var(--border, #e2e8f0)',
                      borderRadius: 6,
                      padding: 4,
                      background: '#fff',
                    }}
                  >
                    <img
                      src={signature.dataUrl}
                      alt="Saved signature"
                      onClick={() => reuse(signature)}
                      style={{ height: 48, width: 'auto', cursor: 'pointer', display: 'block' }}
                    />
                    <button
                      className="btn icon ghost"
                      onClick={() => void remove(signature.id)}
                      title="Delete saved signature"
                      aria-label="Delete saved signature"
                      style={{ position: 'absolute', top: 2, right: 2, padding: 2 }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <canvas
            ref={canvasRef}
            className="signature-pad"
            onPointerDown={(e) => {
              e.preventDefault();
              drawing.current = true;
              last.current = point(e);
              (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!drawing.current) return;
              const canvas = canvasRef.current;
              const ctx = canvas?.getContext('2d');
              const p = point(e);
              if (!ctx || !last.current) return;
              ctx.beginPath();
              ctx.moveTo(last.current.x, last.current.y);
              ctx.lineTo(p.x, p.y);
              ctx.stroke();
              last.current = p;
              setHasInk(true);
            }}
            onPointerUp={() => {
              drawing.current = false;
              last.current = null;
            }}
            onPointerCancel={() => {
              drawing.current = false;
              last.current = null;
            }}
          />
          <p className="hint">Sign with a mouse, finger or stylus. The white background is removed automatically.</p>
        </div>
        <div className="dialog-foot">
          <button className="btn ghost" onClick={clear} disabled={!hasInk}>
            <Eraser size={14} /> Clear
          </button>
          <button className="btn ghost" onClick={() => void saveCurrent()} disabled={!hasInk || saving}>
            <PenLine size={14} /> {saving ? 'Saving…' : 'Save'}
          </button>
          <span style={{ flex: 1 }} />
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={insert} disabled={!hasInk}>
            Insert signature
          </button>
        </div>
      </div>
    </div>
  );
}
