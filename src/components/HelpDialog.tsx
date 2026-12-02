import { X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: [string, string][] = [
  ['Select tool', 'V'],
  ['Pan', 'H'],
  ['Text box', 'T'],
  ['Sticky note', 'N'],
  ['Highlight', 'M'],
  ['Freehand ink', 'D'],
  ['Rectangle / ellipse', 'R / O'],
  ['Line / arrow', 'L / A'],
  ['Redaction box', 'X'],
  ['Erase a mark-up', 'E'],
  ['Undo / redo', '⌘Z / ⇧⌘Z'],
  ['Save a copy', '⌘S'],
  ['Open a PDF', '⌘O'],
  ['Zoom in / out', '⌘+ / ⌘−'],
  ['Fit width', '⌘0'],
  ['Delete selected mark-up', 'Delete'],
];

const FEATURES: [string, string][] = [
  ['Mark up', 'Text, notes, highlights, ink, boxes, ellipses, lines, arrows, images, signatures.'],
  ['Organise', 'Reorder, rotate, duplicate, delete, insert, extract, merge and split pages.'],
  ['Forms', 'Fill AcroForm fields, or create new text, checkbox, dropdown and radio fields.'],
  ['Export', 'Page numbers, watermarks, metadata, flattened forms and true rasterised redaction.'],
  ['Convert', 'PDF ↔ Word, Excel and PowerPoint. Basic layout fidelity, entirely offline.'],
  ['Compress', 'Lossless re-packing or strong JPEG rasterisation with quality control.'],
  ['Secure', 'AES-256 password protection, permission controls and unlocking with a known password.'],
  ['Sign & share', 'Draw a signature, prepare a signing package, or share a protected copy with its fingerprint.'],
  ['AI summary', 'On-device extractive summary, or an optional request to your own AI provider.'],
];

export default function HelpDialog({ open, onClose }: Props) {
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide">
        <div className="dialog-head">
          <div>
            <div className="dialog-title">RudraPDF</div>
            <p className="dialog-desc">Free for everyone. No account, no subscription, no watermark.</p>
          </div>
          <button className="btn icon ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="dialog-body">
          <div className="form-grid-2">
            <div>
              <h4 className="panel-title" style={{ marginBottom: 8 }}>What is inside</h4>
              <div className="help-features">
                {FEATURES.map(([title, body]) => (
                  <div key={title} className="help-feature">
                    <b>{title}</b>
                    <span>{body}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h4 className="panel-title" style={{ marginBottom: 8 }}>Keyboard</h4>
              <table className="help-table">
                <tbody>
                  {SHORTCUTS.map(([label, keys]) => (
                    <tr key={label}>
                      <td>{label}</td>
                      <td>
                        <span className="kbd">{keys}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="callout">
            <span>
              <b>Local by design.</b> Files are read and written in this tab or app. The optional AI
              assistant sends extracted text to the provider you configure, and only when you press its
              button. Unlocking requires the document's real password; RudraPDF does not crack passwords.
            </span>
          </div>

          <div className="callout warn">
            <span>
              <b>Conversion fidelity.</b> Office conversions are built for content, not pixel-perfect
              layout: Word/PPT conversions keep text and slide structure, Excel keeps cell text, and
              PDF → Office preserves the words on the page rather than complex styling.
            </span>
          </div>
        </div>
        <div className="dialog-foot">
          <span className="panel-sub" style={{ marginRight: 'auto' }}>MIT licensed · no telemetry</span>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
