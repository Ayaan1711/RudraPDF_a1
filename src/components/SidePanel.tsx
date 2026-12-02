import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  FileOutput,
  Loader2,
  MessageSquare,
  Plus,
  RotateCw,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { PDFDocumentProxy } from '../lib/pdf';
import { searchPdf } from '../lib/pdf';
import { ocrTextByPage, type OcrResult } from '../lib/ocr';
import type {
  Annot,
  FormFieldInfo,
  FormValues,
  PageSize,
} from '../lib/types';
import { formatBytes } from '../lib/geometry';
import {
  DEFAULT_AI_SETTINGS,
  documentTextForAi,
  loadAiSettings,
  saveAiSettings,
  summariseLocally,
  summariseWithAi,
} from '../lib/ai';

export type LeftTab = 'pages' | 'forms' | 'comments' | 'search' | 'ai';

interface ThumbProps {
  pdf: PDFDocumentProxy;
  index: number;
  size: PageSize;
  active: boolean;
  count: number;
  onGoTo: (i: number) => void;
  onRotate: (i: number) => void;
  onDuplicate: (i: number) => void;
  onDelete: (i: number) => void;
  onDragStart: (i: number) => void;
  onDrop: (i: number) => void;
}

function PageThumb({
  pdf,
  index,
  size,
  active,
  count,
  onGoTo,
  onRotate,
  onDuplicate,
  onDelete,
  onDragStart,
  onDrop,
}: ThumbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
  // Thumbnails are painted only when they are close to the visible part of the
  // list, so opening a long document does not rasterise every page twice.
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = rootRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    let reported = false;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          reported = true;
          setNear(entry.isIntersecting);
        }
      },
      { rootMargin: '300px 0px' },
    );
    observer.observe(element);
    // A backgrounded tab may never deliver a callback; paint regardless rather
    // than leave every thumbnail blank.
    const fallback = window.setTimeout(() => {
      if (!reported) setNear(true);
    }, 400);
    return () => {
      window.clearTimeout(fallback);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    (async () => {
      try {
        const page = await pdf.getPage(index + 1);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const scale = 100 / size.width;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vp = page.getViewport({ scale: scale * dpr });
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        task = page.render({ canvasContext: ctx, viewport: vp });
        await task.promise;
      } catch {
        /* thumbnails are best-effort */
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        /* ignore */
      }
    };
  }, [pdf, index, size.width, near]);

  return (
    <div
      ref={rootRef}
      className={`thumb${active ? ' active' : ''}${dragOver ? ' drop-target' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        onDragStart(index);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        onDrop(index);
      }}
      onClick={() => onGoTo(index)}
    >
      <div className="thumb-canvas-wrap">
        <canvas ref={canvasRef} />
      </div>
      <div className="thumb-meta">
        <span className="thumb-num">Page {index + 1}</span>
        <div className="thumb-actions">
          <button
            className="mini-btn"
            title="Rotate 90°"
            onClick={(e) => {
              e.stopPropagation();
              onRotate(index);
            }}
          >
            <RotateCw size={12} />
          </button>
          <button
            className="mini-btn"
            title="Duplicate page"
            onClick={(e) => {
              e.stopPropagation();
              onDuplicate(index);
            }}
          >
            <Copy size={12} />
          </button>
          <button
            className="mini-btn danger"
            title="Delete page"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(index);
            }}
          >
            <Trash2 size={12} />
          </button>
        </div>
        <span className="panel-sub">{Math.round(size.width)} × {Math.round(size.height)} pt</span>
      </div>
      {count > 0 && <span className="annotations-badge">{count}</span>}
    </div>
  );
}

interface Props {
  tab: LeftTab;
  pdf: PDFDocumentProxy | null;
  sizes: PageSize[];
  annotations: Annot[];
  currentPage: number;
  formFields: FormFieldInfo[];
  formValues: FormValues;
  selectedId: string | null;
  fileName: string;
  onGoTo: (i: number) => void;
  onRotatePage: (i: number) => void;
  onDuplicatePage: (i: number) => void;
  onDeletePage: (i: number) => void;
  onMovePage: (from: number, to: number) => void;
  onInsertBlank: () => void;
  onExtractPage: () => void;
  onOpenOrganise: () => void;
  onCreateFields: () => void;
  onFormValue: (name: string, value: string | boolean | string[]) => void;
  onSelect: (id: string | null) => void;
  onDeleteAnnot: (id: string) => void;
  onOpenAi: () => void;
  ocr: OcrResult | null;
  ocrBusy: boolean;
  ocrProgress: string;
  onRunOcr: (from?: number, to?: number) => void;
  /** Mobile drawer state; ignored on a wide screen. */
  open?: boolean;
  onClose?: () => void;
}

const TAB_TITLES: Record<LeftTab, string> = {
  pages: 'Pages',
  forms: 'Form fields',
  comments: 'Comments',
  search: 'Search',
  ai: 'AI assistant',
};

export default function SidePanel(props: Props) {
  const {
    tab,
    pdf,
    sizes,
    annotations,
    currentPage,
    formFields,
    formValues,
    selectedId,
    fileName,
    onGoTo,
    onRotatePage,
    onDuplicatePage,
    onDeletePage,
    onMovePage,
    onInsertBlank,
    onExtractPage,
    onOpenOrganise,
    onCreateFields,
    onFormValue,
    onSelect,
    onDeleteAnnot,
    ocr,
    ocrBusy,
    ocrProgress,
    onRunOcr,
    open,
    onClose,
  } = props;

  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);

  const comments = annotations.filter((a) => a.kind === 'note' || a.kind === 'text');

  return (
    <aside className={`side-panel${open ? ' open' : ''}`}>
      <div className="panel-head">
        <span className="panel-title">{TAB_TITLES[tab]}</span>
        {tab === 'pages' && (
          <div className="btn-row">
            <button className="mini-btn" title="Insert a blank page" onClick={onInsertBlank}>
              <Plus size={13} />
            </button>
            <button className="mini-btn" title="Merge, split and extract" onClick={onOpenOrganise}>
              <Wrench size={13} />
            </button>
          </div>
        )}
        {tab === 'forms' && (
          <button className="mini-btn" title="Create a form field" onClick={onCreateFields}>
            <Plus size={13} />
          </button>
        )}
        <button className="mini-btn panel-close" title="Close panel" onClick={onClose}>
          <X size={13} />
        </button>
      </div>

      <div className="panel-body">
        {tab === 'pages' && (
          <div className="thumb-grid">
            {pdf &&
              sizes.map((size, i) => (
                <PageThumb
                  key={`${i}-${size.width}`}
                  pdf={pdf}
                  index={i}
                  size={size}
                  active={i === currentPage}
                  count={annotations.filter((a) => a.page === i).length}
                  onGoTo={onGoTo}
                  onRotate={onRotatePage}
                  onDuplicate={onDuplicatePage}
                  onDelete={onDeletePage}
                  onDragStart={(from) => {
                    dragRef.current = from;
                    setDragFrom(from);
                  }}
                  onDrop={(to) => {
                    const from = dragRef.current;
                    dragRef.current = null;
                    setDragFrom(null);
                    if (from !== null && from !== to) onMovePage(from, to);
                  }}
                />
              ))}
            <div className="btn-row" style={{ marginTop: 4 }}>
              <button className="btn sm" style={{ flex: 1 }} onClick={onInsertBlank}>
                <Plus size={12} /> Blank page
              </button>
              <button className="btn sm" style={{ flex: 1 }} onClick={onExtractPage}>
                <FileOutput size={12} /> Extract
              </button>
            </div>
            {dragFrom !== null && <p className="hint">Drop the page where it belongs.</p>}
          </div>
        )}

        {tab === 'forms' && (
          <div>
            {formFields.length === 0 ? (
              <div className="panel-empty">
                <p>This PDF has no form fields yet.</p>
                <button className="btn sm primary" onClick={onCreateFields}>
                  <Plus size={12} /> Create fillable fields
                </button>
              </div>
            ) : (
              <>
                <p className="hint" style={{ marginBottom: 10 }}>
                  {formFields.length} field{formFields.length === 1 ? '' : 's'} found. Values are written into
                  the real AcroForm when you export.
                </p>
                {formFields.map((field) => (
                  <FormRow
                    key={field.name}
                    field={field}
                    value={formValues[field.name]}
                    onChange={(value) => onFormValue(field.name, value)}
                  />
                ))}
              </>
            )}
          </div>
        )}

        {tab === 'comments' && (
          <div>
            {comments.length === 0 ? (
              <div className="panel-empty">
                <p>No notes or text boxes yet.</p>
                <p className="hint">Use the Text or Note tools in the ribbon to leave a comment.</p>
              </div>
            ) : (
              comments.map((a) => (
                <div
                  key={a.id}
                  className={`comment-card${selectedId === a.id ? ' selected' : ''}`}
                  onClick={() => {
                    onGoTo(a.page);
                    onSelect(a.id);
                  }}
                >
                  <MessageSquare size={14} style={{ color: '#9db1ff', flex: '0 0 auto', marginTop: 2 }} />
                  <div className="comment-body">
                    <div className="comment-text">{a.text || '(empty)'}</div>
                    <div className="comment-meta">
                      Page {a.page + 1} · {a.kind === 'note' ? 'Sticky note' : 'Text box'}
                    </div>
                  </div>
                  <button
                    className="mini-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteAnnot(a.id);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'search' && pdf && (
          <SearchPanel
            pdf={pdf}
            onGoTo={onGoTo}
            ocr={ocr}
            ocrBusy={ocrBusy}
            ocrProgress={ocrProgress}
            onRunOcr={onRunOcr}
          />
        )}

        {tab === 'ai' && pdf && (
          <AiPanel
            pdf={pdf}
            fileName={fileName}
            onOpenAi={props.onOpenAi}
            ocr={ocr}
            ocrBusy={ocrBusy}
            ocrProgress={ocrProgress}
            onRunOcr={onRunOcr}
          />
        )}
      </div>
    </aside>
  );
}

function FormRow({
  field,
  value,
  onChange,
}: {
  field: FormFieldInfo;
  value: string | boolean | string[] | undefined;
  onChange: (value: string | boolean | string[]) => void;
}) {
  return (
    <div className="field-card">
      <label htmlFor={`field-${field.name}`}>
        {field.name} <span className="field-type">{field.type}</span>
      </label>
      {field.type === 'checkbox' ? (
        <label className="check-row">
          <input
            id={`field-${field.name}`}
            type="checkbox"
            checked={!!value}
            onChange={(e) => onChange(e.target.checked)}
          />
          Checked
        </label>
      ) : field.type === 'dropdown' || field.type === 'radio' ? (
        <select
          id={`field-${field.name}`}
          className="select-input"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Choose…</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : field.type === 'optionlist' ? (
        <select
          id={`field-${field.name}`}
          className="select-input"
          value={Array.isArray(value) ? value[0] ?? '' : ''}
          onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
        >
          <option value="">Choose…</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={`field-${field.name}`}
          className="text-input"
          value={typeof value === 'string' ? value : ''}
          placeholder={field.multiline ? 'Multi-line value' : 'Type a value'}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

function SearchPanel({
  pdf,
  onGoTo,
  ocr,
  ocrBusy,
  ocrProgress,
  onRunOcr,
}: {
  pdf: PDFDocumentProxy;
  onGoTo: (i: number) => void;
  ocr: OcrResult | null;
  ocrBusy: boolean;
  ocrProgress: string;
  onRunOcr: (from?: number, to?: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ page: number; snippet: string; index: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [ocrFrom, setOcrFrom] = useState(1);
  const [ocrTo, setOcrTo] = useState(pdf.numPages);

  // A new document resets the range to the whole file, as OCR used to behave.
  useEffect(() => {
    setOcrFrom(1);
    setOcrTo(pdf.numPages);
  }, [pdf]);

  // Any number the inputs are given snaps to a page that exists, so the range
  // shown is the range that will be read.
  const snapPage = (value: number) =>
    Math.min(pdf.numPages, Math.max(1, Number.isFinite(value) ? Math.round(value) : 1));

  const run = async () => {
    if (!query.trim()) return;
    setBusy(true);
    setDone(false);
    try {
      const hits = await searchPdf(pdf, query, 6, ocrTextByPage(ocr));
      setResults(hits);
      setDone(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="btn-row" style={{ marginBottom: 6, gap: 6 }}>
        <span className="field-label">OCR pages</span>
        <input
          className="num-input"
          style={{ width: 46, height: 24 }}
          type="number"
          min={1}
          max={pdf.numPages}
          value={ocrFrom}
          onChange={(e) => setOcrFrom(snapPage(Number(e.target.value)))}
          aria-label="First page to recognise"
          disabled={ocrBusy}
        />
        <span className="field-label">to</span>
        <input
          className="num-input"
          style={{ width: 46, height: 24 }}
          type="number"
          min={1}
          max={pdf.numPages}
          value={ocrTo}
          onChange={(e) => setOcrTo(snapPage(Number(e.target.value)))}
          aria-label="Last page to recognise"
          disabled={ocrBusy}
        />
      </div>
      <button
        className={`btn sm${ocr ? '' : ' primary'}`}
        style={{ width: '100%', marginBottom: 10 }}
        onClick={() => onRunOcr(ocrFrom - 1, ocrTo - 1)}
        disabled={ocrBusy}
      >
        {ocrBusy ? <Loader2 size={13} className="spin" /> : <ScanLine size={13} />}
        {ocrBusy
          ? ocrProgress || 'Reading scanned text…'
          : ocr
            ? 'Refresh OCR text'
            : 'Recognise scanned text (OCR)'}
      </button>
      {ocr && (
        <p className="hint" style={{ marginBottom: 10 }}>
          OCR text covers {ocr.pages.length} of {pdf.numPages} page{pdf.numPages === 1 ? '' : 's'}. Search now covers scans.
        </p>
      )}
      <div className="btn-row" style={{ marginBottom: 10 }}>
        <input
          className="text-input"
          placeholder="Find text in the PDF…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void run();
          }}
        />
        <button className="btn sm icon primary" onClick={() => void run()} disabled={busy}>
          {busy ? <Loader2 size={13} className="spin" /> : <Search size={13} />}
        </button>
      </div>
      {done && (
        <p className="hint" style={{ marginBottom: 8 }}>
          {results.length} match{results.length === 1 ? '' : 'es'} across {pdf.numPages} pages.
        </p>
      )}
      {results.map((hit) => (
        <div
          key={hit.index}
          className="search-result"
          onClick={() => onGoTo(hit.page)}
        >
          <div className="page-ref">PAGE {hit.page + 1}</div>
          <div className="snippet">{hit.snippet}</div>
        </div>
      ))}
      {done && results.length === 0 && (
        <div className="panel-empty">
          {ocr
            ? 'No matches in the recognised text.'
            : 'No matches. Scanned PDFs need OCR before text search can find them.'}
        </div>
      )}
    </div>
  );
}

function AiPanel({
  pdf,
  fileName,
  onOpenAi,
  ocr,
  ocrBusy,
  ocrProgress,
  onRunOcr,
}: {
  pdf: PDFDocumentProxy;
  fileName: string;
  onOpenAi: () => void;
  ocr: OcrResult | null;
  ocrBusy: boolean;
  ocrProgress: string;
  onRunOcr: (from?: number, to?: number) => void;
}) {
  const [settings, setSettings] = useState(() => loadAiSettings());
  const [showConfig, setShowConfig] = useState(false);
  const [summary, setSummary] = useState('');
  const [points, setPoints] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');

  useEffect(() => {
    setSummary('');
    setPoints([]);
    setError('');
  }, [pdf, ocr]);

  const runLocal = async () => {
    setBusy('Reading the document…');
    setError('');
    try {
      const result = await summariseLocally(pdf, undefined, ocrTextByPage(ocr));
      setSummary(result.summary || 'This document has very little extractable text.');
      setPoints(result.keyPoints);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read this document.');
    } finally {
      setBusy(null);
    }
  };

  const runAi = async () => {
    if (!settings.apiKey.trim()) {
      setShowConfig(true);
      setError('Add an API key for your AI provider first. It is stored only in this browser.');
      return;
    }
    setBusy('Asking your AI provider…');
    setError('');
    try {
      const text = await documentTextForAi(pdf, ocrTextByPage(ocr));
      if (!text.trim()) throw new Error('No extractable text was found. Run OCR first.');
      const answer = await summariseWithAi(text, settings, question);
      setSummary(answer);
      setPoints([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The AI request failed.');
    } finally {
      setBusy(null);
    }
  };

  const updateSettings = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveAiSettings(next);
  };

  return (
    <div>
      <div className="callout good" style={{ marginBottom: 10 }}>
        <Sparkles size={14} style={{ flex: '0 0 auto', marginTop: 1 }} />
        <span>AI runs only when you ask. On-device summaries never leave your computer.</span>
      </div>
      <button
        className="btn sm"
        style={{ width: '100%', marginBottom: 10 }}
        onClick={() => onRunOcr()}
        disabled={ocrBusy || !!busy}
      >
        {ocrBusy ? <Loader2 size={13} className="spin" /> : <ScanLine size={13} />}
        {ocrBusy
          ? ocrProgress || 'Reading scanned text…'
          : ocr
            ? 'Refresh OCR text'
            : 'Recognise scanned text (OCR)'}
      </button>
      <button className="btn primary" style={{ width: '100%' }} onClick={() => void runLocal()} disabled={!!busy}>
        {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
        Summarise on this device
      </button>

      <div style={{ margin: '10px 0 8px' }} className="btn-row">
        <input
          className="text-input"
          placeholder="Optional: ask a question…"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </div>
      <button className="btn" style={{ width: '100%' }} onClick={() => void runAi()} disabled={!!busy}>
        {busy ? <Loader2 size={14} className="spin" /> : <MessageSquare size={14} />}
        {question.trim() ? 'Ask AI about this document' : 'Summarise with AI'}
      </button>
      <p className="hint" style={{ marginTop: 6 }}>
        Bring your own OpenAI-compatible key. Extracted text is sent directly to your provider, never to
        RudraPDF. <button className="link-btn" onClick={() => setShowConfig((v) => !v)}>Configure</button>
      </p>

      {showConfig && (
        <div className="ai-config">
          <div className="form-row">
            <label>API endpoint</label>
            <input
              className="text-input"
              value={settings.endpoint}
              onChange={(e) => updateSettings({ endpoint: e.target.value })}
              placeholder={DEFAULT_AI_SETTINGS.endpoint}
            />
          </div>
          <div className="form-row">
            <label>Model</label>
            <input
              className="text-input"
              value={settings.model}
              onChange={(e) => updateSettings({ model: e.target.value })}
              placeholder="gpt-4o-mini"
            />
          </div>
          <div className="form-row">
            <label>API key (stored locally)</label>
            <input
              type="password"
              className="text-input"
              value={settings.apiKey}
              onChange={(e) => updateSettings({ apiKey: e.target.value })}
              placeholder="sk-…"
              autoComplete="off"
            />
          </div>
        </div>
      )}

      {busy && <p className="hint" style={{ marginTop: 10 }}><Loader2 size={12} className="spin" /> {busy}</p>}
      {error && <div className="callout warn" style={{ marginTop: 10 }}>{error}</div>}

      {summary && (
        <div className="ai-output">
          <div className="btn-row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
            <span className="panel-sub">Summary of {fileName}</span>
            <button
              className="mini-btn"
              title="Copy summary"
              onClick={() => void navigator.clipboard?.writeText(summary)}
            >
              <Copy size={12} />
            </button>
          </div>
          <div className="ai-text">{summary}</div>
          {points.length > 0 && (
            <ul className="ai-points">
              {points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <button
        className="btn sm ghost"
        style={{ width: '100%', marginTop: 10 }}
        onClick={onOpenAi}
      >
        <X size={12} /> Hide assistant
      </button>
    </div>
  );
}

export const sidePanelSizeLabel = (bytes: number) => formatBytes(bytes);
