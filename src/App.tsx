import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  HelpCircle,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  PanelRight,
  Save,
  Search,
  Sparkles,
  Wrench,
  Printer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import Toolbar from './components/Toolbar';
import ErrorBoundary from './components/ErrorBoundary';
import PageView from './components/PageView';
import Welcome from './components/Welcome';
import SidePanel from './components/SidePanel';
import type { LeftTab } from './components/SidePanel';
import RightPanel from './components/RightPanel';
import ExportDialog from './components/ExportDialog';
import HelpDialog from './components/HelpDialog';
import SignatureDialog from './components/SignatureDialog';
import ThemePicker from './components/ThemePicker';
// The toolkit pulls in conversion, compression and signing code; load it the
// first time someone opens it, like the converters load their own libraries.
const ToolkitDialog = lazy(() => import('./components/ToolkitDialog'));
import type { ToolkitTab } from './components/ToolkitDialog';
import type { PDFDocumentProxy } from './lib/pdf';
import { mergeOcr, ocrPdf, type OcrResult } from './lib/ocr';
import {
  addFormField,
  type NewFieldSpec,
} from './lib/formBuilder';
import {
  allPageSizes,
  buildDisplayMap,
  deletePdfPages,
  duplicatePdfPage,
  extractPdfPages,
  insertBlankPage,
  mergePdf,
  movePdfPage,
  openPdf,
  renderPageToBlob,
  readFormFields,
  remapAnnotationsAfterRotate,
  rotatePdfPage,
} from './lib/pdf';
import { exportPdf, hasUnsupportedText } from './lib/export';
import { redactionReportLines } from './lib/redactionReport';
import { createSamplePdf } from './lib/sample';
import { readPdfMetadata } from './lib/metadata';
import { choosePdfFile, normalizeImage, savePdfBytes } from './lib/files';
import {
  clearSession,
  MAX_SESSION_BYTES,
  readSession,
  writeSession,
  type SessionSnapshot,
} from './lib/autosave';
import { isEncrypted, decryptPdf } from './lib/security';
import {
  baseAnnot,
  clamp,
  DEFAULT_STYLE,
  formatBytes,
  uid,
} from './lib/geometry';
import type {
  Annot,
  DocMetadata,
  DocState,
  ExportSettings,
  FormFieldInfo,
  FormValues,
  PageSize,
  Style,
  ToastMsg,
  Tool,
} from './lib/types';
import './toolkit.css';

interface Snapshot {
  bytes: Uint8Array;
  annotations: Annot[];
}

/**
 * Undo history is bounded by the memory it retains rather than by a step count,
 * so a large document cannot pin dozens of copies of itself in the tab.
 */
const HISTORY_BUDGET_BYTES = 192 * 1024 * 1024;
const ANNOT_OVERHEAD_BYTES = 256;

/**
 * Total size held by the given stacks. Buffers and mark-ups are counted once
 * each, because consecutive snapshots share everything an edit did not touch.
 */
function historyBytes(stacks: Snapshot[][]): number {
  const buffers = new Set<Uint8Array>();
  const annots = new Set<Annot>();
  let total = 0;
  for (const stack of stacks) {
    for (const snapshot of stack) {
      if (!buffers.has(snapshot.bytes)) {
        buffers.add(snapshot.bytes);
        total += snapshot.bytes.byteLength;
      }
      for (const annot of snapshot.annotations) {
        if (annots.has(annot)) continue;
        annots.add(annot);
        total += ANNOT_OVERHEAD_BYTES + (annot.imageData?.length ?? 0);
      }
    }
  }
  return total;
}

/**
 * Drop the oldest steps until the two stacks fit the budget. The newest step is
 * always kept, even if that single snapshot exceeds the budget, so undo and
 * redo never stop working altogether.
 */
function boundHistory(
  past: Snapshot[],
  future: Snapshot[],
): { past: Snapshot[]; future: Snapshot[] } {
  let keepPast = past;
  let keepFuture = future;
  while (historyBytes([keepPast, keepFuture]) > HISTORY_BUDGET_BYTES) {
    if (keepPast.length > 1) keepPast = keepPast.slice(1);
    else if (keepFuture.length > 1) keepFuture = keepFuture.slice(0, -1);
    else break;
  }
  return { past: keepPast, future: keepFuture };
}

const EMPTY_META: DocMetadata = {
  title: '',
  author: '',
  subject: '',
  keywords: '',
  creator: 'RudraPDF',
  producer: 'RudraPDF (free & open)',
};

const RAIL: { id: LeftTab; label: string; icon: typeof Layers }[] = [
  { id: 'pages', label: 'Pages', icon: Layers },
  { id: 'forms', label: 'Forms', icon: FileText },
  { id: 'comments', label: 'Comments', icon: MessageSquare },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'ai', label: 'AI assistant', icon: Sparkles },
];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : 'Something went wrong.';

