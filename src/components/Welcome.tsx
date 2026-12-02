import {
  FileText,
  FolderOpen,
  Highlighter,
  Layers,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  WifiOff,
  Image as ImageIcon,
  PenLine,
} from 'lucide-react';
import { useRef, useState } from 'react';

interface Props {
  onOpen: () => void;
  onSample: () => void;
  onFile: (file: File) => void;
  busy: boolean;
}

export default function Welcome({ onOpen, onSample, onFile, busy }: Props) {
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="empty">
      <div className="welcome">
        <div className="welcome-logo">R</div>
        <div
          className={`dropzone${over ? ' over' : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) onFile(file);
          }}
        >
          <UploadCloud size={26} style={{ color: '#9db1ff', marginBottom: 6 }} />
          <h3>Drop a PDF here, or click to browse</h3>
          <p>Everything is processed locally. Nothing is uploaded.</p>
          <div className="btn-row" style={{ justifyContent: 'center' }}>
            <button className="btn primary" disabled={busy} onClick={(e) => { e.stopPropagation(); onOpen(); }}>
              <FolderOpen size={15} /> Open PDF
            </button>
            <button
              className="btn"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                onSample();
              }}
            >
              <FileText size={15} /> Open sample document
            </button>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="visually-hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onFile(file);
              e.target.value = '';
            }}
          />
        </div>

        <div className="feature-grid">
          <div className="feature">
            <Highlighter size={16} />
            <h5>Mark up anything</h5>
            <p>Text, notes, highlights, ink, shapes, arrows, images and signatures.</p>
          </div>
          <div className="feature">
            <Layers size={16} />
            <h5>Rebuild the document</h5>
            <p>Reorder, rotate, delete, duplicate, extract, merge and insert pages.</p>
          </div>
          <div className="feature">
            <Sparkles size={16} />
            <h5>Pro export controls</h5>
            <p>Page numbers, watermarks, metadata and flattened form fields.</p>
          </div>
          <div className="feature">
            <ShieldCheck size={16} />
            <h5>Would-be redaction</h5>
            <p>Rasterise redacted pages on export so covered text is really gone.</p>
          </div>
        </div>

        <div className="free-row">
          <span><ShieldCheck size={13} /> No watermark</span>
          <span><WifiOff size={13} /> Works offline</span>
          <span><PenLine size={13} /> Unlimited edits</span>
          <span><ImageIcon size={13} /> No file size tricks</span>
          <span><FolderOpen size={13} /> MIT licensed</span>
        </div>
      </div>
    </div>
  );
}
