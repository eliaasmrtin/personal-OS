"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  CornerDownLeft,
  Download,
  FileText,
  Folder,
  GraduationCap,
  Layers,
  LoaderCircle,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  StickyNote,
  X,
} from "lucide-react";
import { GLOBAL_CHAT_QUERY_EVENT } from "@/components/chat/GlobalChatWorkspace";
import { SubjectIcon } from "@/components/study/subject-catalog";
import { exportFullBackup, resolveActiveRepository } from "@/lib/backup";
import {
  dispatchOpenStudyFile,
  searchStudyFiles,
  splitHighlightSegments,
  tokenizeSearchQuery,
  type StudyFileFilter,
  type StudyFileSearchResult,
} from "@/lib/file-search";
import { ensureSeed } from "@/lib/seed";
import type { Repository } from "@/lib/storage";
import { useStudyRhythm } from "@/lib/study-rhythm";
import type { Flashcard, Note, PdfDocument, StudyFolder, Subject } from "@/lib/types";
import { cn, formatBytes, formatRelative } from "@/lib/utils";

interface FileSearchModalProps {
  open: boolean;
  onClose: () => void;
}

const TYPE_FILTERS: { id: StudyFileFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "note", label: "Apuntes" },
  { id: "flashcard", label: "Flashcards" },
  { id: "pdf", label: "PDFs" },
  { id: "folder", label: "Carpetas" },
];

