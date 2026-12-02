import { useEffect, useState } from 'react';
import { Download, Loader2, ShieldAlert, X } from 'lucide-react';
import type { ExportSettings } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  defaultName: string;
  pageCount: number;
  redactionCount: number;
  unsupportedText: boolean;
  working: boolean;
  onExport: (settings: ExportSettings) => void;
}

export default function ExportDialog({
  open,
  onClose,
  defaultName,
  pageCount,
  redactionCount,
  unsupportedText,
  working,
  onExport,
}: Props) {
  const [settings, setSettings] = useState<ExportSettings>({
    fileName: defaultName,
    applyRedactions: true,
    pageNumbers: false,
    flattenForms: false,
    watermarkEnabled: false,
    watermarkText: 'CONFIDENTIAL',
    watermarkOpacity: 0.14,
  });

  useEffect(() => {
    if (!open) return;
    setSettings((s) => ({
      ...s,
      fileName: defaultName.replace(/\.pdf$/i, '') + '-edited.pdf',
    }));
  }, [open, defaultName]);

  if (!open) return null;

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog">
        <div className="dialog-head">
          <div>
            <div className="dialog-title">
              <Download size={17} /> Export PDF
            </div>
            <p className="dialog-desc">
              Mark-ups are flattened into the document. No watermark, badge or branding is added.
            </p>
          </div>
          <button className="btn icon ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="dialog-body">
          <div className="form-row">
            <label>File name</label>
            <input
              className="text-input"
              value={settings.fileName}
              onChange={(e) => setSettings({ ...settings, fileName: e.target.value })}
            />
          </div>

          <div className="callout good">
            <ShieldAlert size={15} style={{ flex: '0 0 auto', marginTop: 1 }} />
            <span>{pageCount} pages · everything is processed locally · free forever</span>
          </div>

          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.pageNumbers}
              onChange={(e) => setSettings({ ...settings, pageNumbers: e.target.checked })}
            />
            <span>
              Add page numbers
              <span className="check-desc">Small centred numbers at the bottom of each page.</span>
            </span>
          </label>

          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.flattenForms}
              onChange={(e) => setSettings({ ...settings, flattenForms: e.target.checked })}
            />
            <span>
              Flatten form fields
              <span className="check-desc">Locks filled values into the page. The result is no longer fillable.</span>
            </span>
          </label>

          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.watermarkEnabled}
              onChange={(e) => setSettings({ ...settings, watermarkEnabled: e.target.checked })}
            />
            <span>
              Add a watermark
              <span className="check-desc">Optional diagonal text, drawn on every page.</span>
            </span>
          </label>
          {settings.watermarkEnabled && (
            <div className="btn-row">
              <input
                className="text-input"
                value={settings.watermarkText}
                placeholder="Watermark text"
                onChange={(e) => setSettings({ ...settings, watermarkText: e.target.value })}
              />
              <input
                type="range"
                min={0.04}
                max={0.5}
                step={0.02}
                value={settings.watermarkOpacity}
                onChange={(e) => setSettings({ ...settings, watermarkOpacity: Number(e.target.value) })}
              />
            </div>
          )}

          {redactionCount > 0 && (
            <div className="callout warn">
              <ShieldAlert size={15} style={{ flex: '0 0 auto', marginTop: 1 }} />
              <div>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={settings.applyRedactions}
                    onChange={(e) => setSettings({ ...settings, applyRedactions: e.target.checked })}
                  />
                  <span>
                    Permanently apply {redactionCount} redaction{redactionCount === 1 ? '' : 's'}
                    <span className="check-desc">
                      Pages with redactions are rasterised so the covered content is removed from the file,
                      not merely hidden. Text on those pages becomes an image, and metadata, bookmarks,
                      attachments, hidden layers and annotations are dropped too.
                    </span>
                  </span>
                </label>
              </div>
            </div>
          )}

          {unsupportedText && (
            <div className="callout warn">
              Some text uses characters outside the standard PDF font set. Those lines are drawn as a
              high-resolution image so they appear exactly as typed, but that text cannot be selected
              or searched in the exported file.
            </div>
          )}
        </div>

        <div className="dialog-foot">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={() => onExport({ ...settings, fileName: settings.fileName.trim() || 'document.pdf' })}
            disabled={working}
          >
            {working ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Export PDF
          </button>
        </div>
      </div>
    </div>
  );
}