export default function App() {
  const [doc, setDoc] = useState<DocState | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [meta, setMeta] = useState<DocMetadata>(EMPTY_META);
  const [formFields, setFormFields] = useState<FormFieldInfo[]>([]);
  const [formValues, setFormValues] = useState<FormValues>({});
  const [tool, setTool] = useState<Tool>('select');
  const [style, setStyle] = useState<Style>({ ...DEFAULT_STYLE });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fieldPlacement, setFieldPlacement] = useState<NewFieldSpec | null>(null);
  const [railTab, setRailTab] = useState<LeftTab>('pages');
  // On a phone both side panels start closed so the page keeps the screen.
  const [sideOpen, setSideOpen] = useState(() => window.innerWidth > 980);
  const [rightOpen, setRightOpen] = useState(() => window.innerWidth > 820);
  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit');
  const [zoom, setZoom] = useState(1);
  const [currentPage, setCurrentPage] = useState(0);
  const [containerW, setContainerW] = useState(900);
  const [busy, setBusy] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMsg[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [printPages, setPrintPages] = useState<string[]>([]);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sigOpen, setSigOpen] = useState(false);
  const [toolkit, setToolkit] = useState<{ open: boolean; tab: ToolkitTab }>({
    open: false,
    tab: 'organise',
  });
  const [history, setHistory] = useState<{ past: Snapshot[]; future: Snapshot[] }>({
    past: [],
    future: [],
  });
  const [passwordPrompt, setPasswordPrompt] = useState<{ name: string } | null>(null);
  const [ocr, setOcr] = useState<OcrResult | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgress, setOcrProgress] = useState('');
  // Pages whose canvas should be painted: those near the viewport. Every page
  // keeps its shell, so layout, scroll position and page tracking are unchanged.
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([0]));

  const scrollerRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLElement>(null);
  const statusbarRef = useRef<HTMLElement>(null);
  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const passwordResolver = useRef<((value: string | null) => void) | null>(null);
  // Autosave: the latest unsaved state, written on a delay and flushed when the
  // tab is hidden or closed. Session restore runs once per page load.
  const sessionRef = useRef<SessionSnapshot | null>(null);
  const restoreTried = useRef(false);
  const autosaveWarned = useRef(false);
  const tooLargeWarned = useRef(false);

  const toast = useCallback((text: string, kind: ToastMsg['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, text, kind }]);
    window.setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), 5200);
  }, []);

  useEffect(() => {
    setOcr(null);
    setOcrBusy(false);
    setOcrProgress('');
  }, [doc?.bytes]);

  const currentSize = sizes[currentPage] ?? { width: 595.28, height: 841.89 };
  const fitScale = useMemo(
    () => clamp((containerW - 96) / currentSize.width, 0.22, 3.2),
    [containerW, currentSize.width],
  );
  const scale = zoomMode === 'fit' ? fitScale : zoom;
  const selected = selectedId ? doc?.annotations.find((a) => a.id === selectedId) ?? null : null;

  /* ------------------------------- opening ------------------------------- */

  const boot = useCallback(
    async (name: string, bytes: Uint8Array, restore?: SessionSnapshot) => {
      const pdfDoc = await openPdf(bytes);
      const pageSizes = await allPageSizes(pdfDoc);
      const [forms, info] = await Promise.all([readFormFields(bytes), readPdfMetadata(bytes)]);
      const values: FormValues = {};
      for (const field of forms.fields) {
        values[field.name] =
          restore && field.name in restore.formValues
            ? restore.formValues[field.name]
            : forms.values[field.name];
      }
      setDoc({
        bytes,
        annotations: restore?.annotations ?? [],
        name,
        dirty: !!restore,
      });
      setPdf(pdfDoc);
      setSizes(pageSizes);
      setFormFields(forms.fields);
      setFormValues(values);
      setMeta(restore?.meta ?? info);
      setHistory({ past: [], future: [] });
      setSelectedId(null);
      setEditingId(null);
      setFieldPlacement(null);
      setTool('select');
      setCurrentPage(0);
      setZoomMode('fit');
      setRailTab('pages');
      // A freshly opened document replaces the previous autosave; a restored
      // one keeps it, and is rewritten as soon as anything changes.
      if (!restore) void clearSession();
      requestAnimationFrame(() => scrollerRef.current?.scrollTo({ top: 0 }));
    },
    [],
  );

  /* ------------------------------- autosave ------------------------------ */

  // Bring back the document the last session was working on. It is restored
  // automatically so a reload or a closed tab costs nothing, and it is read
  // from this machine only.
  useEffect(() => {
    if (restoreTried.current) return;
    restoreTried.current = true;
    void (async () => {
      const saved = await readSession();
      if (!saved) return;
      setBusy('Restoring your last session…');
      try {
        await boot(saved.name, saved.bytes, saved);
        toast('Restored the document you were last working on.', 'success');
      } catch (error) {
        await clearSession();
        toast(messageOf(error), 'error');
      } finally {
        setBusy(null);
      }
    })();
  }, [boot, toast]);

  sessionRef.current = doc?.dirty
    ? {
        name: doc.name,
        bytes: doc.bytes,
        annotations: doc.annotations,
        meta,
        formValues,
      }
    : null;

  // Write once editing pauses, so dragging a shape does not queue a copy of the
  // PDF per frame.
  useEffect(() => {
    if (!doc?.dirty) return;
    if (doc.bytes.byteLength > MAX_SESSION_BYTES) {
      if (!tooLargeWarned.current) {
        tooLargeWarned.current = true;
        toast('This document is too large to autosave. Export a copy to keep your changes.', 'info');
      }
      return;
    }
    const timer = window.setTimeout(() => {
      void writeSession({
        name: doc.name,
        bytes: doc.bytes,
        annotations: doc.annotations,
        meta,
        formValues,
      }).catch((error) => {
        console.warn('[RudraPDF] autosave failed', error);
        if (autosaveWarned.current) return;
        autosaveWarned.current = true;
        toast('Autosave is unavailable here. Export a copy to keep your changes.', 'error');
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [doc, meta, formValues, toast]);

  // Closing or backgrounding the tab cancels the pending timer, so flush the
  // newest state immediately.
  useEffect(() => {
    const flush = () => {
      const session = sessionRef.current;
      if (!session || session.bytes.byteLength > MAX_SESSION_BYTES) return;
      void writeSession(session).catch(() => {
        /* The page is going away; there is nothing useful to report. */
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const askPassword = useCallback(
    (name: string) =>
      new Promise<string | null>((resolve) => {
        passwordResolver.current = resolve;
        setPasswordPrompt({ name });
      }),
    [],
  );

  const submitPasswordPrompt = (value: string | null) => {
    setPasswordPrompt(null);
    passwordResolver.current?.(value);
    passwordResolver.current = null;
  };

  const openBytes = useCallback(
    async (name: string, raw: Uint8Array) => {
      setBusy('Opening document…');
      try {
        let bytes = raw;
        const encrypted = await isEncrypted(raw);
        if (encrypted) {
          let password = '';
          let needsPassword = false;
          try {
            const test = await openPdf(raw);
            test.destroy();
          } catch (error) {
            needsPassword = (error as { name?: string })?.name === 'PasswordException';
            if (!needsPassword) throw error;
          }
          if (needsPassword) {
            const entered = await askPassword(name);
            if (entered === null) {
              setBusy(null);
              return;
            }
            password = entered;
          }
          bytes = await decryptPdf(raw, password);
          toast(
            needsPassword
              ? 'Password accepted. Editing an unlocked copy.'
              : 'Protection removed for editing.',
            'success',
          );
        }
        await boot(name, bytes);
      } catch (error) {
        toast(messageOf(error), 'error');
      } finally {
        setBusy(null);
      }
    },
    [askPassword, boot, toast],
  );

  const openFile = useCallback(async () => {
    try {
      const picked = await choosePdfFile();
      if (!picked) return;
      await openBytes(picked.name, picked.bytes);
    } catch (error) {
      toast(messageOf(error), 'error');
    }
  }, [openBytes, toast]);

  const openFileObject = async (file: File) => {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      toast('Please choose a PDF file.', 'error');
      return;
    }
    await openBytes(file.name, new Uint8Array(await file.arrayBuffer()));
  };

  const openSample = async () => {
    setBusy('Preparing the sample document…');
    try {
      const bytes = await createSamplePdf();
      await openBytes('RudraPDF welcome.pdf', bytes);
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runOcr = useCallback(
    async (from = 0, to = (pdf?.numPages ?? 1) - 1) => {
      if (!pdf || !doc) return;
      const lastPage = pdf.numPages - 1;
      const start = clamp(Number.isFinite(from) ? from : 0, 0, lastPage);
      const end = clamp(Number.isFinite(to) ? to : lastPage, 0, lastPage);
      const pageIndices: number[] = [];
      for (let index = Math.min(start, end); index <= Math.max(start, end); index++) {
        pageIndices.push(index);
      }
      setOcrBusy(true);
      setOcrProgress('Preparing OCR…');
      try {
        const result = await ocrPdf(pdf, pageIndices, setOcrProgress);
        setOcr((previous) => mergeOcr(previous, result));
        const first = pageIndices[0] + 1;
        const last = pageIndices[pageIndices.length - 1] + 1;
        const scope = first === last ? `page ${first}` : `pages ${first}–${last}`;
        const found = result.pages.filter((page) => page.text.trim()).length;
        toast(
          found
            ? `OCR finished on ${scope}: text found on ${found} of ${pageIndices.length} page${
                pageIndices.length === 1 ? '' : 's'
              }.`
            : `OCR finished on ${scope}, but no text was found.`,
          found ? 'success' : 'info',
        );
      } catch (error) {
        toast(messageOf(error), 'error');
      } finally {
        setOcrBusy(false);
        setOcrProgress('');
      }
    },
    [pdf, doc, toast],
  );

  /* ------------------------------- history ------------------------------- */

  const pushHistory = useCallback(() => {
    if (!doc) return;
    setHistory((h) =>
      boundHistory([...h.past, { bytes: doc.bytes, annotations: doc.annotations }], []),
    );
  }, [doc]);

  const applySnapshot = async (snap: Snapshot) => {
    if (!doc) return;
    if (snap.bytes !== doc.bytes) {
      try {
        const pdfDoc = await openPdf(snap.bytes);
        setPdf(pdfDoc);
        setSizes(await allPageSizes(pdfDoc));
        const forms = await readFormFields(snap.bytes);
        setFormFields(forms.fields);
        setFormValues(forms.values);
      } catch {
        /* keep the current preview if the snapshot cannot be rendered */
      }
    }
    setDoc({ ...doc, bytes: snap.bytes, annotations: snap.annotations, dirty: true });
    setSelectedId(null);
    setEditingId(null);
    setFieldPlacement(null);
  };

  const undo = async () => {
    if (!doc || !history.past.length) return;
    const prev = history.past[history.past.length - 1];
    setHistory(
      boundHistory(history.past.slice(0, -1), [
        { bytes: doc.bytes, annotations: doc.annotations },
        ...history.future,
      ]),
    );
    await applySnapshot(prev);
  };

  const redo = async () => {
    if (!doc || !history.future.length) return;
    const next = history.future[0];
    setHistory(
      boundHistory(
        [...history.past, { bytes: doc.bytes, annotations: doc.annotations }],
        history.future.slice(1),
      ),
    );
    await applySnapshot(next);
  };

  /* ----------------------------- annotations ----------------------------- */

  const updateAnnot = useCallback((id: string, patch: Partial<Annot>) => {
    setDoc((current) =>
      current
        ? {
            ...current,
            annotations: current.annotations.map((a) => (a.id === id ? { ...a, ...patch } : a)),
            dirty: true,
          }
        : current,
    );
  }, []);

  const addAnnot = (annot: Annot) => {
    pushHistory();
    setDoc((current) =>
      current
        ? { ...current, annotations: [...current.annotations, annot], dirty: true }
        : current,
    );
    setSelectedId(annot.id);
  };

  const deleteAnnot = (id: string) => {
    if (!doc) return;
    pushHistory();
    setDoc({
      ...doc,
      annotations: doc.annotations.filter((a) => a.id !== id),
      dirty: true,
    });
    if (selectedId === id) setSelectedId(null);
    if (editingId === id) setEditingId(null);
  };

  const duplicateAnnot = (id: string) => {
    const source = doc?.annotations.find((a) => a.id === id);
    if (!source) return;
    addAnnot({ ...source, id: uid(), x: source.x + 14, y: source.y + 14 });
  };

  const chooseTool = (next: Tool) => {
    setFieldPlacement(null);
    setEditingId(null);
    setTool(next);
    setStyle((s) => {
      if (next === 'highlight') return { ...s, color: '#f5c518', opacity: 0.42, filled: true };
      if (next === 'redact') return { ...s, color: '#000000', opacity: 1 };
      if (next === 'text') return { ...s, color: '#111827', opacity: 1 };
      if (next === 'note') return { ...s, color: '#3b2f00', opacity: 1 };
      if (next === 'ink') return { ...s, color: '#e11d48', opacity: 1 };
      return s;
    });
  };

  const insertImage = (dataUrl: string, aspect: number, maxWidth = 220) => {
    if (!doc) return;
    const width = Math.min(maxWidth, currentSize.width * 0.46);
    const height = width / Math.max(aspect, 0.05);
    addAnnot(
      baseAnnot(currentPage, style, {
        kind: 'image',
        imageData: dataUrl,
        x: (currentSize.width - width) / 2,
        y: Math.max(20, currentSize.height / 2 - height / 2),
        w: width,
        h: height,
        opacity: 1,
        color: '#111827',
      }),
    );
    setTool('select');
    toast('Image added. Drag it into place.', 'success');
  };

  const onImageFile = async (file: File) => {
    try {
      const image = await normalizeImage(file);
      insertImage(image.dataUrl, image.width / image.height);
    } catch (error) {
      toast(messageOf(error), 'error');
    }
  };

  /* ------------------------------- pages --------------------------------- */

  const reloadFromBytes = async (bytes: Uint8Array, annotations: Annot[]) => {
    const pdfDoc = await openPdf(bytes);
    const pageSizes = await allPageSizes(pdfDoc);
    const forms = await readFormFields(bytes);
    setPdf(pdfDoc);
    setSizes(pageSizes);
    setFormFields(forms.fields);
    setFormValues((previous) => {
      const next: FormValues = {};
      for (const field of forms.fields) {
        next[field.name] = field.name in previous ? previous[field.name] : forms.values[field.name];
      }
      return next;
    });
    setDoc((current) => (current ? { ...current, bytes, annotations, dirty: true } : current));
    setSelectedId(null);
    setEditingId(null);
  };

  const runPageOp = async (
    label: string,
    operation: (bytes: Uint8Array) => Promise<{ bytes: Uint8Array; annotations: Annot[] }>,
  ) => {
    if (!doc) return;
    setBusy(label);
    try {
      const result = await operation(doc.bytes);
      pushHistory();
      await reloadFromBytes(result.bytes, result.annotations);
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const rotatePage = (index: number) =>
    runPageOp('Rotating page…', async (bytes) => {
      const next = await rotatePdfPage(bytes, index);
      const annotations = await remapAnnotationsAfterRotate(
        bytes,
        next,
        index,
        doc?.annotations ?? [],
      );
      return { bytes: next, annotations };
    });

  const deletePage = (index: number) => {
    if (!doc) return;
    if (sizes.length <= 1) {
      toast('A PDF needs at least one page.', 'error');
      return;
    }
    void runPageOp('Deleting page…', async (bytes) => {
      const next = await deletePdfPages(bytes, [index]);
      const annotations = doc.annotations
        .filter((a) => a.page !== index)
        .map((a) => ({ ...a, page: a.page > index ? a.page - 1 : a.page }));
      return { bytes: next, annotations };
    });
  };

  const duplicatePage = (index: number) =>
    runPageOp('Duplicating page…', async (bytes) => {
      const next = await duplicatePdfPage(bytes, index);
      const shifted = doc?.annotations.map((a) => ({
        ...a,
        page: a.page > index ? a.page + 1 : a.page,
      })) ?? [];
      const copies = (doc?.annotations ?? [])
        .filter((a) => a.page === index)
        .map((a) => ({ ...a, id: uid(), page: index + 1 }));
      return { bytes: next, annotations: [...shifted, ...copies] };
    });

  const movePage = (from: number, to: number) =>
    runPageOp('Moving page…', async (bytes) => {
      const next = await movePdfPage(bytes, from, to);
      const order = Array.from({ length: sizes.length }, (_, i) => i);
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved);
      const mapping = new Map(order.map((oldIndex, newIndex) => [oldIndex, newIndex]));
      const annotations = (doc?.annotations ?? []).map((a) => ({
        ...a,
        page: mapping.get(a.page) ?? a.page,
      }));
      return { bytes: next, annotations };
    });

  const insertPage = () =>
    runPageOp('Inserting a blank page…', async (bytes) => {
      const next = await insertBlankPage(bytes, currentPage);
      const annotations = (doc?.annotations ?? []).map((a) => ({
        ...a,
        page: a.page > currentPage ? a.page + 1 : a.page,
      }));
      return { bytes: next, annotations };
    });

  const mergeFiles = async (files: File[]) => {
    if (!doc) return;
    setBusy('Merging documents…');
    try {
      const pdfFiles = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      if (!pdfFiles.length) throw new Error('Choose at least one PDF.');
      pushHistory();
      let bytes = doc.bytes;
      for (const file of pdfFiles) {
        bytes = await mergePdf(bytes, new Uint8Array(await file.arrayBuffer()));
      }
      await reloadFromBytes(bytes, doc.annotations);
      toast(`${pdfFiles.length} PDF${pdfFiles.length === 1 ? '' : 's'} merged.`, 'success');
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const extractCurrentPage = async () => {
    if (!doc) return;
    setBusy('Extracting the page…');
    try {
      const bytes = await buildCurrentPdf();
      const out = await extractPdfPages(bytes, [currentPage]);
      await savePdfBytes(out, `${doc.name.replace(/\.pdf$/i, '')}-page-${currentPage + 1}.pdf`);
      toast('Page extracted and downloaded.', 'success');
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const placeField = async (pageIndex: number, x: number, y: number) => {
    if (!doc || !pdf || !fieldPlacement) return;
    setBusy('Adding the form field…');
    try {
      const page = await pdf.getPage(pageIndex + 1);
      const map = buildDisplayMap(page);
      const box =
        fieldPlacement.type === 'checkbox'
          ? { x, y, w: 14, h: 14 }
          : { x, y, w: 220, h: 26 };
      const bytes = await addFormField(doc.bytes, pageIndex, map, box, fieldPlacement);
      pushHistory();
      const forms = await readFormFields(bytes);
      const nextPdf = await openPdf(bytes);
      setPdf(nextPdf);
      setSizes(await allPageSizes(nextPdf));
      setDoc({ ...doc, bytes, dirty: true });
      setFormFields(forms.fields);
      setFormValues((prev) => ({ ...forms.values, ...prev }));
      setFieldPlacement(null);
      setTool('select');
      setRailTab('forms');
      toast('Fillable field added to the PDF.', 'success');
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const startFieldPlacement = (spec: NewFieldSpec) => {
    setToolkit((t) => ({ ...t, open: false }));
    setFieldPlacement(spec);
    setTool('field');
    setEditingId(null);
    toast('Click on a page to place the field.', 'info');
  };

  /* ------------------------------- export ------------------------------- */

  const printDocument = useCallback(async () => {
    if (!doc) return;
    setBusy('Preparing print…');
    try {
      const result = await exportPdf(doc.bytes, doc.annotations, meta, formValues, {
        fileName: doc.name,
        applyRedactions: true,
        pageNumbers: false,
        flattenForms: false,
        watermarkEnabled: false,
        watermarkText: '',
        watermarkOpacity: 0.15,
      });
      const pdfDoc = await openPdf(result.bytes);
      const urls: string[] = [];
      for (let i = 0; i < pdfDoc.numPages; i++) {
        const blob = await renderPageToBlob(pdfDoc, i, 2);
        urls.push(URL.createObjectURL(new Blob([blob.png as BlobPart], { type: 'image/png' })));
      }
      pdfDoc.destroy();
      setPrintPages(urls);
      setPrintOpen(true);
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setBusy(null);
    }
  }, [doc, meta, formValues]);

  useEffect(() => {
    if (!printOpen || printPages.length === 0) return;
    const timer = window.setTimeout(() => window.print(), 300);
    const cleanup = () => {
      printPages.forEach((url) => URL.revokeObjectURL(url));
      setPrintPages([]);
      setPrintOpen(false);
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', cleanup);
    };
  }, [printOpen, printPages]);

  const buildCurrentPdf = useCallback(async (): Promise<Uint8Array> => {
    if (!doc) throw new Error('Open a PDF first.');
    const result = await exportPdf(doc.bytes, doc.annotations, meta, formValues, {
      fileName: doc.name,
      applyRedactions: true,
      pageNumbers: false,
      flattenForms: false,
      watermarkEnabled: false,
      watermarkText: '',
      watermarkOpacity: 0.15,
    });
    return result.bytes;
  }, [doc, meta, formValues]);

  const exportWithSettings = async (settings: ExportSettings) => {
    if (!doc) return;
    setBusy('Building your PDF…');
    try {
      const result = await exportPdf(doc.bytes, doc.annotations, meta, formValues, settings, {
        verifyRedactions: true,
      });
      const name = settings.fileName.toLowerCase().endsWith('.pdf')
        ? settings.fileName
        : `${settings.fileName}.pdf`;
      await savePdfBytes(result.bytes, name);
      result.warnings.forEach((warning) => toast(warning, 'info'));
      if (result.verification) {
        const kind = result.verification.ok ? 'success' : 'error';
        const [headline, ...details] = redactionReportLines(result.verification);
        toast(headline, kind);
        details.forEach((line) => toast(line, kind));
      }
      setExportOpen(false);
      toast('Exported without any watermark or badge.', 'success');
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const quickSave = async () => {
    if (!doc) return;
    await exportWithSettings({
      fileName: `${doc.name.replace(/\.pdf$/i, '')}-edited.pdf`,
      applyRedactions: true,
      pageNumbers: false,
      flattenForms: false,
      watermarkEnabled: false,
      watermarkText: '',
      watermarkOpacity: 0.15,
    });
  };

  /* ------------------------------ layout ------------------------------- */

  const goToPage = (index: number) => {
    const target = clamp(index, 0, Math.max(0, sizes.length - 1));
    // Mark the destination visible now so a jump does not land on a blank page.
    setVisiblePages((previous) =>
      previous.has(target) ? previous : new Set(previous).add(target),
    );
    setCurrentPage(target);
    pageEls.current[target]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const registerPage = useCallback(
    (index: number) => (el: HTMLDivElement | null) => {
      pageEls.current[index] = el;
    },
    [],
  );

  useEffect(() => {
    if (!doc) return;
    const el = scrollerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width) setContainerW(width);
    });
    observer.observe(el);
    setContainerW(el.clientWidth);
    return () => observer.disconnect();
  }, [doc]);

  // Phone top bars and status bars can wrap to two lines, so the fixed
  // drawers must follow their real height rather than a hard-coded value.
  useEffect(() => {
    const update = () => {
      if (topbarRef.current)
        document.documentElement.style.setProperty('--topbar-h', `${topbarRef.current.offsetHeight}px`);
      if (statusbarRef.current)
        document.documentElement.style.setProperty('--statusbar-h', `${statusbarRef.current.offsetHeight}px`);
    };
    const ro = new ResizeObserver(update);
    if (topbarRef.current) ro.observe(topbarRef.current);
    if (statusbarRef.current) ro.observe(statusbarRef.current);
    update();
    return () => ro.disconnect();
  }, [doc]);

  // Pages are painted only while they are close to the viewport, and the window
  // is derived from the scroll geometry below rather than from an
  // IntersectionObserver - which stays correct even when frames are throttled.
  const syncVisiblePages = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const viewportTop = el.getBoundingClientRect().top;
    const viewportBottom = viewportTop + el.clientHeight;
    const lookAhead = Math.max(el.clientHeight, 800);
    const next = new Set<number>();
    pageEls.current.forEach((node, index) => {
      if (!node) return;
      const rect = node.getBoundingClientRect();
      if (rect.bottom > viewportTop - lookAhead && rect.top < viewportBottom + lookAhead) {
        next.add(index);
      }
    });
    setVisiblePages((previous) => {
      if (previous.size === next.size && [...next].every((index) => previous.has(index))) {
        return previous;
      }
      return next;
    });
  }, []);

  // Scroll events are already frame-aligned, so measuring straight from the
  // handler needs no requestAnimationFrame - and still runs when the browser
  // throttles animation frames.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onScroll = () => {
      const middle = el.getBoundingClientRect().top + el.clientHeight / 2;
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      pageEls.current.forEach((node, index) => {
        if (!node) return;
        const rect = node.getBoundingClientRect();
        const distance = Math.abs(rect.top + rect.height / 2 - middle);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      setCurrentPage((prev) => (prev === best ? prev : best));
      syncVisiblePages();
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => el.removeEventListener('scroll', onScroll);
  }, [doc, sizes.length, scale, syncVisiblePages]);

  const zoomBy = (factor: number) => {
    const base = zoomMode === 'fit' ? fitScale : zoom;
    setZoomMode('custom');
    setZoom(clamp(base * factor, 0.22, 4));
  };

  const actions = {
    undo,
    redo,
    quickSave,
    openFile,
    // Reached through the always-fresh ref, so repeated zoom shortcuts step
    // from the current scale instead of the scale of an old render.
    zoomBy,
    fitWidth: () => setZoomMode('fit'),
    openExport: () => setExportOpen(true),
    openHelp: () => setHelpOpen(true),
    closePanels: () => {
      setExportOpen(false);
      setHelpOpen(false);
      setSigOpen(false);
      setToolkit((t) => ({ ...t, open: false }));
    },
    deleteSelected: () => {
      if (selectedId) deleteAnnot(selectedId);
    },
    selectedId,
  };
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
      const mod = event.metaKey || event.ctrlKey;
      const current = actionsRef.current;

      if (mod && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        void current.openFile();
        return;
      }
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void current.quickSave();
        return;
      }
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) void current.redo();
        else void current.undo();
        return;
      }
      if (mod && (event.key === '+' || event.key === '=')) {
        event.preventDefault();
        current.zoomBy(1.15);
        return;
      }
      if (mod && event.key === '-') {
        event.preventDefault();
        current.zoomBy(1 / 1.15);
        return;
      }
      if (mod && event.key === '0') {
        event.preventDefault();
        current.fitWidth();
        return;
      }
      if (typing) return;

      if (event.key === 'Escape') {
        current.closePanels();
        setSelectedId(null);
        setEditingId(null);
        if (fieldPlacement) {
          setFieldPlacement(null);
          setTool('select');
        }
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && current.selectedId) {
        event.preventDefault();
        current.deleteSelected();
        return;
      }
      if (mod || event.altKey) return;
      const shortcut: Record<string, Tool> = {
        v: 'select',
        h: 'hand',
        t: 'text',
        n: 'note',
        m: 'highlight',
        d: 'ink',
        r: 'rect',
        o: 'ellipse',
        l: 'line',
        a: 'arrow',
        x: 'redact',
        e: 'eraser',
      };
      const next = shortcut[event.key.toLowerCase()];
      if (next) {
        chooseTool(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fieldPlacement]);

  useEffect(() => {
    if (!window.rudra) return;
    const offMenu = window.rudra.onMenu((action) => {
      const current = actionsRef.current;
      if (action === 'open') void current.openFile();
      if (action === 'save') void current.quickSave();
      if (action === 'export') current.openExport();
      if (action === 'help') current.openHelp();
    });
    const offFile = window.rudra.onFileOpen((result) => {
      if (!result) return;
      void openBytes(result.name, new Uint8Array(result.bytes));
    });
    return () => {
      offMenu();
      offFile();
    };
  }, [openBytes]);

  useEffect(() => {
    if (!doc?.dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [doc?.dirty]);

  /* ------------------------------- render ------------------------------- */

  return (
    <div
      className="app"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        const file = event.dataTransfer.files?.[0];
        if (file) {
          event.preventDefault();
          void openFileObject(file);
        }
      }}
    >
      <header className="topbar" ref={topbarRef}>
        <div className="brand">
          <div className="brand-mark">R</div>
          <div className="brand-name">
            Rudra<span>PDF</span>
          </div>
        </div>

        {doc && (
          <div className="doc-chip" title={doc.name}>
            <FileText size={14} />
            <span className="name">{doc.name}</span>
            {doc.dirty && <span className="dirty" title="Unsaved changes" />}
          </div>
        )}

        <div className="topbar-spacer" />

        {busy && (
          <div className="busy-pill">
            <Loader2 size={13} className="spin" /> {busy}
          </div>
        )}

        <div className="btn-row">
          <button className="btn ghost" onClick={() => void openFile()} disabled={!!busy} title="Open a PDF">
            <FolderOpen size={14} /> <span className="btn-text">Open</span>
          </button>
          {doc && (
            <>
              <button className="btn ghost" onClick={() => void quickSave()} disabled={!!busy} title="Save a copy (Ctrl/Cmd+S)">
                <Save size={14} /> <span className="btn-text">Save</span>
              </button>
              <button
                className="btn ghost"
                onClick={() => setToolkit({ open: true, tab: 'organise' })}
                disabled={!!busy}
                title="Merge, split, convert and secure"
              >
                <Wrench size={14} /> <span className="btn-text">Tools</span>
              </button>
              <button className="btn icon ghost" onClick={() => setRightOpen((v) => !v)} title="Toggle properties">
                <PanelRight size={15} />
              </button>
              <button className="btn ghost" onClick={() => void printDocument()} disabled={!!busy} title="Print the document with mark-ups">
                <Printer size={14} /> <span className="btn-text">Print</span>
              </button>
              <button
                className="btn primary"
                onClick={() => setExportOpen(true)}
                disabled={!!busy}
                title="Export"
              >
                <Download size={14} /> <span className="btn-text">Export</span>
              </button>
            </>
          )}
          <ThemePicker />
          <button className="btn icon ghost" onClick={() => setHelpOpen(true)} title="Help">
            <HelpCircle size={16} />
          </button>
        </div>
      </header>

      {!doc || !pdf ? (
        <Welcome onOpen={() => void openFile()} onSample={() => void openSample()} onFile={(file) => void openFileObject(file)} busy={!!busy} />
      ) : (
        <ErrorBoundary
          label="This editor view"
          note="Your document and mark-ups are still in memory. Save a copy, then try again."
          actions={
            <button className="btn" onClick={() => void quickSave()}>
              <Save size={14} /> Save a copy
            </button>
          }
        >
        <div className="body">
          <aside className="rail">
            {RAIL.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={`rail-btn${railTab === id ? ' active' : ''}`}
                onClick={() => {
                  // On a phone this opens the drawer; tapping the active tab again
                  // closes it, which is the only way back to the page.
                  setSideOpen(railTab === id ? !sideOpen : true);
                  setRailTab(id);
                }}
                title={label}
                aria-label={label}
              >
                <Icon size={18} />
              </button>
            ))}
            <div className="rail-spacer" />
            <button
              className="rail-btn"
              onClick={() => setToolkit({ open: true, tab: 'security' })}
              title="Password security"
            >
              <Lock size={17} />
            </button>
            <button
              className="rail-btn"
              onClick={() => setToolkit({ open: true, tab: 'sign' })}
              title="Sign & share"
            >
              <Wrench size={17} />
            </button>
          </aside>

          <SidePanel
            tab={railTab}
            pdf={pdf}
            sizes={sizes}
            annotations={doc.annotations}
            currentPage={currentPage}
            formFields={formFields}
            formValues={formValues}
            selectedId={selectedId}
            fileName={doc.name}
            onGoTo={goToPage}
            onRotatePage={rotatePage}
            onDuplicatePage={duplicatePage}
            onDeletePage={deletePage}
            onMovePage={movePage}
            onInsertBlank={() => void insertPage()}
            onExtractPage={() => void extractCurrentPage()}
            onOpenOrganise={() => setToolkit({ open: true, tab: 'organise' })}
            onCreateFields={() => setToolkit({ open: true, tab: 'form' })}
            onFormValue={(name, value) => {
              setFormValues((prev) => ({ ...prev, [name]: value }));
              setDoc((d) => (d ? { ...d, dirty: true } : d));
            }}
            onSelect={setSelectedId}
            onDeleteAnnot={deleteAnnot}
            onOpenAi={() => setRailTab('pages')}
            ocr={ocr}
            ocrBusy={ocrBusy}
            ocrProgress={ocrProgress}
            onRunOcr={(from, to) => void runOcr(from, to)}
            open={sideOpen}
            onClose={() => setSideOpen(false)}
          />

          {(sideOpen || rightOpen) && (
            <div
              className="drawer-backdrop"
              onClick={() => {
                setSideOpen(false);
                setRightOpen(false);
              }}
            />
          )}

          <main className="main">
            <Toolbar
              tool={tool}
              setTool={chooseTool}
              style={style}
              setStyle={(patch) => setStyle((s) => ({ ...s, ...patch }))}
              onUndo={() => void undo()}
              onRedo={() => void redo()}
              canUndo={history.past.length > 0}
              canRedo={history.future.length > 0}
              onPickImage={() => imageInputRef.current?.click()}
              onSignature={() => setSigOpen(true)}
            />

            <div className="scroller" ref={scrollerRef}>
              <div className="scroller-inner">
                {sizes.map((size, index) => (
                  <ErrorBoundary
                    key={index}
                    label={`Page ${index + 1}`}
                    compact
                    style={{ width: size.width * scale, height: size.height * scale }}
                    note="Other pages still work, and your mark-ups are safe."
                  >
                    <PageView
                      key={index}
                      pdf={pdf}
                      pageIndex={index}
                      pageSize={size}
                      scale={scale}
                      annotations={doc.annotations}
                      tool={tool}
                      style={style}
                      selectedId={selectedId}
                      editingId={editingId}
                      current={index === currentPage}
                      visible={visiblePages.has(index)}
                      onSelect={setSelectedId}
                      onBeginEdit={pushHistory}
                      onUpdate={updateAnnot}
                      onCreate={addAnnot}
                      onDelete={deleteAnnot}
                      onStartTextEdit={setEditingId}
                      setPageEl={registerPage(index)}
                      fieldPlacement={fieldPlacement}
                      onPlaceField={(pageIdx, x, y) => void placeField(pageIdx, x, y)}
                    />
                  </ErrorBoundary>
                ))}
              </div>
            </div>
          </main>

          {rightOpen && (
            <RightPanel
              selected={selected}
              onUpdate={(patch) => {
                if (selectedId) updateAnnot(selectedId, patch);
              }}
              onDelete={deleteAnnot}
              onDuplicate={duplicateAnnot}
              meta={meta}
              onMeta={(patch) => {
                setMeta((m) => ({ ...m, ...patch }));
                setDoc((d) => (d ? { ...d, dirty: true } : d));
              }}
              fileName={doc.name}
              pageCount={sizes.length}
              bytesSize={doc.bytes.length}
              dirty={doc.dirty}
              onOpenSecurity={() => setToolkit({ open: true, tab: 'security' })}
              onClose={() => setRightOpen(false)}
            />
          )}
        </div>
        </ErrorBoundary>
      )}

      {doc && pdf && (
        <footer className="statusbar" ref={statusbarRef}>
          <span className="status-dot" />
          <span>Local only</span>
          <span className="status-opt">{formatBytes(doc.bytes.length)}</span>
          <span className="status-opt">{doc.annotations.length} mark-up{doc.annotations.length === 1 ? '' : 's'}</span>
          <div className="spacer" />
          <div className="zoom-ctl">
            <button className="mini-btn" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 0} aria-label="Previous page">
              <ChevronLeft size={12} />
            </button>
            <input
              className="num-input page-num"
              value={currentPage + 1}
              onChange={(e) => goToPage((Number(e.target.value) || 1) - 1)}
              aria-label="Current page"
            />
            <span>/ {sizes.length}</span>
            <button
              className="mini-btn"
              onClick={() => goToPage(currentPage + 1)}
              disabled={currentPage >= sizes.length - 1}
              aria-label="Next page"
            >
              <ChevronRight size={12} />
            </button>
          </div>
          <span className="status-opt">{Math.round(currentSize.width)} × {Math.round(currentSize.height)} pt</span>
          <div className="zoom-ctl">
            <button className="mini-btn" onClick={() => zoomBy(1 / 1.15)} title="Zoom out (Ctrl/Cmd −)" aria-label="Zoom out">
              <ZoomOut size={12} />
            </button>
            <button className="zoom-label" onClick={() => setZoomMode('fit')} title="Fit width (Ctrl/Cmd 0)">
              {Math.round(scale * 100)}%
            </button>
            <button className="mini-btn" onClick={() => zoomBy(1.15)} title="Zoom in (Ctrl/Cmd +)" aria-label="Zoom in">
              <ZoomIn size={12} />
            </button>
          </div>
          <span>{busy ?? 'Ready'}</span>
        </footer>
      )}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="visually-hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onImageFile(file);
          e.target.value = '';
        }}
      />

      {printOpen && (
        <div className="print-view" aria-hidden="true">
          {printPages.map((src, i) => (
            <img key={i} src={src} alt={`Page ${i + 1}`} />
          ))}
        </div>
      )}

      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        defaultName={doc?.name ?? 'document.pdf'}
        pageCount={sizes.length}
        redactionCount={doc?.annotations.filter((a) => a.kind === 'redact').length ?? 0}
        unsupportedText={hasUnsupportedText(doc?.annotations ?? [])}
        working={!!busy}
        onExport={(settings) => void exportWithSettings(settings)}
      />

      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />

      <SignatureDialog
        open={sigOpen}
        onClose={() => setSigOpen(false)}
        onInsert={(dataUrl, aspect) => insertImage(dataUrl, aspect, 240)}
      />

      {doc && toolkit.open && (
        <Suspense fallback={null}>
        <ToolkitDialog
          open={toolkit.open}
          initialTab={toolkit.tab}
          onClose={() => setToolkit((t) => ({ ...t, open: false }))}
          pdf={pdf}
          ocr={ocr}
          pageCount={sizes.length}
          currentPage={currentPage}
          fileName={doc.name}
          bytesSize={doc.bytes.length}
          getPdfBytes={buildCurrentPdf}
          onOpenBytes={async (name, bytes) => {
            setToolkit((t) => ({ ...t, open: false }));
            await openBytes(name, bytes);
          }}
          onMergeFiles={mergeFiles}
          onStartField={startFieldPlacement}
          onSign={() => {
            setToolkit((t) => ({ ...t, open: false }));
            setSigOpen(true);
          }}
          toast={toast}
        />
        </Suspense>
      )}

      {passwordPrompt && (
        <PasswordDialog name={passwordPrompt.name} onSubmit={submitPasswordPrompt} />
      )}

      <div className="toast-wrap">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'success' && <span className="status-dot" />}
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

function PasswordDialog({
  name,
  onSubmit,
}: {
  name: string;
  onSubmit: (password: string | null) => void;
}) {
  const [value, setValue] = useState('');
  return (
    <div className="overlay">
      <form
        className="dialog"
        style={{ width: 430 }}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(value);
        }}
      >
        <div className="dialog-head">
          <div>
            <div className="dialog-title">
              <Lock size={16} /> Password required
            </div>
            <p className="dialog-desc">This document is encrypted. Enter its password to unlock an editable copy.</p>
          </div>
        </div>
        <div className="dialog-body">
          <div className="form-row">
            <label>Open password for “{name}”</label>
            <input
              autoFocus
              type="password"
              className="text-input"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Document password"
              autoComplete="off"
            />
          </div>
          <p className="hint">
            The password is used locally and never stored or transmitted. RudraPDF does not crack
            passwords — if you do not know it, you cannot open the file.
          </p>
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn ghost" onClick={() => onSubmit(null)}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!value}>
            Unlock
          </button>
        </div>
      </form>
    </div>
  );
}