function HighlightedText({ text, tokens }: { text: string; tokens: string[] }) {
  const segments = useMemo(() => splitHighlightSegments(text, tokens), [text, tokens]);
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark
            key={i}
            className="bg-accent/25 text-accent rounded-[3px] px-0.5 font-semibold"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

export function FileSearchModal({ open, onClose }: FileSearchModalProps) {
  if (!open) return null;
  return <FileSearchDialog onClose={onClose} />;
}

function FileSearchDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [folders, setFolders] = useState<StudyFolder[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [pdfs, setPdfs] = useState<PdfDocument[]>([]);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const { examShield, toggleExamShield } = useStudyRhythm();
  const repoRef = useRef<Repository | null>(null);

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<StudyFileFilter>("all");
  const [subjectFilter, setSubjectFilter] = useState<string>("all");
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const activeRepo = await resolveActiveRepository();
        repoRef.current = activeRepo;

        await ensureSeed(activeRepo).catch(() => undefined);
        const [subjectList, folderList, noteList, pdfList, cardList] = await Promise.all([
          activeRepo.listSubjects(),
          activeRepo.listAllFolders().catch(() => [] as StudyFolder[]),
          activeRepo.listAllNotes(),
          activeRepo.listAllPdfs().catch(() => [] as PdfDocument[]),
          activeRepo.listFlashcards().catch(() => [] as Flashcard[]),
        ]);

        if (!active) return;
        setSubjects(subjectList);
        setFolders(folderList);
        setNotes(noteList);
        setPdfs(pdfList);
        setFlashcards(cardList);
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "No se pudieron cargar los archivos.");
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  const tokens = useMemo(() => tokenizeSearchQuery(query), [query]);

  const { results, counts } = useMemo(
    () =>
      searchStudyFiles({
        subjects,
        folders,
        notes,
        pdfs,
        flashcards,
        query,
        typeFilter,
        subjectFilter,
        limit: 50,
      }),
    [subjects, folders, notes, pdfs, flashcards, query, typeFilter, subjectFilter],
  );

  // Asegurar que activeIndex se mantiene dentro de rango
  const clampedIndex = results.length === 0 ? -1 : Math.min(activeIndex, results.length - 1);

  useEffect(() => {
    if (clampedIndex < 0 || !listRef.current) return;
    const itemEl = listRef.current.querySelector<HTMLElement>(`[data-result-index="${clampedIndex}"]`);
    itemEl?.scrollIntoView({ block: "nearest" });
  }, [clampedIndex]);

  const openResult = useCallback(
    (item: StudyFileSearchResult) => {
      if (item.kind === "flashcard" && !item.noteId) {
        onClose();
        router.push("/flashcards");
        return;
      }

      const params = new URLSearchParams();
      params.set("subject", item.subjectId);
      if (item.kind === "note") params.set("note", item.id);
      else if (item.kind === "flashcard" && item.noteId) params.set("note", item.noteId);
      else if (item.kind === "pdf") params.set("pdf", item.id);
      else params.set("folder", item.id);

      const targetUrl = `/estudio?${params.toString()}`;
      onClose();

      if (pathname === "/estudio" || pathname.startsWith("/estudio/")) {
        window.history.replaceState(null, "", targetUrl);
        dispatchOpenStudyFile({
          subjectId: item.subjectId,
          noteId:
            item.kind === "note"
              ? item.id
              : item.kind === "flashcard"
                ? item.noteId ?? null
                : null,
          pdfId: item.kind === "pdf" ? item.id : null,
          folderId: item.kind === "folder" ? item.id : item.folderId,
        });
      } else {
        router.push(targetUrl);
      }
    },
    [onClose, pathname, router],
  );

  async function handleQuickBackup() {
    setBackupNotice("Exportando…");
    try {
      const repo = repoRef.current ?? (await resolveActiveRepository());
      const res = await exportFullBackup(repo);
      setBackupNotice(`Backup descargado (${res.counts.notes} apuntes, ${res.counts.flashcards} cards)`);
    } catch {
      setBackupNotice("Error al exportar backup");
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length === 0 ? 0 : (prev - 1 + results.length) % results.length,
        );
        return;
      }
      if (e.key === "Enter" && clampedIndex >= 0 && results[clampedIndex]) {
        if (document.activeElement?.tagName === "SELECT") return;
        e.preventDefault();
        openResult(results[clampedIndex]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, results, clampedIndex, openResult]);

  const isFiltering = tokens.length > 0 || typeFilter !== "all" || subjectFilter !== "all";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[max(3.5rem,10vh)] pb-[max(1rem,env(safe-area-inset-bottom))] px-3 sm:px-4 bg-black/65 backdrop-blur-md animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Buscador de archivos"
    >
      <div
        className="w-full max-w-2xl max-h-[min(78vh,640px)] flex flex-col rounded-2xl bg-elevated border border-white/[0.11] shadow-2xl shadow-black/80 overflow-hidden animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera de búsqueda */}
        <div className="shrink-0 flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.07]">
          <Search className="w-4 h-4 text-accent shrink-0" />
          <input
            ref={inputRef}
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Buscar apuntes, PDFs, carpetas o contenido…"
            aria-label="Buscar archivos por nombre, carpeta o contenido"
            className="flex-1 min-w-0 bg-transparent text-[14.5px] text-label placeholder:text-label-3 focus:outline-none"
          />
          {loading && <LoaderCircle className="w-4 h-4 animate-spin text-label-3 shrink-0" />}
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              className="rounded-md p-1 text-label-3 hover:text-label hover:bg-white/[0.07] transition-colors"
              aria-label="Limpiar búsqueda"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="hidden sm:inline-flex items-center rounded-md border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] font-mono text-label-3 hover:text-label transition-colors"
          >
            Esc
          </button>
        </div>

        {/* Filtros por tipo y asignatura */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-white/[0.06] bg-surface/60">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {TYPE_FILTERS.map((f) => {
              const active = typeFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setTypeFilter(f.id);
                    setActiveIndex(0);
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors shrink-0",
                    active
                      ? "bg-accent/20 text-accent border border-accent/35"
                      : "text-label-2 hover:text-label hover:bg-white/[0.05] border border-transparent",
                  )}
                >
                  <span>{f.label}</span>
                  <span
                    className={cn(
                      "text-[10px] tabular-nums rounded px-1",
                      active ? "bg-accent/20 text-accent" : "text-label-3",
                    )}
                  >
                    {counts[f.id]}
                  </span>
                </button>
              );
            })}
          </div>

          {subjects.length > 0 && (
            <select
              value={subjectFilter}
              onChange={(e) => {
                setSubjectFilter(e.target.value);
                setActiveIndex(0);
              }}
              aria-label="Filtrar por asignatura"
              className="rounded-lg bg-elevated border border-white/[0.09] px-2.5 py-1 text-[11.5px] text-label-2 focus:outline-none focus:border-accent/60 max-w-[180px] truncate"
            >
              <option value="all">Todas las asignaturas</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Lista de resultados */}
        <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
          {/* Acceso rápido al Chat Global */}
          <button
            type="button"
            onClick={() => {
              const trimmed = query.trim();
              const targetUrl = trimmed
                ? `/chat?q=${encodeURIComponent(trimmed)}`
                : "/chat";
              onClose();
              if (pathname === "/chat" || pathname.startsWith("/chat/")) {
                window.history.replaceState(null, "", targetUrl);
                if (trimmed) {
                  window.dispatchEvent(
                    new CustomEvent(GLOBAL_CHAT_QUERY_EVENT, { detail: { query: trimmed } }),
                  );
                }
              } else {
                router.push(targetUrl);
              }
            }}
            className="w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left bg-accent/[0.08] hover:bg-accent/[0.15] border border-accent/25 transition-colors mb-1.5"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-accent/20 text-accent flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-label truncate">
                  {query.trim()
                    ? `Preguntar en Chat Global: «${query.trim()}»`
                    : "Abrir Chat Global (Copiloto IA)"}
                </div>
                <div className="text-[11px] text-label-3 truncate">
                  Memoria persistente, modelos elegidos y contexto opcional
                </div>
              </div>
            </div>
            <ChevronRight className="w-3.5 h-3.5 text-accent shrink-0" />
          </button>

          {/* Acciones rápidas de productividad */}
          {(() => {
            const normQ = query.trim().toLowerCase();
            const showActions =
              !normQ ||
              ["repasar", "pendientes", "examen", "pau", "blindaje", "foco", "backup", "exportar"].some(
                (kw) => kw.includes(normQ) || normQ.includes(kw),
              );
            if (!showActions) return null;
            return (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    router.push("/flashcards?autostart=1");
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.07] px-2.5 py-1.5 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                >
                  <Play className="w-3 h-3 text-accent shrink-0" />
                  <span className="truncate">Repasar pendientes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    router.push("/estudio?tab=exams");
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.07] px-2.5 py-1.5 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                >
                  <GraduationCap className="w-3 h-3 text-sys-purple shrink-0" />
                  <span className="truncate">Exámenes y PAU</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleExamShield()}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
                    examShield
                      ? "bg-sys-purple/18 border-sys-purple/35 text-sys-purple"
                      : "bg-surface hover:bg-elevated border-white/[0.07] text-label-2 hover:text-label",
                  )}
                >
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {examShield ? "Blindaje: ON" : "Blindaje Examen"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickBackup()}
                  className="flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.07] px-2.5 py-1.5 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                >
                  <Download className="w-3 h-3 text-sys-green shrink-0" />
                  <span className="truncate">{backupNotice ?? "Backup JSON"}</span>
                </button>
              </div>
            );
          })()}

          {errorMsg ? (
            <div className="py-10 px-4 text-center text-[13px] text-sys-red">{errorMsg}</div>
          ) : loading && subjects.length === 0 ? (
            <div className="py-12 flex items-center justify-center gap-2 text-[13px] text-label-2">
              <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
              <span>Indexando archivos…</span>
            </div>
          ) : results.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-1.5">
              <p className="text-[13.5px] font-medium text-label-2">
                {isFiltering
                  ? "No se encontraron archivos que coincidan"
                  : "Todavía no hay archivos en Estudio"}
              </p>
              <p className="text-[12px] text-label-3">
                {isFiltering
                  ? "Prueba con otras palabras, quita tildes o cambia los filtros."
                  : "Crea un apunte o sube un PDF en Modo Estudio para verlo aquí."}
              </p>
            </div>
          ) : (
            <>
              <div className="px-2.5 py-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-label-3">
                <span>{tokens.length > 0 ? "Resultados" : "Archivos recientes"}</span>
                <span className="tabular-nums">{results.length}</span>
              </div>
              {results.map((item, idx) => {
                const selected = idx === clampedIndex;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-result-index={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => openResult(item)}
                    className={cn(
                      "w-full flex items-start gap-3 rounded-xl px-3 py-2 text-left transition-colors",
                      selected
                        ? "bg-white/[0.09] border border-white/[0.1]"
                        : "border border-transparent hover:bg-white/[0.04]",
                    )}
                  >
                    {/* Icono de tipo de archivo */}
                    <span
                      className={cn(
                        "mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0",
                        item.kind === "pdf"
                          ? "bg-sys-orange/15 text-sys-orange"
                          : item.kind === "folder"
                            ? "bg-accent/15 text-accent"
                            : item.kind === "flashcard"
                              ? "bg-sys-purple/15 text-sys-purple"
                              : "bg-white/[0.06] text-label-2",
                      )}
                    >
                      {item.kind === "pdf" ? (
                        <FileText className="w-3.5 h-3.5" />
                      ) : item.kind === "folder" ? (
                        <Folder className="w-3.5 h-3.5" />
                      ) : item.kind === "flashcard" ? (
                        <Layers className="w-3.5 h-3.5" />
                      ) : (
                        <StickyNote className="w-3.5 h-3.5" />
                      )}
                    </span>

                    {/* Contenido principal */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13.5px] font-medium text-label truncate">
                          <HighlightedText text={item.title} tokens={tokens} />
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium shrink-0 bg-white/[0.04] text-label-2 border border-white/[0.06]">
                          <SubjectIcon
                            icon={item.subjectIcon}
                            className="w-2.5 h-2.5 shrink-0"
                            style={{ color: item.subjectColor }}
                          />
                          <span className="truncate max-w-[110px]">{item.subjectName}</span>
                        </span>
                      </div>

                      {item.folderPath.length > 0 && (
                        <div className="mt-0.5 flex items-center gap-1 text-[11px] text-label-3 truncate">
                          {item.folderPath.map((seg, segIdx) => (
                            <span key={`${seg}-${segIdx}`} className="inline-flex items-center gap-1 min-w-0">
                              {segIdx > 0 && <ChevronRight className="w-2.5 h-2.5 shrink-0" />}
                              <span className="truncate">
                                <HighlightedText text={seg} tokens={tokens} />
                              </span>
                            </span>
                          ))}
                        </div>
                      )}

                      {item.snippet && (
                        <p className="mt-0.5 text-[11.5px] text-label-2 line-clamp-1">
                          <HighlightedText text={item.snippet} tokens={tokens} />
                        </p>
                      )}
                    </div>

                    {/* Metadatos derecha */}
                    <div className="shrink-0 flex flex-col items-end gap-0.5 text-[11px] text-label-3 pt-0.5">
                      <span className="tabular-nums">
                        {item.kind === "pdf" && item.size !== undefined
                          ? formatBytes(item.size)
                          : item.kind === "folder" && item.itemCount !== undefined
                            ? `${item.itemCount} elem.`
                            : formatRelative(item.updatedAt)}
                      </span>
                      {selected && (
                        <span className="hidden sm:inline-flex items-center gap-1 text-[10px] text-accent">
                          <CornerDownLeft className="w-2.5 h-2.5" />
                          Abrir
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>

        {/* Pie discreto con atajos */}
        <div className="shrink-0 hidden sm:flex items-center justify-between px-4 py-2 border-t border-white/[0.06] bg-surface/50 text-[11px] text-label-3">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="font-mono text-label-2">↑↓</kbd> navegar
            </span>
            <span>
              <kbd className="font-mono text-label-2">↵</kbd> abrir en Estudio
            </span>
            <span>
              <kbd className="font-mono text-label-2">Esc</kbd> cerrar
            </span>
          </div>
          <span>Apuntes, flashcards, PDFs y carpetas</span>
        </div>
      </div>
    </div>
  );
}
