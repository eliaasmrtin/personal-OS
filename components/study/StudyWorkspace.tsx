"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Cloud,
  HardDrive,
  LoaderCircle,
  PanelLeft,
  PanelRight,
  Plus,
  StickyNote,
  X,
} from "lucide-react";
import { useFocusMode } from "@/components/shell/FocusContext";
import { Modal } from "@/components/ui/Modal";
import { ensureSeed } from "@/lib/seed";
import { getRepository, isSupabaseConfigured, type Repository } from "@/lib/storage";
import { LocalRepository } from "@/lib/storage-local";
import { getSupabase } from "@/lib/supabase-client";
import type { ClientAIAction, Note, PdfDocument, Subject, SubjectInput } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AIPanel, type ExecutedActionResult } from "./AIPanel";
import { NoteEditor, type NoteEditorHandle } from "./NoteEditor";
import { PdfViewer } from "./PdfViewer";
import { SubjectIcon } from "./subject-catalog";
import { SubjectModal } from "./SubjectModal";
import { SubjectSidebar } from "./SubjectSidebar";

type ConfirmTarget =
  | { kind: "subject"; item: Subject }
  | { kind: "note"; item: Note }
  | { kind: "pdf"; item: PdfDocument }
  | null;

export function StudyWorkspace() {
  const { focusMode, setFocusMode } = useFocusMode();

  const [repo, setRepo] = useState<Repository | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [pdfs, setPdfs] = useState<PdfDocument[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activePdfId, setActivePdfId] = useState<string | null>(null);

  // Paneles laterales (escritorio + drawers móvil)
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobileDrawer, setMobileDrawer] = useState<"none" | "left" | "right">("none");

  // Modales y estado auxiliar
  const [subjectModal, setSubjectModal] = useState<{ open: boolean; editing: Subject | null }>({
    open: false,
    editing: null,
  });
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [aiPdfId, setAiPdfId] = useState<string | null>(null);
  const [selection, setSelection] = useState("");
  const editorRef = useRef<NoteEditorHandle>(null);

  // Al salir del modo estudio, aseguramos desactivar focusMode
  useEffect(() => {
    return () => setFocusMode(false);
  }, [setFocusMode]);

  const loadSubjectData = useCallback(
    async (r: Repository, subjectId: string, preferredNoteId?: string | null) => {
      const [noteList, pdfList] = await Promise.all([
        r.listNotes(subjectId),
        r.listPdfs(subjectId),
      ]);
      setNotes(noteList);
      setPdfs(pdfList);
      setActiveNoteId((prev) => {
        if (preferredNoteId && noteList.some((n) => n.id === preferredNoteId)) {
          return preferredNoteId;
        }
        return prev && noteList.some((n) => n.id === prev) ? prev : (noteList[0]?.id ?? null);
      });
      setActivePdfId(null);
      setAiPdfId((prev) => (prev && pdfList.some((p) => p.id === prev) ? prev : null));
    },
    [],
  );

  const bootstrap = useCallback(
    async (activeRepo: Repository) => {
      setLoading(true);
      setBannerError(null);
      try {
        await ensureSeed(activeRepo);
        const list = await activeRepo.listSubjects();
        setSubjects(list);
        if (list.length > 0) {
          const params =
            typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
          const requestedSubject = params?.get("subject");
          const requestedNote = params?.get("note");
          const targetSubject =
            requestedSubject && list.some((s) => s.id === requestedSubject)
              ? requestedSubject
              : list[0].id;

          setActiveSubjectId(targetSubject);
          await loadSubjectData(activeRepo, targetSubject, requestedNote);
        } else {
          setActiveSubjectId(null);
          setNotes([]);
          setPdfs([]);
          setActiveNoteId(null);
          setActivePdfId(null);
        }
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : "No se pudieron cargar los apuntes.");
      } finally {
        setLoading(false);
      }
    },
    [loadSubjectData],
  );

  // Inicialización del repositorio (Supabase con sesión o fallback local)
  useEffect(() => {
    let active = true;

    async function init() {
      if (isSupabaseConfigured()) {
        const sb = getSupabase();
        const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
        if (!data.session) {
          if (active) {
            setNeedsAuth(true);
            setLoading(false);
          }
          return;
        }
      }
      const r = await getRepository();
      if (!active) return;
      setRepo(r);
      await bootstrap(r);
    }

    void init();

    const sb = isSupabaseConfigured() ? getSupabase() : null;
    const sub = sb?.auth.onAuthStateChange(async (_event, session) => {
      if (!active) return;
      if (session) {
        setNeedsAuth(false);
        const r = await getRepository();
        setRepo(r);
        await bootstrap(r);
      }
    });

    return () => {
      active = false;
      sub?.data.subscription.unsubscribe();
    };
  }, [bootstrap]);

  async function useLocalFallback() {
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
      if (activeSubjectId === target.item.id) {
        const nextId = remaining[0]?.id ?? null;
        setActiveSubjectId(nextId);
        if (nextId) {
          await loadSubjectData(repo, nextId);
        } else {
          setNotes([]);
          setPdfs([]);
          setActiveNoteId(null);
          setActivePdfId(null);
        }
      }
      return;
    }

    if (target.kind === "note") {
      await repo.deleteNote(target.item.id);
      const remaining = notes.filter((n) => n.id !== target.item.id);
      setNotes(remaining);
      if (activeNoteId === target.item.id) {
        setActiveNoteId(remaining[0]?.id ?? null);
      }
      return;
    }

    if (target.kind === "pdf") {
      await repo.deletePdf(target.item);
      setPdfs((prev) => prev.filter((p) => p.id !== target.item.id));
      if (activePdfId === target.item.id) setActivePdfId(null);
      if (aiPdfId === target.item.id) setAiPdfId(null);
    }
  }

  // --- Handlers de Apuntes ---------------------------------------------------

  async function handleCreateNote() {
    if (!repo || !activeSubjectId) return;
    const created = await repo.createNote(activeSubjectId, {
      title: "Nuevo apunte",
      content: "# Nuevo apunte\n\n",
    });
    setNotes((prev) => [created, ...prev]);
    setActiveNoteId(created.id);
    setActivePdfId(null);
    setMobileDrawer("none");
  }

  const handleSaveNote = useCallback(
    async (noteId: string, patch: { title: string; content: string }) => {
      if (!repo) return;
      const updated = await repo.updateNote(noteId, patch);
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    },
    [repo],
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

      throw new Error("Acción de estudio no soportada.");
    },
    [repo, subjects, notes, activeSubjectId, activeNoteId, activePdfId, loadSubjectData],
  );

  // --- Handlers de PDFs ------------------------------------------------------

  async function handleUploadPdfs(fileList: FileList | File[]) {
    if (!repo || !activeSubjectId) return;
    const files = Array.from(fileList);
    if (!files.length) return;
    setUploadingPdf(true);
    setBannerError(null);
    try {
      const uploaded: PdfDocument[] = [];
      for (const file of files) {
        uploaded.push(await repo.uploadPdf(activeSubjectId, file));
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
            Has configurado Supabase en <code className="font-mono text-label">.env.local</code>.
            Inicia sesión desde la barra lateral izquierda para sincronizar tus datos, o trabaja en
            modo local sin cuenta.
          </p>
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
      notes={notes}
      pdfs={pdfs}
      activeNoteId={activeNoteId}
      activePdfId={activePdfId}
      uploadingPdf={uploadingPdf}
      onSelectSubject={(id) => void handleSelectSubject(id)}
      onCreateSubject={() => setSubjectModal({ open: true, editing: null })}
      onEditSubject={(s) => setSubjectModal({ open: true, editing: s })}
      onDeleteSubject={(s) => setConfirmTarget({ kind: "subject", item: s })}
      onSelectNote={(id) => {
        setActiveNoteId(id);
        setActivePdfId(null);
        setSelection("");
        setMobileDrawer("none");
      }}
      onCreateNote={() => void handleCreateNote()}
      onDeleteNote={(n) => setConfirmTarget({ kind: "note", item: n })}
      onSelectPdf={(id) => {
        setActivePdfId(id);
        setAiPdfId(id);
        setMobileDrawer("none");
      }}
      onUploadPdfs={(files) => void handleUploadPdfs(files)}
      onDeletePdf={(p) => setConfirmTarget({ kind: "pdf", item: p })}
      onAskAiAboutPdf={handleAskAiAboutPdf}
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
      selection={selection}
      onClearSelection={() => setSelection("")}
      onAppendToNote={handleAppendToNote}
      onExecuteAction={handleExecuteStudyAction}
      onClose={() => {
        setRightOpen(false);
        setMobileDrawer("none");
      }}
    />
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
      {/* Barra superior compacta del Modo Estudio (oculta en Modo Enfoque) */}
      {!focusMode && (
        <div className="h-11 shrink-0 flex items-center justify-between gap-2 px-3 border-b border-white/[0.06] bg-canvas/80">
          <div className="flex items-center gap-2 min-w-0">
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

            {activeSubject && (
              <div className="flex items-center gap-2 min-w-0 pl-1">
                <span
                  className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: `${activeSubject.color}22`,
                    color: activeSubject.color,
                  }}
                >
                  <SubjectIcon icon={activeSubject.icon} className="w-3 h-3" />
                </span>
                <span className="text-[13px] font-medium text-label truncate">
                  {activeSubject.name}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {bannerError && (
              <span className="hidden sm:inline text-[12px] text-sys-red truncate max-w-xs">
                {bannerError}
              </span>
            )}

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
          </div>
        </div>
      )}

      {/* Espacio de trabajo de 3 columnas */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Panel izquierdo (escritorio) */}
        {!focusMode && leftOpen && (
          <aside className="hidden md:block w-64 shrink-0 border-r border-white/[0.07] h-full min-h-0">
            {sidebarNode}
          </aside>
        )}

        {/* Lienzo central: PDF o Editor de Apuntes */}
        <section className="flex-1 min-w-0 h-full min-h-0 flex flex-col">
          {activePdf ? (
            <PdfViewer
              repo={repo}
              pdf={activePdf}
              onClose={() => setActivePdfId(null)}
              onAskAi={handleAskAiAboutPdf}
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
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-surface border border-white/[0.08] flex items-center justify-center text-accent">
                <StickyNote className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-sm">
                <h2 className="text-[15.5px] font-semibold text-label">
                  {activeSubject ? `Sin apuntes en ${activeSubject.name}` : "Crea tu primera asignatura"}
                </h2>
                <p className="text-[13px] text-label-2">
                  {activeSubject
                    ? "Crea un apunte en Markdown + LaTeX o sube un PDF desde la barra izquierda."
                    : "Organiza tus asignaturas, apuntes con fórmulas LaTeX y PDFs en un mismo lugar."}
                </p>
              </div>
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
            </div>
          )}
        </section>

        {/* Panel derecho IA (escritorio) */}
        {!focusMode && rightOpen && (
          <aside className="hidden md:block w-84 lg:w-[360px] shrink-0 border-l border-white/[0.07] h-full min-h-0">
            {aiPanelNode}
          </aside>
        )}

        {/* Drawers móviles */}
        {!focusMode && mobileDrawer !== "none" && (
          <div className="md:hidden fixed inset-0 z-50 flex">
            {mobileDrawer === "left" && (
              <>
                <div className="w-[84%] max-w-xs h-full bg-canvas border-r border-white/[0.1] shadow-2xl relative flex flex-col">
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
                <div
                  className="flex-1 bg-black/60 backdrop-blur-sm"
                  onClick={() => setMobileDrawer("none")}
                />
                <div className="w-[90%] max-w-sm h-full bg-canvas border-l border-white/[0.1] shadow-2xl">
                  {aiPanelNode}
                </div>
              </>
            )}
          </div>
        )}
      </div>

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
            : confirmTarget?.kind === "note"
              ? "Eliminar apunte"
              : "Eliminar PDF"
        }
        subtitle="Esta acción no se puede deshacer."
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
