import { useEffect, useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  Combine,
  Download,
  FileDown,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FileUp,
  Loader2,
  Lock,
  Mail,
  PenLine,
  Plus,
  Presentation,
  Scissors,
  Share2,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import type { PDFDocumentProxy } from '../lib/pdf';
import { extractPdfPages } from '../lib/pdf';
import { compressPdf } from '../lib/compress';
import { convertOfficeToPdf, convertPdfToOffice } from '../lib/convert';
import { decryptPdf, isEncrypted, passwordStrength, protectPdf } from '../lib/security';
import { downloadBlob, savePdfBytes } from '../lib/files';
import { formatBytes } from '../lib/geometry';
import type { NewFieldSpec, NewFieldType } from '../lib/formBuilder';
import type { SignRequest } from '../lib/sign';
import { buildSigningPackage, mailtoForRequest } from '../lib/sign';
import { ocrTextByPage, type OcrResult } from '../lib/ocr';

export type ToolkitTab = 'organise' | 'convert' | 'compress' | 'security' | 'form' | 'sign';

interface Props {
  open: boolean;
  initialTab: ToolkitTab;
  onClose: () => void;
  pdf: PDFDocumentProxy | null;
  ocr: OcrResult | null;
  pageCount: number;
  currentPage: number;
  fileName: string;
  bytesSize: number;
  getPdfBytes: () => Promise<Uint8Array>;
  onOpenBytes: (name: string, bytes: Uint8Array) => Promise<void>;
  onMergeFiles: (files: File[]) => Promise<void>;
  onStartField: (spec: NewFieldSpec) => void;
  onSign: () => void;
  toast: (text: string, kind?: 'info' | 'success' | 'error') => void;
}

const TABS: { id: ToolkitTab; label: string; icon: typeof Combine; blurb: string }[] = [
  { id: 'organise', label: 'Merge & split', icon: Combine, blurb: 'Combine files or pull pages apart.' },
  { id: 'convert', label: 'Convert', icon: ArrowRightLeft, blurb: 'PDF ↔ Word, Excel and PowerPoint.' },
  { id: 'compress', label: 'Compress', icon: Archive, blurb: 'Shrink a copy without losing control.' },
  { id: 'security', label: 'Password', icon: Lock, blurb: 'Protect or unlock a document.' },
  { id: 'form', label: 'Form builder', icon: Plus, blurb: 'Create fillable fields in the PDF.' },
  { id: 'sign', label: 'Sign & share', icon: PenLine, blurb: 'Sign, request signatures or share securely.' },
];

const baseName = (name: string) => name.replace(/\.pdf$/i, '') || 'document';
const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

function parseRange(input: string, pageCount: number): number[][] {
  return input
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        const a = Math.max(1, Math.min(pageCount, Number(range[1])));
        const b = Math.max(1, Math.min(pageCount, Number(range[2])));
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        return Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i);
      }
      const single = Number(part);
      if (!Number.isFinite(single)) return [];
      return [Math.max(1, Math.min(pageCount, single)) - 1];
    })
    .filter((group) => group.length > 0);
}

