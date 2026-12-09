"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  Cloud,
  FileCheck2,
  FileUp,
  HardDrive,
  Layers,
  LoaderCircle,
  PanelLeft,
  PanelRight,
  Plus,
  StickyNote,
  X,
} from "lucide-react";
import { useFocusMode } from "@/components/shell/FocusContext";
import { Modal } from "@/components/ui/Modal";
import { ResizableAside } from "@/components/ui/ResizablePanel";
import {
  OPEN_STUDY_FILE_EVENT,
  type OpenStudyFileDetail,
} from "@/lib/file-search";
import {
  classifyImportedEntry,
  extractEntriesFromFileList,
  type ImportedFileEntry,
} from "@/lib/folder-import";
import {
  getEffectiveCardPriority,
  getRetentionForPriority,
  sortCardsByPriority,
  useFlashcardPriorities,
} from "@/lib/flashcard-priority";
import { isCardDue } from "@/lib/fsrs";
import { applyGradeAIAction } from "@/lib/grades";
import {
  loadPdfAnnotations,
  mutatePdfAnnotationsPages,
} from "@/lib/pdf-annotations";
import { pullUserSettingsFromCloud } from "@/lib/user-settings-sync";
import { dispatchOpenStorageModal } from "@/lib/shell-events";
import { parseRemNoteMarkdown } from "@/lib/remnote-parser";
import { ensureSeed } from "@/lib/seed";
import {
  REVIEW_SESSION_KEY,
  STUDY_STATE_KEY,
  readStoredState,
  removeStoredState,
  writeStoredState,
  type PersistedReviewSession,
  type PersistedStudyState,
} from "@/lib/session-state";
import { getRepository, isSupabaseConfigured, type Repository } from "@/lib/storage";
import { LocalRepository } from "@/lib/storage-local";
import { getSupabase } from "@/lib/supabase-client";
import { parseWordOrTextFile, setNoteEditorModePref } from "@/lib/word-documents";
import type {
  ClientAIAction,
  Exam,
  ExamInput,
  ExamPatch,
  Flashcard,
  FlashcardInput,
  FlashcardPatch,
  FlashcardRating,
  Note,
  PdfDocument,
  StudyFolder,
  StudyStats,
  StudySubTab,
  Subject,
  SubjectInput,
} from "@/lib/types";
import { cn, nowIso } from "@/lib/utils";
import { AIFlashcardsModal } from "./AIFlashcardsModal";
import { AIPanel, type ExecutedActionResult } from "./AIPanel";
import { ExamsWorkspace } from "./ExamsWorkspace";
import { FlashcardsWorkspace } from "./FlashcardsWorkspace";
import { GradesWorkspace } from "./GradesWorkspace";
import { NoteEditor, type NoteEditorHandle } from "./NoteEditor";
import { PdfViewer, type PdfViewerHandle } from "./PdfViewer";
import { ReviewSession } from "./ReviewSession";
import { SubjectIcon } from "./subject-catalog";
import { SubjectModal } from "./SubjectModal";
import { SubjectSidebar } from "./SubjectSidebar";

const EMPTY_STUDY_STATS: StudyStats = {
  currentStreak: 0,
  longestStreak: 0,
  lastStudyDate: null,
  totalReviews: 0,
  todayReviews: 0,
  todayDate: null,
  updatedAt: nowIso(),
};

type ConfirmTarget =
  | { kind: "subject"; item: Subject }
  | { kind: "folder"; item: StudyFolder }
  | { kind: "note"; item: Note }
  | { kind: "pdf"; item: PdfDocument }
  | null;

export function StudyWorkspace({ initialTab = "notes" }: { initialTab?: StudySubTab }) {
  const { focusMode, setFocusMode } = useFocusMode();

  const [repo, setRepo] = useState<Repository | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState<string | null>(null);
  const [folders, setFolders] = useState<StudyFolder[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [pdfs, setPdfs] = useState<PdfDocument[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activePdfId, setActivePdfId] = useState<string | null>(null);

  // Paneles laterales (escritorio + drawers móvil)
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [aiExpanded, setAiExpanded] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState<"none" | "left" | "right">("none");

  // Fase 5A & 5B · Pestaña activa + Flashcards FSRS + Exámenes
  const [subTab, setSubTab] = useState<StudySubTab>(initialTab);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [studyStats, setStudyStats] = useState<StudyStats>(EMPTY_STUDY_STATS);
  const [exams, setExams] = useState<Exam[]>([]);
  const [allNotes, setAllNotes] = useState<Note[]>([]);
  const [autoStartFlashcards, setAutoStartFlashcards] = useState(false);
  const [aiFlashcardsTarget, setAiFlashcardsTarget] = useState<
    { kind: "note"; note: Note } | { kind: "pdf"; pdf: PdfDocument } | null
  >(null);

  // Modales y estado auxiliar
  const [subjectModal, setSubjectModal] = useState<{ open: boolean; editing: Subject | null }>({
    open: false,
    editing: null,
  });
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [importingFolder, setImportingFolder] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [directReviewQueue, setDirectReviewQueue] = useState<{
    cards: Flashcard[];
    title: string;
    restored?: PersistedReviewSession | null;
  } | null>(null);
  const [aiPdfId, setAiPdfId] = useState<string | null>(null);
  const [revealFolderRequest, setRevealFolderRequest] = useState<{
    folderId: string;
    nonce: number;
  } | null>(null);
  const [selection, setSelection] = useState("");
  const editorRef = useRef<NoteEditorHandle>(null);
  const pdfViewerRef = useRef<PdfViewerHandle>(null);
  const emptyMdInputRef = useRef<HTMLInputElement>(null);
  const bootstrappedUserRef = useRef<string | null | undefined>(undefined);

  const {
    notePriorities,
    cardPriorities,
    setNotePriority,
    removeNotePriority,
    setCardPriority,
    removeCardPriority,
  } = useFlashcardPriorities();

  // Al salir del modo estudio, aseguramos desactivar focusMode
  useEffect(() => {
    return () => setFocusMode(false);
  }, [setFocusMode]);

  const loadSubjectData = useCallback(
    async (
      r: Repository,
      subjectId: string,
      preferredNoteId?: string | null,
      preferredPdfId?: string | null,
    ) => {
      const [folderList, noteList, pdfList] = await Promise.all([
        r.listFolders(subjectId).catch(() => [] as StudyFolder[]),
        r.listNotes(subjectId),
        r.listPdfs(subjectId),
      ]);
      setFolders(folderList);
      setNotes(noteList);
      setPdfs(pdfList);
      setActiveNoteId((prev) => {
        if (preferredNoteId && noteList.some((n) => n.id === preferredNoteId)) {
          return preferredNoteId;
        }
        return prev && noteList.some((n) => n.id === prev) ? prev : (noteList[0]?.id ?? null);
      });
      if (preferredPdfId && pdfList.some((p) => p.id === preferredPdfId)) {
        setActivePdfId(preferredPdfId);
        setAiPdfId(preferredPdfId);
      } else {
        setActivePdfId(null);
        setAiPdfId((prev) => (prev && pdfList.some((p) => p.id === prev) ? prev : null));
      }
      return { folderList, noteList, pdfList };
    },
    [],
  );

  const bootstrap = useCallback(
    async (activeRepo: Repository) => {
      setLoading(true);
      setBannerError(null);
      try {
        await ensureSeed(activeRepo);
        void pullUserSettingsFromCloud(activeRepo);
        const [list, allCards, statsData, examList, noteListAll] = await Promise.all([
          activeRepo.listSubjects(),
          activeRepo.listFlashcards().catch(() => [] as Flashcard[]),
          activeRepo.getStudyStats().catch(() => EMPTY_STUDY_STATS),
          activeRepo.listExams().catch(() => [] as Exam[]),
          activeRepo.listAllNotes().catch(() => [] as Note[]),
        ]);
        setSubjects(list);
        setFlashcards(allCards);
        setStudyStats(statsData);
        setExams(examList);
        setAllNotes(noteListAll);

        const params =
          typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
        const requestedTab = params?.get("tab");
        const requestedAutoStart = params?.get("autostart") === "1";
        const requestedSubject = params?.get("subject");
        const requestedNote = params?.get("note");
        const requestedPdf = params?.get("pdf");
        const requestedFolder = params?.get("folder");

        const savedStudy = readStoredState<PersistedStudyState>(STUDY_STATE_KEY);
        if (typeof savedStudy?.leftOpen === "boolean") setLeftOpen(savedStudy.leftOpen);
        if (typeof savedStudy?.rightOpen === "boolean") setRightOpen(savedStudy.rightOpen);

        if (requestedTab === "flashcards" || requestedTab === "exams" || requestedTab === "grades") {
          setSubTab(requestedTab);
        } else if (requestedAutoStart) {
          setSubTab("flashcards");
          setAutoStartFlashcards(true);
        } else if (initialTab === "notes" && savedStudy?.subTab) {
          setSubTab(savedStudy.subTab);
        }

        if (list.length > 0) {
          const hasExplicitSubject = Boolean(
            requestedSubject && list.some((s) => s.id === requestedSubject),
          );
          const targetSubject = hasExplicitSubject
            ? requestedSubject!
            : savedStudy?.subjectId && list.some((s) => s.id === savedStudy.subjectId)
              ? savedStudy.subjectId
              : list[0].id;

          const useSavedInsideSubject = !hasExplicitSubject && targetSubject === savedStudy?.subjectId;
          const preferredNote =
            requestedNote ?? (useSavedInsideSubject ? (savedStudy?.noteId ?? null) : null);
          const preferredPdf =
            requestedPdf ?? (useSavedInsideSubject ? (savedStudy?.pdfId ?? null) : null);

          setActiveSubjectId(targetSubject);
          const loaded = await loadSubjectData(
            activeRepo,
            targetSubject,
            preferredNote,
            preferredPdf,
          );
          if (
            !preferredPdf &&
            useSavedInsideSubject &&
            savedStudy?.aiPdfId &&
            loaded.pdfList.some((p) => p.id === savedStudy.aiPdfId)
          ) {
            setAiPdfId(savedStudy.aiPdfId);
          }

          const folderToReveal =
            requestedFolder ??
            (preferredNote
              ? loaded.noteList.find((n) => n.id === preferredNote)?.folderId
              : null) ??
            (preferredPdf
              ? loaded.pdfList.find((p) => p.id === preferredPdf)?.folderId
              : null) ??
            null;
          if (folderToReveal && loaded.folderList.some((f) => f.id === folderToReveal)) {
            setRevealFolderRequest({ folderId: folderToReveal, nonce: Date.now() });
          }
        } else {
          setActiveSubjectId(null);
          setNotes([]);
          setPdfs([]);
          setActiveNoteId(null);
          setActivePdfId(null);
        }

        if (
          initialTab === "notes" &&
          !requestedTab &&
          !requestedAutoStart &&
          !requestedNote &&
          !requestedPdf
        ) {
          const savedReview = readStoredState<PersistedReviewSession>(REVIEW_SESSION_KEY);
          if (savedReview?.source === "study" && savedReview.cardIds.length > 0) {
            const cardMap = new Map(allCards.map((c) => [c.id, c]));
            const restoredCards = savedReview.cardIds
              .map((id) => cardMap.get(id))
              .filter((c): c is Flashcard => Boolean(c));
            if (restoredCards.length > 0) {
              setDirectReviewQueue({
                cards: restoredCards,
                title: savedReview.deckTitle,
                restored: savedReview,
              });
              setFocusMode(true);
            }
          }
        }
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : "No se pudieron cargar los apuntes.");
      } finally {
        setLoading(false);
      }
    },
    [initialTab, loadSubjectData, setFocusMode],
  );

  // Inicialización del repositorio (Supabase con sesión o fallback local)
  useEffect(() => {
    let active = true;

    async function init() {
      let currentUserId: string | null = "local";
      if (isSupabaseConfigured()) {
        const sb = getSupabase();
        const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
        if (!data.session) {
          bootstrappedUserRef.current = null;
          if (active) {
            setNeedsAuth(true);
            setLoading(false);
          }
          return;
        }
        currentUserId = data.session.user.id;
      }
      bootstrappedUserRef.current = currentUserId;
      const r = await getRepository();
      if (!active) return;
      setRepo(r);
      await bootstrap(r);
    }

    void init();

    const sb = isSupabaseConfigured() ? getSupabase() : null;
    const sub = sb?.auth.onAuthStateChange(async (event, session) => {
      if (!active) return;
      if (event === "SIGNED_OUT") {
        bootstrappedUserRef.current = null;
        setNeedsAuth(true);
        return;
      }
      if (session) {
        if (bootstrappedUserRef.current === session.user.id) return;
        bootstrappedUserRef.current = session.user.id;
        setNeedsAuth(false);
        const r = await getRepository();
        if (!active) return;
        setRepo(r);
        await bootstrap(r);
      }
    });

    return () => {
      active = false;
      sub?.data.subscription.unsubscribe();
    };
  }, [bootstrap]);

  useEffect(() => {
    if (loading || needsAuth) return;
    const existing = readStoredState<PersistedStudyState>(STUDY_STATE_KEY);
    writeStoredState<PersistedStudyState>(STUDY_STATE_KEY, {
      subTab: initialTab === "notes" ? subTab : existing?.subTab,
      subjectId: activeSubjectId,
      noteId: activeNoteId,
      pdfId: activePdfId,
      aiPdfId,
      leftOpen,
      rightOpen,
    });
  }, [
    loading,
    needsAuth,
    initialTab,
    subTab,
    activeSubjectId,
    activeNoteId,
    activePdfId,
    aiPdfId,
    leftOpen,
    rightOpen,
  ]);

  // Navegación directa desde el buscador global de archivos (⌘K)
  useEffect(() => {
    if (!repo) return;

    const onOpenStudyFile = async (e: Event) => {
      const detail = (e as CustomEvent<OpenStudyFileDetail>).detail;
      if (!detail?.subjectId) return;

      setDirectReviewQueue(null);
      setFocusMode(false);
      setSubTab("notes");
      setSelection("");

      let currentFolders = folders;
      let currentNotes = notes;
      let currentPdfs = pdfs;

      if (detail.subjectId !== activeSubjectId) {
        setActiveSubjectId(detail.subjectId);
        const loaded = await loadSubjectData(
          repo,
          detail.subjectId,
          detail.noteId ?? null,
          detail.pdfId ?? null,
        );
        currentFolders = loaded.folderList;
        currentNotes = loaded.noteList;
        currentPdfs = loaded.pdfList;
      } else if (detail.noteId && currentNotes.some((n) => n.id === detail.noteId)) {
        setActiveNoteId(detail.noteId);
        setActivePdfId(null);
      } else if (detail.pdfId && currentPdfs.some((p) => p.id === detail.pdfId)) {
        setActivePdfId(detail.pdfId);
        setAiPdfId(detail.pdfId);
      }

      const targetFolderId =
        detail.folderId ??
        (detail.noteId ? currentNotes.find((n) => n.id === detail.noteId)?.folderId : null) ??
        (detail.pdfId ? currentPdfs.find((p) => p.id === detail.pdfId)?.folderId : null) ??
        null;

      if (targetFolderId && currentFolders.some((f) => f.id === targetFolderId)) {
        setRevealFolderRequest({ folderId: targetFolderId, nonce: Date.now() });
        setLeftOpen(true);
      }

      if (detail.folderId && !detail.noteId && !detail.pdfId) {
        setLeftOpen(true);
        setMobileDrawer("left");
      } else {
        setMobileDrawer("none");
      }
    };

    window.addEventListener(OPEN_STUDY_FILE_EVENT, onOpenStudyFile);
    return () => window.removeEventListener(OPEN_STUDY_FILE_EVENT, onOpenStudyFile);
  }, [repo, activeSubjectId, folders, notes, pdfs, loadSubjectData, setFocusMode]);

  async function useLocalFallback() {
    bootstrappedUserRef.current = "local";
    const local = new LocalRepository();
    setNeedsAuth(false);
    setRepo(local);
    await bootstrap(local);
  }

  // --- Handlers de Asignaturas -----------------------------------------------

  async function handleSelectSubject(subjectId: string) {
    if (!repo || subjectId === activeSubjectId) {
      setMobileDrawer("none");
      return;
    }
    setActiveSubjectId(subjectId);
    setActiveNoteId(null);
    setActivePdfId(null);
    setAiPdfId(null);
    await loadSubjectData(repo, subjectId);
    setMobileDrawer("none");
  }

  async function handleSaveSubject(input: SubjectInput) {
    if (!repo) return;
    if (subjectModal.editing) {
      const updated = await repo.updateSubject(subjectModal.editing.id, input);
      setSubjects((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } else {
      const created = await repo.createSubject(input);
      setSubjects((prev) => [...prev, created]);
      setActiveSubjectId(created.id);
      const firstNote = await repo.createNote(created.id, {
        title: `Apuntes de ${created.name}`,
        content: `# ${created.name}\n\nEmpieza a escribir tus apuntes aquí.\n`,
      });
      setNotes([firstNote]);
      setFolders([]);
      setPdfs([]);
      setActiveNoteId(firstNote.id);
      setActivePdfId(null);
    }
  }

  async function executeConfirmDelete() {
    if (!repo || !confirmTarget) return;
    const target = confirmTarget;
    setConfirmTarget(null);

    if (target.kind === "subject") {
      await repo.deleteSubject(target.item.id);
      const remaining = subjects.filter((s) => s.id !== target.item.id);
      setSubjects(remaining);
      setFlashcards((prev) => prev.filter((c) => c.subjectId !== target.item.id));
      setAllNotes((prev) => prev.filter((n) => n.subjectId !== target.item.id));
      if (activeSubjectId === target.item.id) {
        const nextId = remaining[0]?.id ?? null;
        setActiveSubjectId(nextId);
        if (nextId) {
          await loadSubjectData(repo, nextId);
        } else {
          setFolders([]);
          setNotes([]);
          setPdfs([]);
          setActiveNoteId(null);
          setActivePdfId(null);
        }
      }
      return;
    }

    if (target.kind === "folder") {
      await repo.deleteFolder(target.item.id);
      if (activeSubjectId) {
        await loadSubjectData(repo, activeSubjectId, activeNoteId);
      }
      return;
    }

    if (target.kind === "note") {
      await repo.deleteNote(target.item.id);
      removeNotePriority(target.item.id);
      const remaining = notes.filter((n) => n.id !== target.item.id);
      setNotes(remaining);
      setAllNotes((prev) => prev.filter((n) => n.id !== target.item.id));
      setFlashcards((prev) => prev.filter((c) => c.noteId !== target.item.id));
      if (activeNoteId === target.item.id) {
        setActiveNoteId(remaining[0]?.id ?? null);
      }
      return;
    }

    if (target.kind === "pdf") {
      await repo.deletePdf(target.item);
      void repo.deletePdfAnnotations(target.item.id).catch(() => undefined);
      setPdfs((prev) => prev.filter((p) => p.id !== target.item.id));
      if (activePdfId === target.item.id) setActivePdfId(null);
      if (aiPdfId === target.item.id) setAiPdfId(null);
    }
  }

  // --- Handlers de Apuntes ---------------------------------------------------

  async function handleCreateNote(folderId: string | null = null) {
    if (!repo || !activeSubjectId) return;
    const created = await repo.createNote(activeSubjectId, {
      title: "Nuevo apunte",
      content: "# Nuevo apunte\n\n",
      folderId,
    });
    setNotes((prev) => [created, ...prev]);
    setAllNotes((prev) => [created, ...prev]);
    setActiveNoteId(created.id);
    setActivePdfId(null);
    setMobileDrawer("none");
  }

  async function handleCreateWordDoc(folderId: string | null = null) {
    if (!repo || !activeSubjectId) return;
    const created = await repo.createNote(activeSubjectId, {
      title: "Nuevo documento",
      content: "# Nuevo documento\n\n",
      folderId,
    });
    setNoteEditorModePref(created.id, "visual");
    setNotes((prev) => [created, ...prev]);
    setAllNotes((prev) => [created, ...prev]);
    setActiveNoteId(created.id);
    setActivePdfId(null);
    setMobileDrawer("none");
  }

  // --- Handlers de Carpetas e Importación ------------------------------------

  async function handleCreateFolder(name: string, parentId: string | null) {
    if (!repo || !activeSubjectId) return;
    const created = await repo.createFolder(activeSubjectId, { name, parentId });
    setFolders((prev) => [...prev, created]);
  }

  async function handleRenameFolder(folder: StudyFolder, newName: string) {
    if (!repo) return;
    const updated = await repo.updateFolder(folder.id, { name: newName });
    setFolders((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
  }

  async function handleMoveNoteToFolder(noteId: string, folderId: string | null) {
    if (!repo) return;
    const updated = await repo.updateNote(noteId, { folderId });
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    setAllNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
  }

  async function handleMovePdfToFolder(pdfId: string, folderId: string | null) {
    if (!repo) return;
    const updated = await repo.updatePdf(pdfId, { folderId });
    setPdfs((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }

  async function handleImportFolder(entries: ImportedFileEntry[], targetParentId: string | null) {
    if (!repo || !activeSubjectId || entries.length === 0) return;

    const classified = entries.map(classifyImportedEntry);
    const importables = classified.filter((c) => c.kind !== "skipped");
    if (importables.length === 0) {
      setBannerError("No se encontraron archivos Word (.docx), texto (.txt, .rtf), .md o .pdf compatibles.");
      return;
    }

    setBannerError(null);
    setImportingFolder(`Importando 0/${importables.length}…`);

    try {
      const folderCache = new Map<string, StudyFolder>();
      for (const f of folders) {
        folderCache.set(`${f.parentId ?? "root"}::${f.name.toLowerCase()}`, f);
      }

      const createdFolders: StudyFolder[] = [];
      const ensureFolderPath = async (segments: string[]): Promise<string | null> => {
        let parentId: string | null = targetParentId;
        for (const seg of segments) {
          const clean = seg.trim();
          if (!clean) continue;
          const key = `${parentId ?? "root"}::${clean.toLowerCase()}`,
            existing = folderCache.get(key);
          if (!existing) {
            const created = await repo.createFolder(activeSubjectId, { name: clean, parentId });
            folderCache.set(key, created);
            createdFolders.push(created);
            parentId = created.id;
          } else {
            parentId = existing.id;
          }
        }
        return parentId;
      };

      const createdNotes: Note[] = [];
      const createdPdfs: PdfDocument[] = [];
      let done = 0;

      for (const item of importables) {
        done += 1;
        setImportingFolder(`Importando ${done}/${importables.length}…`);
        const folderId = await ensureFolderPath(item.folderSegments);

        if (item.kind === "note") {
          const parsedDoc = await parseWordOrTextFile(item.file);
          const note = await repo.createNote(activeSubjectId, {
            title: parsedDoc.title || item.title,
            content: parsedDoc.markdown,
            folderId,
          });
          if (
            parsedDoc.format === "docx" ||
            parsedDoc.format === "rtf" ||
            parsedDoc.format === "txt" ||
            parsedDoc.format === "html"
          ) {
            setNoteEditorModePref(note.id, "visual");
          }
          createdNotes.push(note);
          try {
            const parsed = parseRemNoteMarkdown(note.content, note.id);
            if (parsed.length > 0) {
              await repo.syncNoteFlashcards(note.id, activeSubjectId, parsed);
            }
          } catch {
            // No interrumpir importación
          }
        } else if (item.kind === "pdf") {
          const pdf = await repo.uploadPdf(activeSubjectId, item.file, folderId);
          createdPdfs.push(pdf);
        }
      }

      if (createdFolders.length > 0) {
        setFolders((prev) => [...prev, ...createdFolders]);
      }
      if (createdNotes.length > 0) {
        setNotes((prev) => [...createdNotes, ...prev]);
        setAllNotes((prev) => [...createdNotes, ...prev]);
        setActiveNoteId(createdNotes[0].id);
        setActivePdfId(null);
      }
      if (createdPdfs.length > 0) {
        setPdfs((prev) => [...createdPdfs, ...prev]);
        if (createdNotes.length === 0) {
          setActivePdfId(createdPdfs[0].id);
          setAiPdfId(createdPdfs[0].id);
        }
      }
      if (createdNotes.length > 0 || createdPdfs.length > 0) {
        setMobileDrawer("none");
      }
      await refreshFlashcards(repo);
      const parts = [
        createdNotes.length > 0
          ? `${createdNotes.length} ${createdNotes.length === 1 ? "apunte" : "apuntes"}`
          : "",
        createdPdfs.length > 0
          ? `${createdPdfs.length} ${createdPdfs.length === 1 ? "PDF" : "PDFs"}`
          : "",
        createdFolders.length > 0
          ? `${createdFolders.length} ${createdFolders.length === 1 ? "carpeta" : "carpetas"}`
          : "",
      ].filter(Boolean);
      if (parts.length > 0) {
        setImportNotice(`Importado: ${parts.join(", ")}.`);
        window.setTimeout(() => setImportNotice(null), 5000);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Error al importar la carpeta.");
    } finally {
      setImportingFolder(null);
    }
  }

  const refreshFlashcards = useCallback(async (activeRepo: Repository) => {
    try {
      const all = await activeRepo.listFlashcards();
      setFlashcards(all);
    } catch {
      // Silencioso para no interrumpir la escritura
    }
  }, []);

  const handleSaveNote = useCallback(
    async (noteId: string, patch: { title: string; content: string }) => {
      if (!repo) return;
      const updated = await repo.updateNote(noteId, patch);
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      setAllNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      // Sincronización automática Apunte ↔ Flashcards RemNote (conservando historial FSRS)
      try {
        const parsed = parseRemNoteMarkdown(updated.content, updated.id);
        await repo.syncNoteFlashcards(updated.id, updated.subjectId, parsed);
        await refreshFlashcards(repo);
      } catch {
        // No bloquear el autoguardado si la tabla aún no fue migrada en Supabase
      }
    },
    [repo, refreshFlashcards],
  );

  // --- Handlers de Flashcards (Fase 5A) --------------------------------------

  const handleCreateFlashcard = useCallback(
    async (input: FlashcardInput) => {
      if (!repo) return;
      const created = await repo.createFlashcard(input);
      if (input.priority && input.priority !== "none") {
        setCardPriority(created.id, input.priority);
      }
      setFlashcards((prev) => [...prev, created]);
    },
    [repo, setCardPriority],
  );

  const handleCreateManyFlashcards = useCallback(
    async (inputs: FlashcardInput[]) => {
      if (!repo || inputs.length === 0) return;
      const created: Flashcard[] = [];
      for (const item of inputs) {
        const card = await repo.createFlashcard(item);
        if (item.priority && item.priority !== "none") {
          setCardPriority(card.id, item.priority);
        }
        created.push(card);
      }
      setFlashcards((prev) => [...prev, ...created]);
    },
    [repo, setCardPriority],
  );

  const handleUpdateFlashcard = useCallback(
    async (id: string, patch: FlashcardPatch): Promise<Flashcard> => {
      if (!repo) throw new Error("Repositorio no disponible.");
      const { priority, ...repoPatch } = patch;
      if (priority !== undefined) {
        setCardPriority(id, priority);
      }
      const updated = await repo.updateFlashcard(id, repoPatch);
      setFlashcards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      return updated;
    },
    [repo, setCardPriority],
  );

  const handleDeleteFlashcard = useCallback(
    async (id: string) => {
      if (!repo) return;
      await repo.deleteFlashcard(id);
      removeCardPriority(id);
      setFlashcards((prev) => prev.filter((c) => c.id !== id));
    },
    [repo, removeCardPriority],
  );

  const handleRateFlashcard = useCallback(
    async (id: string, rating: FlashcardRating) => {
      if (!repo) throw new Error("Repositorio no disponible.");
      const targetCard = flashcards.find((c) => c.id === id);
      const desiredRetention = targetCard
        ? getRetentionForPriority(
            getEffectiveCardPriority(targetCard, notePriorities, cardPriorities),
          )
        : undefined;
      const res = await repo.reviewFlashcard(id, rating, desiredRetention);
      setFlashcards((prev) => prev.map((c) => (c.id === res.card.id ? res.card : c)));
      setStudyStats(res.stats);
      return { card: res.card, stats: res.stats };
    },
    [repo, flashcards, notePriorities, cardPriorities],
  );

  const handleOpenNoteFromFlashcard = useCallback(
    async (subjectId: string, noteId: string) => {
      if (!repo) return;
      setSubTab("notes");
      setActivePdfId(null);
      if (subjectId !== activeSubjectId) {
        setActiveSubjectId(subjectId);
        await loadSubjectData(repo, subjectId, noteId);
      } else {
        setActiveNoteId(noteId);
      }
    },
    [repo, activeSubjectId, loadSubjectData],
  );

  const dueFlashcardsCount = useMemo(
    () => flashcards.filter((c) => isCardDue(c)).length,
    [flashcards],
  );

  // --- Handlers de Exámenes (Fase 5B) ----------------------------------------

  const handleCreateExam = useCallback(
    async (input: ExamInput): Promise<Exam> => {
      if (!repo) throw new Error("Repositorio no disponible.");
      const created = await repo.createExam(input);
      setExams((prev) =>
        [...prev, created].sort((a, b) => a.examDate.localeCompare(b.examDate)),
      );
      return created;
    },
    [repo],
  );

  const handleUpdateExam = useCallback(
    async (id: string, patch: ExamPatch): Promise<Exam> => {
      if (!repo) throw new Error("Repositorio no disponible.");
      const updated = await repo.updateExam(id, patch);
      setExams((prev) =>
        prev
          .map((e) => (e.id === updated.id ? updated : e))
          .sort((a, b) => a.examDate.localeCompare(b.examDate)),
      );
      return updated;
    },
    [repo],
  );

  const handleDeleteExam = useCallback(
    async (id: string): Promise<void> => {
      if (!repo) return;
      await repo.deleteExam(id);
      setExams((prev) => prev.filter((e) => e.id !== id));
    },
    [repo],
  );

  const handleCreateNoteWithFlashcards = useCallback(
    async (params: { title: string; content: string; folderId?: string | null }) => {
      if (!repo || !activeSubjectId) return;
      const created = await repo.createNote(activeSubjectId, {
        title: params.title,
        content: params.content,
        folderId: params.folderId ?? null,
      });
      setNotes((prev) => [created, ...prev]);
      setAllNotes((prev) => [created, ...prev]);
      try {
        const parsed = parseRemNoteMarkdown(created.content, created.id);
        await repo.syncNoteFlashcards(created.id, activeSubjectId, parsed);
        await refreshFlashcards(repo);
      } catch {
        // No bloquear si la sincronización falla
      }
      setActiveNoteId(created.id);
      setActivePdfId(null);
      setMobileDrawer("none");
    },
    [repo, activeSubjectId, refreshFlashcards],
  );

  const handleAppendToNote = useCallback((markdown: string) => {
    editorRef.current?.appendMarkdown(markdown);
  }, []);

  const handleExecuteStudyAction = useCallback(
    async (action: ClientAIAction): Promise<ExecutedActionResult> => {
      if (!repo) throw new Error("Repositorio no disponible.");

      if (action.kind === "study.create_subject") {
        const p = action.payload;
        const created = await repo.createSubject({
          name: p.name,
          color: p.color || "#0A84FF",
          icon: p.icon || "book-open",
        });
        setSubjects((prev) => [...prev, created]);
        setActiveSubjectId(created.id);

        let createdNote: Note | null = null;
        if (p.initialNoteTitle || p.initialNoteContent) {
          createdNote = await repo.createNote(created.id, {
            title: p.initialNoteTitle || `Apuntes de ${created.name}`,
            content: p.initialNoteContent || `# ${created.name}\n\n`,
          });
          setNotes([createdNote]);
          setActiveNoteId(createdNote.id);
        } else {
          setNotes([]);
          setActiveNoteId(null);
        }
        setPdfs([]);
        setActivePdfId(null);

        return {
          detail: `Asignatura "${created.name}" creada`,
          undo: async () => {
            await repo.deleteSubject(created.id);
            setSubjects((prev) => prev.filter((s) => s.id !== created.id));
            if (activeSubjectId && activeSubjectId !== created.id) {
              setActiveSubjectId(activeSubjectId);
              await loadSubjectData(repo, activeSubjectId);
            }
          },
        };
      }

      if (action.kind === "study.rename_subject") {
        const p = action.payload;
        const needle = p.subjectIdOrName.toLowerCase();
        const target =
          subjects.find((s) => s.id === p.subjectIdOrName) ??
          subjects.find((s) => s.name.toLowerCase() === needle) ??
          subjects.find((s) => s.name.toLowerCase().includes(needle));
        if (!target) throw new Error(`No se encontró la asignatura "${p.subjectIdOrName}".`);

        const prevSnap = { name: target.name, color: target.color, icon: target.icon };
        const updated = await repo.updateSubject(target.id, {
          name: p.newName,
          ...(p.color ? { color: p.color } : {}),
          ...(p.icon ? { icon: p.icon } : {}),
        });
        setSubjects((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        return {
          detail: `Asignatura renombrada a "${updated.name}"`,
          undo: async () => {
            const restored = await repo.updateSubject(target.id, prevSnap);
            setSubjects((prev) => prev.map((s) => (s.id === restored.id ? restored : s)));
          },
        };
      }

      if (action.kind === "study.create_note") {
        const p = action.payload;
        let targetSubjectId = activeSubjectId;
        if (p.subjectIdOrName) {
          const needle = p.subjectIdOrName.toLowerCase();
          const match =
            subjects.find((s) => s.id === p.subjectIdOrName) ??
            subjects.find((s) => s.name.toLowerCase() === needle) ??
            subjects.find((s) => s.name.toLowerCase().includes(needle));
          if (match) targetSubjectId = match.id;
        }
        if (!targetSubjectId) throw new Error("No hay asignatura activa para crear el apunte.");

        const created = await repo.createNote(targetSubjectId, {
          title: p.title,
          content: p.content,
        });
        if (targetSubjectId !== activeSubjectId) {
          setActiveSubjectId(targetSubjectId);
          await loadSubjectData(repo, targetSubjectId);
        } else {
          setNotes((prev) => [created, ...prev]);
        }
        setActiveNoteId(created.id);
        setActivePdfId(null);

        return {
          detail: `Apunte "${created.title}" creado`,
          undo: async () => {
            await repo.deleteNote(created.id);
            setNotes((prev) => prev.filter((n) => n.id !== created.id));
            setActiveNoteId((curr) => (curr === created.id ? null : curr));
          },
        };
      }

      if (action.kind === "study.update_active_note") {
        const current = notes.find((n) => n.id === activeNoteId);
        if (!current) throw new Error("No hay ningún apunte abierto para modificar.");

        const p = action.payload;
        const prevSnap = { title: current.title, content: current.content };
        const nextTitle = p.title ?? current.title;
        const nextContent =
          p.mode === "append"
            ? `${current.content}${current.content.endsWith("\n") ? "\n" : "\n\n"}${p.content}`
            : p.content;

        if (editorRef.current && !activePdfId) {
          editorRef.current.applyExternalUpdate({ title: nextTitle, content: nextContent });
        } else {
          const updated = await repo.updateNote(current.id, {
            title: nextTitle,
            content: nextContent,
          });
          setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        }

        return {
          detail: `Apunte "${nextTitle}" actualizado`,
          undo: async () => {
            if (editorRef.current && activeNoteId === current.id && !activePdfId) {
              editorRef.current.applyExternalUpdate(prevSnap);
            } else {
              const restored = await repo.updateNote(current.id, prevSnap);
              setNotes((prev) => prev.map((n) => (n.id === restored.id ? restored : n)));
            }
          },
        };
      }

      if (action.kind === "study.delete_note") {
        const needle = action.payload.noteIdOrTitle.toLowerCase();
        const target =
          notes.find((n) => n.id === action.payload.noteIdOrTitle) ??
          notes.find((n) => n.title.toLowerCase() === needle) ??
          notes.find((n) => n.title.toLowerCase().includes(needle));
        if (!target) throw new Error(`No se encontró el apunte "${action.payload.noteIdOrTitle}".`);

        await repo.deleteNote(target.id);
        const remaining = notes.filter((n) => n.id !== target.id);
        setNotes(remaining);
        if (activeNoteId === target.id) setActiveNoteId(remaining[0]?.id ?? null);
        return { detail: `Apunte "${target.title}" eliminado` };
      }

      if (action.kind === "study.delete_subject") {
        const needle = action.payload.subjectIdOrName.toLowerCase();
        const target =
          subjects.find((s) => s.id === action.payload.subjectIdOrName) ??
          subjects.find((s) => s.name.toLowerCase() === needle) ??
          subjects.find((s) => s.name.toLowerCase().includes(needle));
        if (!target) {
          throw new Error(`No se encontró la asignatura "${action.payload.subjectIdOrName}".`);
        }

        await repo.deleteSubject(target.id);
        const remaining = subjects.filter((s) => s.id !== target.id);
        setSubjects(remaining);
        if (activeSubjectId === target.id) {
          const nextId = remaining[0]?.id ?? null;
          setActiveSubjectId(nextId);
          if (nextId) await loadSubjectData(repo, nextId);
          else {
            setNotes([]);
            setPdfs([]);
            setActiveNoteId(null);
            setActivePdfId(null);
          }
        }
        return { detail: `Asignatura "${target.name}" eliminada` };
      }

      if (
        action.kind === "study.pdf_add_annotations" ||
        action.kind === "study.pdf_update_annotations" ||
        action.kind === "study.pdf_replace_annotations" ||
        action.kind === "study.pdf_delete_annotations"
      ) {
        const targetPdfId = action.payload.pdfId || aiPdfId || activePdfId;
        if (!targetPdfId) {
          throw new Error("No hay ningún PDF seleccionado para editar sus anotaciones.");
        }

        if (pdfViewerRef.current && pdfViewerRef.current.getPdfId() === targetPdfId) {
          return pdfViewerRef.current.applyAiAnnotationAction(action);
        }

        const doc =
          (await repo.getPdfAnnotations(targetPdfId).catch(() => null)) ??
          (await loadPdfAnnotations(targetPdfId));
        const prevPages = doc.pages;
        const res = mutatePdfAnnotationsPages(prevPages, action);
        if (!res.changed) return { detail: res.detail };
        await repo.savePdfAnnotations(targetPdfId, {
          ...doc,
          pages: res.nextPages,
          updatedAt: nowIso(),
        });
        return {
          detail: res.detail,
          undo: async () => {
            const latest =
              (await repo.getPdfAnnotations(targetPdfId).catch(() => null)) ??
              (await loadPdfAnnotations(targetPdfId));
            await repo.savePdfAnnotations(targetPdfId, {
              ...latest,
              pages: prevPages,
              updatedAt: nowIso(),
            });
          },
        };
      }

      if (action.kind === "study.record_grade" || action.kind === "study.update_pau_goal") {
        return applyGradeAIAction(action);
      }

      throw new Error("Acción de estudio no soportada.");
    },
    [repo, subjects, notes, activeSubjectId, activeNoteId, activePdfId, aiPdfId, loadSubjectData],
  );

  const getActivePdfVisualContext = useCallback(async () => {
    const viewer = pdfViewerRef.current;
    if (!viewer || !activePdfId || aiPdfId !== activePdfId) return null;
    if (viewer.getPdfId() !== activePdfId) return null;
    const annotationsContext = viewer.getAnnotationsContext();
    const pageImage = await viewer.captureCurrentPageImage();
    return { annotationsContext, pageImage };
  }, [activePdfId, aiPdfId]);

  // --- Handlers de PDFs ------------------------------------------------------

  async function handleUploadPdfs(fileList: FileList | File[], folderId: string | null = null) {
    if (!repo || !activeSubjectId) return;
    const files = Array.from(fileList);
    if (!files.length) return;
    setUploadingPdf(true);
    setBannerError(null);
    try {
      const uploaded: PdfDocument[] = [];
      for (const file of files) {
        uploaded.push(await repo.uploadPdf(activeSubjectId, file, folderId));
      }
      setPdfs((prev) => [...uploaded, ...prev]);
      if (uploaded[0]) {
        setActivePdfId(uploaded[0].id);
        setAiPdfId(uploaded[0].id);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Error al subir PDF.");
    } finally {
      setUploadingPdf(false);
    }
  }

  function handleAskAiAboutPdf(pdf: PdfDocument) {
    setAiPdfId(pdf.id);
    setRightOpen(true);
    setMobileDrawer("right");
  }

  const activeSubject = subjects.find((s) => s.id === activeSubjectId) ?? null;
  const activeNote = notes.find((n) => n.id === activeNoteId) ?? null;
  const activePdf = pdfs.find((p) => p.id === activePdfId) ?? null;

  // Pantalla de acceso opcional cuando Supabase está configurado sin sesión
  if (needsAuth) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-base">
        <div className="max-w-md w-full rounded-2xl bg-surface border border-white/[0.08] p-6 space-y-4 text-center">
          <div className="w-11 h-11 rounded-2xl bg-accent/15 text-accent flex items-center justify-center mx-auto">
            <Cloud className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-semibold text-label">Conecta tu cuenta de Supabase</h1>
          <p className="text-[13.5px] text-label-2 leading-relaxed">
            Inicia sesión para sincronizar tus apuntes, flashcards y PDFs entre dispositivos, o
            trabaja en modo local sin cuenta.
          </p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => dispatchOpenStorageModal()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2.5 text-[13.5px] font-medium text-white transition-colors"
            >
              <Cloud className="w-4 h-4" />
              <span>Iniciar sesión en Supabase</span>
            </button>
            <button
              type="button"
              onClick={useLocalFallback}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-4 py-2.5 text-[13.5px] font-medium text-label transition-colors"
            >
              <HardDrive className="w-4 h-4 text-label-2" />
              <span>Usar almacenamiento local ahora</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !repo) {
    return (
      <div className="flex-1 flex items-center justify-center bg-base text-label-2 gap-2.5 text-[13.5px]">
        <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
        <span>Abriendo Modo Estudio…</span>
      </div>
    );
  }

  const sidebarNode = (
    <SubjectSidebar
      subjects={subjects}
      activeSubjectId={activeSubjectId}
      folders={folders}
      notes={notes}
      pdfs={pdfs}
      notePriorities={notePriorities}
      activeNoteId={activeNoteId}
      activePdfId={activePdfId}
      uploadingPdf={uploadingPdf}
      importingFolder={importingFolder}
      revealFolderRequest={revealFolderRequest}
      onSelectSubject={(id) => void handleSelectSubject(id)}
      onCreateSubject={() => setSubjectModal({ open: true, editing: null })}
      onEditSubject={(s) => setSubjectModal({ open: true, editing: s })}
      onDeleteSubject={(s) => setConfirmTarget({ kind: "subject", item: s })}
      onCreateFolder={handleCreateFolder}
      onRenameFolder={handleRenameFolder}
      onDeleteFolder={(f) => setConfirmTarget({ kind: "folder", item: f })}
      onImportFolder={handleImportFolder}
      onSelectNote={(id) => {
        setActiveNoteId(id);
        setActivePdfId(null);
        setSelection("");
        setMobileDrawer("none");
      }}
      onCreateNote={(folderId) => void handleCreateNote(folderId ?? null)}
      onCreateWordDoc={(folderId) => void handleCreateWordDoc(folderId ?? null)}
      onDeleteNote={(n) => setConfirmTarget({ kind: "note", item: n })}
      onSelectPdf={(id) => {
        setActivePdfId(id);
        setAiPdfId(id);
        setMobileDrawer("none");
      }}
      onUploadPdfs={(files, folderId) => void handleUploadPdfs(files, folderId ?? null)}
      onDeletePdf={(p) => setConfirmTarget({ kind: "pdf", item: p })}
      onAskAiAboutPdf={handleAskAiAboutPdf}
      onMoveNoteToFolder={(noteId, folderId) => void handleMoveNoteToFolder(noteId, folderId)}
      onMovePdfToFolder={(pdfId, folderId) => void handleMovePdfToFolder(pdfId, folderId)}
    />
  );

  const aiPanelNode = (
    <AIPanel
      repo={repo}
      subjectName={activeSubject?.name}
      catalog={{
        subjects: subjects.map((s) => ({ id: s.id, name: s.name })),
        notes: notes.map((n) => ({ id: n.id, title: n.title })),
      }}
      note={activeNote}
      pdfs={pdfs}
      selectedPdfId={aiPdfId}
      onSelectPdfId={setAiPdfId}
      hasActivePdfVisual={Boolean(activePdfId && aiPdfId === activePdfId)}
      getActivePdfVisualContext={getActivePdfVisualContext}
      selection={selection}
      onClearSelection={() => setSelection("")}
      onAppendToNote={handleAppendToNote}
      onExecuteAction={handleExecuteStudyAction}
      expanded={aiExpanded}
      onToggleExpand={() => setAiExpanded((v) => !v)}
      onClose={() => {
        setAiExpanded(false);
        setRightOpen(false);
        setMobileDrawer("none");
      }}
    />
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
      {/* Barra superior compacta del Modo Estudio (oculta en Modo Enfoque) */}
      {!focusMode && (
        <div className="min-h-11 shrink-0 flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3 py-1.5 border-b border-white/[0.06] bg-canvas/80">
          <div className="flex items-center gap-2 min-w-0">
            {subTab === "notes" && (
              <>
                {/* Botón drawer móvil / toggle panel izquierdo escritorio */}
                <button
                  type="button"
                  onClick={() => setLeftOpen((v) => !v)}
                  title={leftOpen ? "Ocultar asignaturas" : "Mostrar asignaturas"}
                  className="hidden md:inline-flex items-center justify-center rounded-lg p-1.5 text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                >
                  <PanelLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setMobileDrawer("left")}
                  className="md:hidden inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label"
                >
                  <PanelLeft className="w-3.5 h-3.5 text-accent" />
                  <span>Asignaturas</span>
                </button>
              </>
            )}

            {activeSubject && (
              <div className="hidden sm:flex items-center gap-2 min-w-0 pl-1">
                <span
                  className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: `${activeSubject.color}22`,
                    color: activeSubject.color,
                  }}
                >
                  <SubjectIcon icon={activeSubject.icon} className="w-3 h-3" />
                </span>
                <span className="text-[13px] font-medium text-label truncate max-w-[160px]">
                  {activeSubject.name}
                </span>
              </div>
            )}
          </div>

          {/* Segmented Control estilo Apple (sub-modos de Estudio) */}
          <div
            role="tablist"
            aria-label="Secciones de Modo Estudio"
            className="inline-flex items-center rounded-xl bg-surface p-0.5 border border-white/[0.08] overflow-x-auto no-scrollbar max-w-full"
          >
            {(
              [
                { id: "notes", label: "Apuntes y PDFs", shortLabel: "Apuntes", Icon: StickyNote },
                { id: "flashcards", label: "Flashcards", shortLabel: "Flashcards", Icon: Layers },
                { id: "exams", label: "Exámenes y PAU", shortLabel: "Exámenes", Icon: FileCheck2 },
                { id: "grades", label: "Notas y PAU", shortLabel: "Notas", Icon: Award },
              ] as const
            ).map(({ id, label, shortLabel, Icon }) => {
              const active = subTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSubTab(id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1 text-[12px] font-medium transition-all shrink-0",
                    active
                      ? "bg-elevated-2 text-label shadow-sm"
                      : "text-label-2 hover:text-label",
                  )}
                >
                  <Icon className={cn("w-3.5 h-3.5", active ? "text-accent" : "text-label-3")} />
                  <span className="hidden sm:inline">{label}</span>
                  <span className="sm:hidden">{shortLabel}</span>
                  {id === "flashcards" && dueFlashcardsCount > 0 && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.2 text-[10.5px] font-semibold tabular-nums",
                        active ? "bg-accent text-white" : "bg-accent/20 text-accent",
                      )}
                    >
                      {dueFlashcardsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {bannerError && (
              <span className="hidden sm:inline text-[12px] text-sys-red truncate max-w-xs">
                {bannerError}
              </span>
            )}
            {importNotice && !bannerError && (
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-sys-green/12 border border-sys-green/25 px-2.5 py-0.5 text-[11.5px] text-sys-green truncate max-w-xs">
                <span>{importNotice}</span>
                <button
                  type="button"
                  onClick={() => setImportNotice(null)}
                  className="hover:opacity-75"
                  aria-label="Cerrar aviso"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {subTab === "notes" && (
              <>
                <button
                  type="button"
                  onClick={() => setRightOpen((v) => !v)}
                  className={cn(
                    "hidden md:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium border transition-colors",
                    rightOpen
                      ? "bg-white/[0.08] border-white/[0.12] text-label"
                      : "bg-surface border-white/[0.07] text-label-2 hover:text-label",
                  )}
                >
                  <PanelRight className="w-3.5 h-3.5 text-label-2" />
                  <span>Consulta</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMobileDrawer("right")}
                  className="md:hidden inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label"
                >
                  <PanelRight className="w-3.5 h-3.5 text-label-2" />
                  <span>Consulta</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Contenido según la pestaña del Segmented Control */}
      {directReviewQueue ? (
        <ReviewSession
          repo={repo}
          initialQueue={directReviewQueue.cards}
          subjects={subjects}
          deckTitle={directReviewQueue.title}
          stats={studyStats}
          notePriorities={notePriorities}
          cardPriorities={cardPriorities}
          onRate={handleRateFlashcard}
          onUpdateCard={handleUpdateFlashcard}
          onOpenNote={(subjId, noteId) => {
            removeStoredState(REVIEW_SESSION_KEY);
            setDirectReviewQueue(null);
            setFocusMode(false);
            void handleOpenNoteFromFlashcard(subjId, noteId);
          }}
          onExit={() => {
            removeStoredState(REVIEW_SESSION_KEY);
            setDirectReviewQueue(null);
            setFocusMode(false);
          }}
          reviewSource="study"
          restoredReview={directReviewQueue.restored}
        />
      ) : subTab === "flashcards" ? (
        <FlashcardsWorkspace
          repo={repo}
          subjects={subjects}
          activeSubjectId={activeSubjectId}
          flashcards={flashcards}
          stats={studyStats}
          notePriorities={notePriorities}
          cardPriorities={cardPriorities}
          onChangeCardPriority={setCardPriority}
          autoStartDue={autoStartFlashcards}
          onAutoStartConsumed={() => setAutoStartFlashcards(false)}
          onCreateFlashcard={handleCreateFlashcard}
          onCreateManyFlashcards={handleCreateManyFlashcards}
          onUpdateFlashcard={handleUpdateFlashcard}
          onDeleteFlashcard={handleDeleteFlashcard}
          onRateFlashcard={handleRateFlashcard}
          onOpenNote={(subjId, noteId) => void handleOpenNoteFromFlashcard(subjId, noteId)}
          onReviewModeChange={(active) => setFocusMode(active)}
        />
      ) : subTab === "grades" ? (
        <GradesWorkspace studySubjects={subjects} />
      ) : subTab === "exams" ? (
        <ExamsWorkspace
          repo={repo}
          subjects={subjects}
          activeSubjectId={activeSubjectId}
          allNotes={allNotes}
          flashcards={flashcards}
          exams={exams}
          stats={studyStats}
          onCreateExam={handleCreateExam}
          onUpdateExam={handleUpdateExam}
          onDeleteExam={handleDeleteExam}
          onRateFlashcard={handleRateFlashcard}
          onUpdateFlashcard={handleUpdateFlashcard}
          onOpenNote={(subjId, noteId) => void handleOpenNoteFromFlashcard(subjId, noteId)}
          onReviewModeChange={(active) => setFocusMode(active)}
        />
      ) : (
        /* Espacio de trabajo de 3 columnas (Apuntes y PDFs) */
        <div className="flex-1 min-h-0 flex relative overflow-hidden">
          {/* Panel izquierdo (escritorio) */}
          {!focusMode && leftOpen && (
            <ResizableAside
              side="left"
              storageKey="pos:width:study-sidebar"
              defaultWidth={264}
              minWidth={200}
              maxWidth={480}
              ariaLabel="Redimensionar panel de asignaturas"
            >
              {sidebarNode}
            </ResizableAside>
          )}

          {/* Lienzo central: PDF o Editor de Apuntes */}
          <section className="flex-1 min-w-0 h-full min-h-0 flex flex-col">
            {activePdf ? (
              <PdfViewer
                ref={pdfViewerRef}
                repo={repo}
                pdf={activePdf}
                onClose={() => setActivePdfId(null)}
                onAskAi={handleAskAiAboutPdf}
                onEditWithAi={handleAskAiAboutPdf}
                onGenerateFlashcards={(pdf) => setAiFlashcardsTarget({ kind: "pdf", pdf })}
              />
            ) : activeNote ? (
              <NoteEditor
                key={activeNote.id}
                ref={editorRef}
                note={activeNote}
                focusMode={focusMode}
                onToggleFocus={() => setFocusMode(!focusMode)}
                onSave={handleSaveNote}
                onSelectionChange={setSelection}
                flashcardPriority={notePriorities[activeNote.id] ?? "none"}
                onChangeFlashcardPriority={(priority) => setNotePriority(activeNote.id, priority)}
                onOpenFlashcards={() => setSubTab("flashcards")}
                onReviewNoteFlashcards={async (noteId, noteTitle) => {
                  const latestCards = repo ? await repo.listFlashcards().catch(() => flashcards) : flashcards;
                  setFlashcards(latestCards);
                  const noteCards = sortCardsByPriority(
                    latestCards.filter((c) => c.noteId === noteId),
                    notePriorities,
                    cardPriorities,
                  );
                  if (noteCards.length > 0) {
                    setDirectReviewQueue({
                      cards: noteCards,
                      title: `Apunte: ${noteTitle || "Sin título"}`,
                    });
                    setFocusMode(true);
                  }
                }}
                onGenerateAiFlashcards={() =>
                  setAiFlashcardsTarget({ kind: "note", note: activeNote })
                }
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-surface border border-white/[0.08] flex items-center justify-center text-accent">
                  <StickyNote className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <h2 className="text-[15.5px] font-semibold text-label">
                    {activeSubject
                      ? `Sin apuntes en ${activeSubject.name}`
                      : "Crea tu primera asignatura"}
                  </h2>
                  <p className="text-[13px] text-label-2">
                    {activeSubject
                      ? "Crea un apunte en Markdown + LaTeX, importa archivos .md o sube un PDF desde la barra izquierda."
                      : "Organiza tus asignaturas, apuntes con fórmulas LaTeX y PDFs en un mismo lugar."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      activeSubject
                        ? void handleCreateNote()
                        : setSubjectModal({ open: true, editing: null })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-medium text-white transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{activeSubject ? "Crear apunte" : "Nueva asignatura"}</span>
                  </button>
                  {activeSubject && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCreateWordDoc()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-surface hover:bg-elevated border border-white/[0.09] px-4 py-2 text-[13px] font-medium text-label transition-colors"
                      >
                        <Plus className="w-4 h-4 text-accent" />
                        <span>Nuevo Word</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => emptyMdInputRef.current?.click()}
                        disabled={Boolean(importingFolder)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-surface hover:bg-elevated border border-white/[0.09] px-4 py-2 text-[13px] font-medium text-label transition-colors disabled:opacity-50"
                      >
                        <FileUp className="w-4 h-4 text-accent" />
                        <span>Importar Word / .md</span>
                      </button>
                      <input
                        ref={emptyMdInputRef}
                        type="file"
                        accept=".docx,.doc,.rtf,.md,.markdown,text/markdown,.txt,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,application/rtf,text/rtf"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            void handleImportFolder(extractEntriesFromFileList(e.target.files), null);
                          }
                          e.target.value = "";
                        }}
                      />
                    </>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Panel derecho IA (escritorio) */}
          {!focusMode && rightOpen && (
            <ResizableAside
              side="right"
              storageKey="pos:width:study-ai"
              defaultWidth={360}
              minWidth={280}
              maxWidth={680}
              expanded={aiExpanded}
              ariaLabel="Redimensionar panel de IA"
            >
              {aiPanelNode}
            </ResizableAside>
          )}

          {/* Drawers móviles */}
          {!focusMode && mobileDrawer !== "none" && (
            <div className="md:hidden fixed inset-0 z-50 flex">
              {mobileDrawer === "left" && (
                <>
                  <div className="w-[84%] max-w-xs h-full bg-canvas border-r border-white/[0.1] shadow-2xl relative flex flex-col pt-safe pb-safe">
                    <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.06]">
                      <span className="text-[13px] font-semibold text-label">Estudio</span>
                      <button
                        type="button"
                        onClick={() => setMobileDrawer("none")}
                        className="p-1.5 rounded-lg text-label-2 hover:text-label"
                        aria-label="Cerrar panel"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex-1 min-h-0">{sidebarNode}</div>
                  </div>
                  <div
                    className="flex-1 bg-black/60 backdrop-blur-sm"
                    onClick={() => setMobileDrawer("none")}
                  />
                </>
              )}

              {mobileDrawer === "right" && (
                <>
                  {!aiExpanded && (
                    <div
                      className="flex-1 bg-black/60 backdrop-blur-sm"
                      onClick={() => setMobileDrawer("none")}
                    />
                  )}
                  <div
                    className={cn(
                      "h-full bg-canvas shadow-2xl pt-safe pb-safe overflow-hidden flex flex-col",
                      aiExpanded
                        ? "w-full max-w-none"
                        : "w-[90%] max-w-sm border-l border-white/[0.1]",
                    )}
                  >
                    {aiPanelNode}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal generador de flashcards RemNote con IA (desde Apunte o PDF) */}
      <AIFlashcardsModal
        open={aiFlashcardsTarget !== null}
        repo={repo}
        subject={activeSubject}
        note={aiFlashcardsTarget?.kind === "note" ? aiFlashcardsTarget.note : null}
        pdf={aiFlashcardsTarget?.kind === "pdf" ? aiFlashcardsTarget.pdf : null}
        onClose={() => setAiFlashcardsTarget(null)}
        onInsertIntoNote={
          aiFlashcardsTarget?.kind === "note"
            ? (md) => {
                editorRef.current?.appendMarkdown(md);
              }
            : undefined
        }
        onCreateNoteWithFlashcards={handleCreateNoteWithFlashcards}
      />

      {/* Modal crear / editar asignatura */}
      <SubjectModal
        open={subjectModal.open}
        initial={subjectModal.editing}
        onClose={() => setSubjectModal({ open: false, editing: null })}
        onSave={handleSaveSubject}
      />

      {/* Modal confirmación de borrado */}
      <Modal
        open={confirmTarget !== null}
        onClose={() => setConfirmTarget(null)}
        title={
          confirmTarget?.kind === "subject"
            ? "Eliminar asignatura"
            : confirmTarget?.kind === "folder"
              ? "Eliminar carpeta"
              : confirmTarget?.kind === "note"
                ? "Eliminar apunte"
                : "Eliminar PDF"
        }
        subtitle={
          confirmTarget?.kind === "folder"
            ? "Los apuntes y PDFs dentro pasarán a la raíz de la asignatura."
            : "Esta acción no se puede deshacer."
        }
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-[13.5px] text-label-2 leading-relaxed">
            {confirmTarget?.kind === "subject" && (
              <>
                Se eliminará <strong className="text-label">{confirmTarget.item.name}</strong> junto
                con todos sus apuntes y PDFs adjuntos.
              </>
            )}
            {confirmTarget?.kind === "folder" && (
              <>
                ¿Seguro que quieres eliminar la carpeta{" "}
                <strong className="text-label">{confirmTarget.item.name}</strong> y sus subcarpetas?
                Los apuntes y PDFs no se borrarán.
              </>
            )}
            {confirmTarget?.kind === "note" && (
              <>
                ¿Seguro que quieres eliminar el apunte{" "}
                <strong className="text-label">{confirmTarget.item.title || "Sin título"}</strong>?
              </>
            )}
            {confirmTarget?.kind === "pdf" && (
              <>
                ¿Seguro que quieres eliminar el archivo{" "}
                <strong className="text-label">{confirmTarget.item.name}</strong>?
              </>
            )}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmTarget(null)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void executeConfirmDelete()}
              className="rounded-xl bg-sys-red/85 hover:bg-sys-red px-3.5 py-2 text-[13px] font-medium text-white transition-colors"
            >
              Eliminar
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