export default function ToolkitDialog(props: Props) {
  const { open, initialTab, onClose, pageCount, currentPage, fileName, bytesSize } = props;
  const [tab, setTab] = useState<ToolkitTab>(initialTab);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  const common = {
    pageCount,
    currentPage,
    fileName,
    getPdfBytes: props.getPdfBytes,
    onMergeFiles: props.onMergeFiles,
    onOpenBytes: props.onOpenBytes,
    toast: props.toast,
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide toolkit">
        <div className="dialog-head">
          <div>
            <div className="dialog-title">
              <ShieldCheck size={17} /> Toolkit
            </div>
            <p className="dialog-desc">
              {baseName(fileName)} · {formatBytes(bytesSize)} · {pageCount} pages · all processing stays on
              this device.
            </p>
          </div>
          <button className="btn icon ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="tk-body">
          <nav className="tk-tabs">
            {TABS.map(({ id, label, icon: Icon, blurb }) => (
              <button
                key={id}
                className={`tk-tab${tab === id ? ' active' : ''}`}
                onClick={() => setTab(id)}
                title={blurb}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="tk-pane">
            {tab === 'organise' && <OrganiseSection {...common} />}
            {tab === 'convert' && <ConvertSection {...common} ocr={props.ocr} />}
            {tab === 'compress' && <CompressSection {...common} />}
            {tab === 'security' && <SecuritySection {...common} toast={props.toast} />}
            {tab === 'form' && (
              <FormSection
                onStartField={(spec) => {
                  props.onStartField(spec);
                }}
              />
            )}
            {tab === 'sign' && (
              <SignSection
                fileName={fileName}
                getPdfBytes={props.getPdfBytes}
                onSign={props.onSign}
                toast={props.toast}
              />
            )}
          </div>
        </div>

        <div className="dialog-foot">
          <span className="panel-sub" style={{ marginRight: 'auto' }}>
            No uploads · no account · no watermark
          </span>
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- organise ------------------------------- */

function OrganiseSection({
  pageCount,
  currentPage,
  fileName,
  getPdfBytes,
  onMergeFiles,
  onOpenBytes,
  toast,
}: {
  pageCount: number;
  currentPage: number;
  fileName: string;
  getPdfBytes: () => Promise<Uint8Array>;
  onMergeFiles: (files: File[]) => Promise<void>;
  onOpenBytes: (name: string, bytes: Uint8Array) => Promise<void>;
  toast: (text: string, kind?: 'info' | 'success' | 'error') => void;
}) {
  const [range, setRange] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const exportRange = async () => {
    const groups = parseRange(range, pageCount);
    if (!groups.length) {
      toast('Enter pages such as 1-3,5.', 'error');
      return;
    }
    setBusy('Extracting pages…');
    try {
      const bytes = await getPdfBytes();
      const indices = groups.flat();
      const out = await extractPdfPages(bytes, indices);
      await savePdfBytes(out, `${baseName(fileName)}-pages-${indices.length}.pdf`);
      toast(`${indices.length} page(s) extracted.`, 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const splitSeparate = async () => {
    const groups = parseRange(range, pageCount);
    if (!groups.length) {
      toast('Enter pages such as 1-3,5.', 'error');
      return;
    }
    setBusy('Splitting document…');
    try {
      const bytes = await getPdfBytes();
      for (let i = 0; i < groups.length; i++) {
        const out = await extractPdfPages(bytes, groups[i]);
        await savePdfBytes(out, `${baseName(fileName)}-part-${i + 1}.pdf`);
      }
      toast(`Split into ${groups.length} file(s).`, 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const splitAtCurrent = async () => {
    if (currentPage < 1 || currentPage >= pageCount) {
      toast('Move to a page that has content on both sides to split.', 'error');
      return;
    }
    setBusy('Splitting document…');
    try {
      const bytes = await getPdfBytes();
      const first = Array.from({ length: currentPage }, (_, i) => i);
      const second = Array.from({ length: pageCount - currentPage }, (_, i) => currentPage + i);
      await savePdfBytes(await extractPdfPages(bytes, first), `${baseName(fileName)}-part-1.pdf`);
      await savePdfBytes(await extractPdfPages(bytes, second), `${baseName(fileName)}-part-2.pdf`);
      toast('Split into two files at the current page.', 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="tk-content">
      <div className="tk-card">
        <h4><Combine size={15} /> Merge PDFs</h4>
        <p>Append other PDF files to this document. Page order follows the order you pick.</p>
        <label className="btn">
          <FileUp size={14} /> Choose PDFs to merge
          <input
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="visually-hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length) void onMergeFiles(files);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      <div className="tk-card">
        <h4><Scissors size={15} /> Split or extract</h4>
        <p>Use page numbers or ranges, separated by commas — for example <code>1-3, 5, 8-10</code>.</p>
        <div className="btn-row">
          <input
            className="text-input"
            placeholder="1-3,5"
            value={range}
            onChange={(e) => setRange(e.target.value)}
          />
          <button className="btn primary" onClick={() => void exportRange()} disabled={!!busy}>
            {busy ? <Loader2 size={14} className="spin" /> : <FileOutput size={14} />} Extract
          </button>
        </div>
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button className="btn sm" onClick={() => void splitSeparate()} disabled={!!busy}>
            Download each range separately
          </button>
          <button className="btn sm" onClick={() => void splitAtCurrent()} disabled={!!busy}>
            Split at current page
          </button>
        </div>
        <button
          className="btn sm ghost"
          style={{ marginTop: 8 }}
          disabled={!!busy}
          onClick={async () => {
            setBusy('Extracting current page…');
            try {
              const bytes = await getPdfBytes();
              const out = await extractPdfPages(bytes, [currentPage]);
              await savePdfBytes(out, `${baseName(fileName)}-page-${currentPage + 1}.pdf`);
              toast('Current page extracted.', 'success');
            } catch (e) {
              toast(messageOf(e), 'error');
            } finally {
              setBusy(null);
            }
          }}
        >
          <Download size={13} /> Extract current page ({currentPage + 1})
        </button>
        <button
          className="btn sm ghost"
          style={{ marginTop: 4 }}
          disabled={!!busy}
          onClick={async () => {
            setBusy('Opening split…');
            try {
              const bytes = await getPdfPagesRangeForOpen(getPdfBytes, currentPage, pageCount);
              await onOpenBytes(`${baseName(fileName)}-split.pdf`, bytes);
            } catch (e) {
              toast(messageOf(e), 'error');
            } finally {
              setBusy(null);
            }
          }}
        >
          Open pages after the current page
        </button>
      </div>
      <p className="hint">
        Tips: merge also accepts several files at once; split downloads are separate PDFs, never links to a
        server.
      </p>
    </div>
  );
}

async function getPdfPagesRangeForOpen(
  getPdfBytes: () => Promise<Uint8Array>,
  currentPage: number,
  pageCount: number,
): Promise<Uint8Array> {
  const bytes = await getPdfBytes();
  const indices = Array.from({ length: Math.max(0, pageCount - currentPage - 1) }, (_, i) => currentPage + 1 + i);
  if (!indices.length) throw new Error('There are no pages after the current one.');
  return extractPdfPages(bytes, indices);
}

/* -------------------------------- convert -------------------------------- */

function ConvertSection({
  fileName,
  getPdfBytes,
  onOpenBytes,
  ocr,
  toast,
}: {
  fileName: string;
  getPdfBytes: () => Promise<Uint8Array>;
  onOpenBytes: (name: string, bytes: Uint8Array) => Promise<void>;
  ocr: OcrResult | null;
  toast: (text: string, kind?: 'info' | 'success' | 'error') => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const toOffice = async (kind: 'docx' | 'xlsx' | 'pptx') => {
    setBusy(`Building .${kind}…`);
    try {
      const pdfBytes = await getPdfBytes();
      const out = await convertPdfToOffice(
        kind,
        pdfBytes,
        ocrTextByPage(ocr),
      );
      await savePdfBytes(out, `${baseName(fileName)}.${kind}`);
      toast(`Exported ${kind.toUpperCase()} file.`, 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const fromOffice = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    setBusy(`Converting ${file.name}…`);
    try {
      const out = await convertOfficeToPdf(ext, new Uint8Array(await file.arrayBuffer()));
      await onOpenBytes(`${file.name.replace(/\.[^.]+$/, '')}.pdf`, out);
      toast('Converted to PDF and opened in the editor.', 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="tk-content">
      <div className="tk-card">
        <h4><FileText size={15} /> PDF → Word, Excel, PowerPoint</h4>
        <p>Text-based output. Complex layouts are simplified to editable content.</p>
        {ocr ? (
          <p className="hint">OCR text is ready and will be used for scanned pages.</p>
        ) : (
          <p className="hint">Scanned PDF? Run OCR from the Search panel before converting for text output.</p>
        )}
        <div className="convert-grid">
          <button className="convert-tile" disabled={!!busy} onClick={() => void toOffice('docx')}>
            <FileText size={18} />
            <b>Word</b>
            <span>.docx</span>
          </button>
          <button className="convert-tile" disabled={!!busy} onClick={() => void toOffice('xlsx')}>
            <FileSpreadsheet size={18} />
            <b>Excel</b>
            <span>.xlsx</span>
          </button>
          <button className="convert-tile" disabled={!!busy} onClick={() => void toOffice('pptx')}>
            <Presentation size={18} />
            <b>PowerPoint</b>
            <span>.pptx</span>
          </button>
        </div>
      </div>

      <div className="tk-card">
        <h4><FileUp size={15} /> Word, Excel, PowerPoint → PDF</h4>
        <p>Supported: .docx, .xlsx, .csv and .pptx. Latin text and table content is preserved; unsupported scripts are replaced.</p>
        <label className="btn primary">
          <FileUp size={14} /> Choose an Office file
          <input
            type="file"
            accept=".docx,.xlsx,.csv,.pptx"
            className="visually-hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void fromOffice(file);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {busy && <p className="hint"><Loader2 size={13} className="spin" /> {busy}</p>}
      <p className="hint">
        Conversion happens fully offline. Scanned PDFs contain images, not text, so their Word/Excel output
        will be nearly empty — run OCR upstream first.
      </p>
    </div>
  );
}

/* -------------------------------- compress -------------------------------- */

function CompressSection({
  fileName,
  getPdfBytes,
  toast,
}: {
  fileName: string;
  getPdfBytes: () => Promise<Uint8Array>;
  toast: (text: string, kind?: 'info' | 'success' | 'error') => void;
}) {
  const [mode, setMode] = useState<'lossless' | 'strong'>('strong');
  const [quality, setQuality] = useState(0.7);
  const [dpi, setDpi] = useState(140);
  const [grayscale, setGrayscale] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState<string>('');

  const run = async () => {
    setBusy('Compressing…');
    setProgress('');
    setResult('');
    try {
      const input = await getPdfBytes();
      const res = await compressPdf(input, { mode, quality, dpi, grayscale }, (done, total) => {
        setProgress(`${done} / ${total} pages`);
      });
      await savePdfBytes(res.bytes, `${baseName(fileName)}-compressed.pdf`);
      const saved = input.length - res.bytes.length;
      const pct = input.length ? (saved / input.length) * 100 : 0;
      setResult(
        `${formatBytes(input.length)} → ${formatBytes(res.bytes.length)}${
          saved > 0 ? ` (${pct.toFixed(0)}% smaller)` : ' (already compact)'
        }`,
      );
      toast('Compressed copy downloaded.', 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
      setProgress('');
    }
  };

  return (
    <div className="tk-content">
      <div className="tk-card">
        <h4><Archive size={15} /> Compress a copy</h4>
        <p>The open document is never changed. You get a new file to download.</p>
        <div className="seg">
          <button className={mode === 'lossless' ? 'active' : ''} onClick={() => setMode('lossless')}>
            Lossless
            <span>Keeps text and links. Modest savings.</span>
          </button>
          <button className={mode === 'strong' ? 'active' : ''} onClick={() => setMode('strong')}>
            Strong
            <span>Rasterises when it saves space; keeps a lossless copy otherwise.</span>
          </button>
        </div>

        {mode === 'strong' && (
          <>
            <div className="prop-row" style={{ marginTop: 12 }}>
              <span>Quality</span>
              <div className="row-ctl">
                <input type="range" min={0.3} max={0.95} step={0.05} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
                <span className="panel-sub">{Math.round(quality * 100)}</span>
              </div>
            </div>
            <div className="prop-row">
              <span>Resolution</span>
              <div className="row-ctl">
                <input type="range" min={96} max={200} step={4} value={dpi} onChange={(e) => setDpi(Number(e.target.value))} />
                <span className="panel-sub">{dpi} dpi</span>
              </div>
            </div>
            <label className="check-row" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={grayscale} onChange={(e) => setGrayscale(e.target.checked)} />
              Convert to grayscale (smaller still)
            </label>
          </>
        )}

        <button className="btn primary" style={{ marginTop: 12 }} onClick={() => void run()} disabled={!!busy}>
          {busy ? <Loader2 size={14} className="spin" /> : <Archive size={14} />} Compress & download
        </button>
        {progress && <span className="panel-sub" style={{ marginLeft: 8 }}>{progress}</span>}
        {result && <p className="hint" style={{ marginTop: 8 }}>{result}</p>}
      </div>
    </div>
  );
}

/* -------------------------------- security -------------------------------- */

function SecuritySection({
  fileName,
  getPdfBytes,
  onOpenBytes,
  toast,
}: {
  fileName: string;
  getPdfBytes: () => Promise<Uint8Array>;
  onOpenBytes: (name: string, bytes: Uint8Array) => Promise<void>;
  toast: (text: string, kind?: 'info' | 'success' | 'error') => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [allowPrinting, setAllowPrinting] = useState(true);
  const [allowCopying, setAllowCopying] = useState(false);
  const [allowModifying, setAllowModifying] = useState(false);
  const [allowAnnotating, setAllowAnnotating] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [unlockFile, setUnlockFile] = useState<File | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');
  const strength = passwordStrength(password);
  const match = password.length > 0 && password === confirm;

  const protect = async () => {
    if (!match) {
      toast('The passwords do not match.', 'error');
      return;
    }
    if (password.length < 4) {
      toast('Use at least 4 characters.', 'error');
      return;
    }
    setBusy('Encrypting with AES-256…');
    try {
      const bytes = await getPdfBytes();
      const out = await protectPdf(bytes, {
        userPassword: password,
        allowPrinting,
        allowCopying,
        allowModifying,
        allowAnnotating,
      });
      await savePdfBytes(out, `${baseName(fileName)}-protected.pdf`);
      toast('Password-protected copy downloaded.', 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const unlock = async () => {
    if (!unlockFile) {
      toast('Choose the PDF you want to unlock.', 'error');
      return;
    }
    setBusy('Checking the document…');
    try {
      const raw = new Uint8Array(await unlockFile.arrayBuffer());
      if (!(await isEncrypted(raw))) {
        toast('This PDF is not encrypted, so there is no password to remove.', 'info');
        return;
      }
      const out = await decryptPdf(raw, unlockPassword);
      await savePdfBytes(out, `${baseName(unlockFile.name)}-unlocked.pdf`);
      toast('Unlocked copy downloaded.', 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="tk-content">
      <div className="tk-card">
        <h4><Lock size={15} /> Protect with a password</h4>
        <p>AES-256 encryption with separate owner permissions. Applied to a new copy.</p>
        <div className="form-row">
          <label>Password</label>
          <input type="password" className="text-input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </div>
        <div className="form-row">
          <label>Confirm password</label>
          <input type="password" className="text-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </div>
        <div className="pw-meter">
          <span style={{ width: `${(strength.score / 5) * 100}%` }} />
        </div>
        <span className="panel-sub">{strength.label}{password && !match ? ' · passwords differ' : ''}</span>
        <div className="perm-grid">
          <label className="check-row"><input type="checkbox" checked={allowPrinting} onChange={(e) => setAllowPrinting(e.target.checked)} /> Allow printing</label>
          <label className="check-row"><input type="checkbox" checked={allowCopying} onChange={(e) => setAllowCopying(e.target.checked)} /> Allow copying text</label>
          <label className="check-row"><input type="checkbox" checked={allowModifying} onChange={(e) => setAllowModifying(e.target.checked)} /> Allow editing</label>
          <label className="check-row"><input type="checkbox" checked={allowAnnotating} onChange={(e) => setAllowAnnotating(e.target.checked)} /> Allow comments</label>
        </div>
        <button className="btn primary" style={{ marginTop: 10 }} onClick={() => void protect()} disabled={!match || !!busy}>
          {busy ? <Loader2 size={14} className="spin" /> : <Lock size={14} />} Download protected copy
        </button>
      </div>

      <div className="tk-card">
        <h4><Unlock size={15} /> Unlock a document</h4>
        <p>
          Removes encryption and permission restrictions when you know the password. No password cracking is
          included, and exports never add a "protected" banner.
        </p>
        <div className="form-row">
          <label>Encrypted PDF</label>
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="text-input"
            onChange={(e) => setUnlockFile(e.target.files?.[0] ?? null)}
          />
        </div>
        <div className="form-row">
          <label>Open password</label>
          <input type="password" className="text-input" value={unlockPassword} onChange={(e) => setUnlockPassword(e.target.value)} placeholder="Leave empty if there is no open password" />
        </div>
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button className="btn primary" onClick={() => void unlock()} disabled={!!busy || !unlockFile}>
            {busy ? <Loader2 size={14} className="spin" /> : <Unlock size={14} />} Download unlocked copy
          </button>
          <button
            className="btn"
            disabled={!!busy || !unlockFile}
            onClick={async () => {
              if (!unlockFile) return;
              setBusy('Opening unlocked copy…');
              try {
                const raw = new Uint8Array(await unlockFile.arrayBuffer());
                const out = (await isEncrypted(raw)) ? await decryptPdf(raw, unlockPassword) : raw;
                await onOpenBytes(`${baseName(unlockFile.name)}-unlocked.pdf`, out);
              } catch (e) {
                toast(messageOf(e), 'error');
              } finally {
                setBusy(null);
              }
            }}
          >
            Open in editor
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- form ---------------------------------- */

function FormSection({ onStartField }: { onStartField: (spec: NewFieldSpec) => void }) {
  const [type, setType] = useState<NewFieldType>('text');
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const [options, setOptions] = useState('Option 1, Option 2');

  const place = () => {
    if (!name.trim()) {
      onStartField({ type, name: '', label, options: [] });
      return;
    }
    onStartField({
      type,
      name: name.trim(),
      label: label.trim(),
      options: options.split(',').map((o) => o.trim()).filter(Boolean),
    });
  };

  return (
    <div className="tk-content">
      <div className="tk-card">
        <h4><Plus size={15} /> Add a fillable field</h4>
        <p>
          The field is written into the PDF as a real AcroForm widget. After choosing its settings, click on
          the page where it should live.
        </p>
        <div className="form-grid-2">
          <div className="form-row">
            <label>Field type</label>
            <select className="select-input" value={type} onChange={(e) => setType(e.target.value as NewFieldType)}>
              <option value="text">Text field</option>
              <option value="checkbox">Checkbox</option>
              <option value="dropdown">Dropdown</option>
              <option value="radio">Radio buttons</option>
            </select>
          </div>
          <div className="form-row">
            <label>Unique field name</label>
            <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. applicant_name" />
          </div>
        </div>
        <div className="form-row">
          <label>Label shown above the field (optional)</label>
          <input className="text-input" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        {(type === 'dropdown' || type === 'radio') && (
          <div className="form-row">
            <label>Options, comma separated</label>
            <input className="text-input" value={options} onChange={(e) => setOptions(e.target.value)} />
          </div>
        )}
        <button className="btn primary" style={{ marginTop: 10 }} onClick={place} disabled={!name.trim()}>
          <Plus size={14} /> Place field on the page
        </button>
        <p className="hint" style={{ marginTop: 8 }}>
          Field names must be unique. Text fields are 220 pt wide, checkboxes 14 pt square. You can add as
          many fields as you like, then fill them in the Forms panel.
        </p>
      </div>
      <div className="tk-card">
        <h4><FileText size={15} /> Fill later, anywhere</h4>
        <p>
          Because these are standard AcroForm fields, they also work in Adobe Acrobat, Preview, Chrome and
          most other PDF readers.
        </p>
      </div>
    </div>
  );
}

/* ---------------------------------- sign ---------------------------------- */

function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const values = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(values, (v) => alphabet[v % alphabet.length]).join('');
}

function SignSection({
  fileName,
  getPdfBytes,
  onSign,
  toast,
}: {
  fileName: string;
  getPdfBytes: () => Promise<Uint8Array>;
  onSign: () => void;
  toast: (text: string, kind?: 'info' | 'success' | 'error') => void;
}) {
  const [signerName, setSignerName] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [packageReady, setPackageReady] = useState(false);
  const [sharePassword, setSharePassword] = useState(generatePassword);
  const [secured, setSecured] = useState<{ bytes: Uint8Array; name: string; password: string; hash: string } | null>(null);

  const makePackage = async () => {
    setBusy('Preparing the signing package…');
    setPackageReady(false);
    try {
      const bytes = await getPdfBytes();
      const request: SignRequest = {
        fileName,
        signerName: signerName.trim(),
        signerEmail: signerEmail.trim(),
        message: message.trim(),
        fields: { name: true, date: true, initials: true },
      };
      const blob = await buildSigningPackage(bytes, request);
      downloadBlob(blob, `${baseName(fileName)}-signing-package.zip`);
      setPackageReady(true);
      toast('Signing package downloaded. Email it to your signer.', 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const secureShare = async () => {
    if (sharePassword.length < 6) {
      toast('Choose a share password with at least 6 characters.', 'error');
      return;
    }
    setBusy('Encrypting for sharing…');
    try {
      const bytes = await getPdfBytes();
      const out = await protectPdf(bytes, {
        userPassword: sharePassword,
        allowPrinting: true,
        allowCopying: false,
        allowModifying: false,
        allowAnnotating: false,
      });
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', out.slice().buffer)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const name = `${baseName(fileName)}-secured.pdf`;
      setSecured({ bytes: out, name, password: sharePassword, hash });
      await savePdfBytes(out, name);
      toast('Protected copy downloaded. Share the password separately.', 'success');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const shareMessage = secured
    ? `Protected PDF: ${secured.name}\nPassword: ${secured.password}\nSHA-256: ${secured.hash}\n\nCreated with RudraPDF. No cloud upload — send the file and password separately.`
    : '';

  return (
    <div className="tk-content">
      <div className="tk-card">
        <h4><PenLine size={15} /> Sign now</h4>
        <p>Draw a signature and place it as a mark-up. You can move or resize it afterwards.</p>
        <button className="btn primary" onClick={onSign}>
          <PenLine size={14} /> Draw signature
        </button>
      </div>

      <div className="tk-card">
        <h4><Mail size={15} /> Request an e-signature</h4>
        <p>
          Adds signature, date and initials fields, then downloads a .zip with the prepared PDF and
          instructions. Nothing is uploaded; send the package yourself.
        </p>
        <div className="form-grid-2">
          <div className="form-row">
            <label>Signer name</label>
            <input className="text-input" value={signerName} onChange={(e) => setSignerName(e.target.value)} />
          </div>
          <div className="form-row">
            <label>Signer email</label>
            <input className="text-input" type="email" value={signerEmail} onChange={(e) => setSignerEmail(e.target.value)} />
          </div>
        </div>
        <div className="form-row">
          <label>Message (optional)</label>
          <textarea className="textarea-input" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Please sign by Friday." />
        </div>
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button className="btn primary" onClick={() => void makePackage()} disabled={!!busy}>
            {busy ? <Loader2 size={14} className="spin" /> : <FileDown size={14} />} Build signing package
          </button>
          {packageReady && (
            <a className="btn" href={mailtoForRequest({ fileName, signerName, signerEmail, message, fields: { name: true, date: true, initials: true } })}>
              <Mail size={14} /> Open email draft
            </a>
          )}
        </div>
        <p className="hint" style={{ marginTop: 8 }}>
          Tip: attach the downloaded .zip to the email yourself. For hosted, tracked e-signatures, connect a
          dedicated e-sign provider — RudraPDF cannot host requests without a server.
        </p>
      </div>

      <div className="tk-card">
        <h4><Share2 size={15} /> Share securely</h4>
        <p>Make an AES-256 protected copy and share the password through a different channel.</p>
        <div className="btn-row">
          <input className="text-input" value={sharePassword} onChange={(e) => setSharePassword(e.target.value)} />
          <button className="btn sm" onClick={() => setSharePassword(generatePassword())}>New</button>
        </div>
        <button className="btn primary" style={{ marginTop: 8 }} onClick={() => void secureShare()} disabled={!!busy}>
          {busy ? <Loader2 size={14} className="spin" /> : <Lock size={14} />} Create protected copy
        </button>
        {secured && (
          <div className="share-box">
            <div className="kv"><span>File</span><b>{secured.name}</b></div>
            <div className="kv"><span>Password</span><b>{secured.password}</b></div>
            <div className="kv"><span>Fingerprint</span><b style={{ fontSize: 9 }}>{secured.hash.slice(0, 24)}…</b></div>
            <div className="btn-row" style={{ marginTop: 6 }}>
              <button
                className="btn sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(shareMessage);
                    toast('Share message copied.', 'success');
                  } catch {
                    toast('Clipboard access was blocked. Select the message manually.', 'error');
                  }
                }}
              >
                Copy message
              </button>
              <button
                className="btn sm"
                onClick={async () => {
                  const file = new File([secured.bytes.slice()], secured.name, { type: 'application/pdf' });
                  const nav = navigator as Navigator & {
                    canShare?: (data: ShareData & { files?: File[] }) => boolean;
                    share?: (data: ShareData & { files?: File[] }) => Promise<void>;
                  };
                  try {
                    if (nav.canShare?.({ files: [file] }) && nav.share) {
                      await nav.share({ files: [file], title: secured.name, text: 'Protected PDF from RudraPDF' });
                    } else {
                      toast('File sharing is unavailable here. The protected PDF was downloaded instead.', 'info');
                    }
                  } catch {
                    /* user cancelled */
                  }
                }}
              >
                <Share2 size={12} /> Share file
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
