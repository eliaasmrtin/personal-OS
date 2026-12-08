"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  FileUp,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  StickyNote,
  Trash2,
} from "lucide-react";
import {
  dispatchOpenFileSearch,
  getFolderAncestorIds,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "@/lib/file-search";
import { FLASHCARD_PRIORITY_META } from "@/lib/flashcard-priority";
import {
  extractEntriesFromDataTransfer,
  extractEntriesFromFileList,
  type ImportedFileEntry,
} from "@/lib/folder-import";
import type { FlashcardPriority, Note, PdfDocument, StudyFolder, Subject } from "@/lib/types";
import { cn, formatBytes, formatRelative } from "@/lib/utils";
import { SubjectIcon } from "./subject-catalog";

interface SubjectSidebarProps {
  subjects: Subject[];
  activeSubjectId: string | null;
  folders: StudyFolder[];
  notes: Note[];
  pdfs: PdfDocument[];
  notePriorities?: Record<string, FlashcardPriority>;
  activeNoteId: string | null;
  activePdfId: string | null;
  uploadingPdf: boolean;
  importingFolder: string | null;
  revealFolderRequest?: { folderId: string; nonce: number } | null;
  onSelectSubject: (id: string) => void;
  onCreateSubject: () => void;
  onEditSubject: (subject: Subject) => void;
  onDeleteSubject: (subject: Subject) => void;
  onCreateFolder: (name: string, parentId: string | null) => Promise<void>;
  onRenameFolder: (folder: StudyFolder, newName: string) => Promise<void>;
  onDeleteFolder: (folder: StudyFolder) => void;
  onImportFolder: (entries: ImportedFileEntry[], targetParentId: string | null) => Promise<void>;
  onSelectNote: (noteId: string) => void;
  onCreateNote: (folderId?: string | null) => void;
  onCreateWordDoc?: (folderId?: string | null) => void;
  onDeleteNote: (note: Note) => void;
  onSelectPdf: (pdfId: string) => void;
  onUploadPdfs: (files: FileList | File[], folderId?: string | null) => void;
  onDeletePdf: (pdf: PdfDocument) => void;
  onAskAiAboutPdf: (pdf: PdfDocument) => void;
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => void;
  onMovePdfToFolder: (pdfId: string, folderId: string | null) => void;
}

type DragPayload =
  | { kind: "note"; id: string }
  | { kind: "pdf"; id: string };

const DIR_INPUT_PROPS = {
  webkitdirectory: "",
  directory: "",
} as Record<string, string>;

export function SubjectSidebar({
  subjects,
  activeSubjectId,
  folders,
  notes,
  pdfs,
  notePriorities,
  activeNoteId,
  activePdfId,
  uploadingPdf,
  importingFolder,
  revealFolderRequest,
  onSelectSubject,
  onCreateSubject,
  onEditSubject,
  onDeleteSubject,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onImportFolder,
  onSelectNote,
  onCreateNote,
  onCreateWordDoc,
  onDeleteNote,
  onSelectPdf,
  onUploadPdfs,
  onDeletePdf,
  onAskAiAboutPdf,
  onMoveNoteToFolder,
  onMovePdfToFolder,
}: SubjectSidebarProps) {
  const [query, setQuery] = useState("");
  const [dragOverRootPdf, setDragOverRootPdf] = useState(false);
  const [dragOverRootNotes, setDragOverRootNotes] = useState(false);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  // Creación / renombrado inline de carpetas
  const [creatingParentId, setCreatingParentId] = useState<string | null | "none">("none");
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [moveMenu, setMoveMenu] = useState<{
    kind: "note" | "pdf";
    id: string;
    currentFolderId: string | null;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mdFileInputRef = useRef<HTMLInputElement>(null);
  const folderPdfInputRef = useRef<HTMLInputElement>(null);
  const pdfTargetFolderRef = useRef<string | null>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const importTargetRef = useRef<string | null>(null);
  const moveMenuRef = useRef<HTMLDivElement>(null);
  const [prevRevealNonce, setPrevRevealNonce] = useState<number | null>(null);

  useEffect(() => {
    if (!moveMenu) return;
    const onDown = (e: MouseEvent) => {
      if (moveMenuRef.current && !moveMenuRef.current.contains(e.target as Node)) {
        setMoveMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [moveMenu]);

  if (revealFolderRequest?.folderId && revealFolderRequest.nonce !== prevRevealNonce) {
    const ancestors = getFolderAncestorIds(revealFolderRequest.folderId, folders);
    if (ancestors.length > 0) {
      setPrevRevealNonce(revealFolderRequest.nonce);
      setExpandedIds((prev) => {
        const next = new Set(prev);
        for (const id of ancestors) next.add(id);
        return next;
      });
      setQuery("");
    }
  }

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const qTokens = useMemo(() => tokenizeSearchQuery(query), [query]);
  const hasQuery = qTokens.length > 0;

  const filteredFolders = useMemo(() => {
    if (!hasQuery) return folders;
    return folders.filter((f) => {
      const hay = normalizeSearchText(f.name);
      return qTokens.every((t) => hay.includes(t));
    });
  }, [folders, hasQuery, qTokens]);

  const filteredNotes = useMemo(() => {
    if (!hasQuery) return notes;
    return notes.filter((n) => {
      const folderName = n.folderId ? (folderMap.get(n.folderId)?.name ?? "") : "";
      const hay = normalizeSearchText(`${n.title} ${folderName} ${n.content}`);
      return qTokens.every((t) => hay.includes(t));
    });
  }, [notes, hasQuery, qTokens, folderMap]);

  const filteredPdfs = useMemo(() => {
    if (!hasQuery) return pdfs;
    return pdfs.filter((p) => {
      const folderName = p.folderId ? (folderMap.get(p.folderId)?.name ?? "") : "";
      const hay = normalizeSearchText(`${p.name} ${folderName}`);
      return qTokens.every((t) => hay.includes(t));
    });
  }, [pdfs, hasQuery, qTokens, folderMap]);

  const rootFolders = useMemo(
    () => folders.filter((f) => !f.parentId || !folderMap.has(f.parentId)),
    [folders, folderMap],
  );

  const rootNotes = useMemo(
    () => notes.filter((n) => !n.folderId || !folderMap.has(n.folderId)),
    [notes, folderMap],
  );

  const rootPdfs = useMemo(
    () => pdfs.filter((p) => !p.folderId || !folderMap.has(p.folderId)),
    [pdfs, folderMap],
  );

  function toggleExpand(folderId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }

  function openFolderImportPicker(parentId: string | null) {
    importTargetRef.current = parentId;
    folderInputRef.current?.click();
  }

  async function submitNewFolder(e: React.FormEvent) {
    e.preventDefault();
    if (creatingParentId === "none") return;
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setCreatingParentId("none");
      return;
    }
    const parentId = creatingParentId;
    setCreatingParentId("none");
    setNewFolderName("");
    await onCreateFolder(trimmed, parentId);
    if (parentId) {
      setExpandedIds((prev) => new Set(prev).add(parentId));
    }
  }

  async function submitRenameFolder(folder: StudyFolder) {
    const trimmed = renameValue.trim();
    setRenamingFolderId(null);
    if (!trimmed || trimmed === folder.name) return;
    await onRenameFolder(folder, trimmed);
  }

  function parseDragPayload(dt: DataTransfer): DragPayload | null {
    const raw = dt.getData("application/x-pos-item");
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DragPayload;
      if ((parsed.kind === "note" || parsed.kind === "pdf") && typeof parsed.id === "string") {
        return parsed;
      }
    } catch {
      return null;
    }
    return null;
  }

  async function handleFolderDrop(e: React.DragEvent, targetFolderId: string | null) {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    setDragOverRootPdf(false);
    setDragOverRootNotes(false);

    const internal = parseDragPayload(e.dataTransfer);
    if (internal) {
      if (internal.kind === "note") onMoveNoteToFolder(internal.id, targetFolderId);
      else onMovePdfToFolder(internal.id, targetFolderId);
      if (targetFolderId) {
        setExpandedIds((prev) => new Set(prev).add(targetFolderId));
      }
      return;
    }

    const { hasDirectory, entries } = await extractEntriesFromDataTransfer(e.dataTransfer);
    if (hasDirectory && entries.length > 0) {
      if (targetFolderId) setExpandedIds((prev) => new Set(prev).add(targetFolderId));
      await onImportFolder(entries, targetFolderId);
      return;
    }

    if (e.dataTransfer.files?.length) {
      const allFiles = Array.from(e.dataTransfer.files);
      const pdfFiles = allFiles.filter(
        (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"),
      );
      const nonPdfEntries = entries.filter(
        (entry) =>
          !entry.file.name.toLowerCase().endsWith(".pdf") &&
          entry.file.type !== "application/pdf",
      );
      if (pdfFiles.length > 0 && nonPdfEntries.length === 0) {
        onUploadPdfs(pdfFiles, targetFolderId);
      } else if (entries.length > 0) {
        await onImportFolder(entries, targetFolderId);
      }
    }
  }

  function renderNoteRow(note: Note, showFolderBadge = false) {
    const active = note.id === activeNoteId && !activePdfId;
    const folderName =
      showFolderBadge && note.folderId ? folderMap.get(note.folderId)?.name : null;
    const notePriority = notePriorities?.[note.id];
    const priorityMeta =
      notePriority && notePriority !== "none" ? FLASHCARD_PRIORITY_META[notePriority] : null;
    return (
      <div
        key={note.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(
            "application/x-pos-item",
            JSON.stringify({ kind: "note", id: note.id } satisfies DragPayload),
          );
          e.dataTransfer.effectAllowed = "move";
        }}
        className={cn(
          "group relative flex items-start justify-between gap-2 rounded-lg px-2.5 py-1.5 transition-colors",
          active
            ? "bg-white/[0.08] border border-white/[0.09]"
            : "border border-transparent hover:bg-white/[0.04]",
        )}
      >
        <button
          type="button"
          onClick={() => onSelectNote(note.id)}
          className="flex-1 min-w-0 text-left"
        >
          <div
            className={cn(
              "text-[12.5px] truncate",
              active ? "font-semibold text-label" : "font-medium text-label-2",
            )}
          >
            {note.title || "Sin título"}
          </div>
          <div className="flex items-center gap-1.5 text-[10.5px] text-label-3 mt-0.5 truncate">
            <span>{formatRelative(note.updatedAt)}</span>
            {priorityMeta && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded px-1.5 py-0 text-[9.5px] font-medium border shrink-0",
                  priorityMeta.badgeClass,
                )}
              >
                {priorityMeta.shortLabel}
              </span>
            )}
            {folderName && (
              <>
                <span>·</span>
                <span className="truncate">{folderName}</span>
              </>
            )}
          </div>
        </button>
        <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
          {folders.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setMoveMenu((curr) =>
                  curr?.kind === "note" && curr.id === note.id
                    ? null
                    : { kind: "note", id: note.id, currentFolderId: note.folderId ?? null },
                )
              }
              title="Mover a carpeta"
              aria-label={`Mover ${note.title} a carpeta`}
              className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
            >
              <FolderInput className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onDeleteNote(note)}
            title="Eliminar apunte"
            aria-label={`Eliminar ${note.title}`}
            className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {moveMenu?.kind === "note" && moveMenu.id === note.id && (
          <div
            ref={moveMenuRef}
            className="absolute right-2 top-8 z-30 w-48 rounded-xl bg-elevated border border-white/[0.12] shadow-2xl shadow-black/80 p-1.5 space-y-0.5 animate-scale-in"
          >
            <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-label-3">
              Mover apunte a…
            </div>
            <button
              type="button"
              onClick={() => {
                onMoveNoteToFolder(note.id, null);
                setMoveMenu(null);
              }}
              className={cn(
                "w-full flex items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] transition-colors",
                !note.folderId ? "bg-accent/18 text-accent font-medium" : "text-label-2 hover:bg-white/[0.06] hover:text-label",
              )}
            >
              <StickyNote className="w-3 h-3 shrink-0" />
              <span className="truncate">Raíz de asignatura</span>
            </button>
            <div className="max-h-40 overflow-y-auto space-y-0.5">
              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    onMoveNoteToFolder(note.id, f.id);
                    setExpandedIds((prev) => new Set(prev).add(f.id));
                    setMoveMenu(null);
                  }}
                  className={cn(
                    "w-full flex items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] transition-colors",
                    note.folderId === f.id
                      ? "bg-accent/18 text-accent font-medium"
                      : "text-label-2 hover:bg-white/[0.06] hover:text-label",
                  )}
                >
                  <Folder className="w-3 h-3 shrink-0" />
                  <span className="truncate">{f.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderPdfRow(pdf: PdfDocument, showFolderBadge = false) {
    const active = pdf.id === activePdfId;
    const folderName =
      showFolderBadge && pdf.folderId ? folderMap.get(pdf.folderId)?.name : null;
    return (
      <div
        key={pdf.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(
            "application/x-pos-item",
            JSON.stringify({ kind: "pdf", id: pdf.id } satisfies DragPayload),
          );
          e.dataTransfer.effectAllowed = "move";
        }}
        className={cn(
          "group relative flex items-center gap-2 rounded-lg px-2.5 py-1.5 transition-colors",
          active
            ? "bg-white/[0.08] border border-white/[0.09]"
            : "border border-transparent hover:bg-white/[0.04]",
        )}
      >
        <button
          type="button"
          onClick={() => onSelectPdf(pdf.id)}
          className="flex-1 min-w-0 flex items-start gap-2 text-left"
        >
          <FileText
            className={cn(
              "w-3.5 h-3.5 mt-0.5 shrink-0",
              active ? "text-accent" : "text-label-3",
            )}
          />
          <div className="min-w-0">
            <div
              className={cn(
                "text-[12.5px] truncate",
                active ? "font-semibold text-label" : "font-medium text-label-2",
              )}
            >
              {pdf.name}
            </div>
            <div className="flex items-center gap-1.5 text-[10.5px] text-label-3 truncate">
              <span>{formatBytes(pdf.size)}</span>
              {folderName && (
                <>
                  <span>·</span>
                  <span className="truncate">{folderName}</span>
                </>
              )}
            </div>
          </div>
        </button>
        <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
          {folders.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setMoveMenu((curr) =>
                  curr?.kind === "pdf" && curr.id === pdf.id
                    ? null
                    : { kind: "pdf", id: pdf.id, currentFolderId: pdf.folderId ?? null },
                )
              }
              title="Mover a carpeta"
              aria-label={`Mover ${pdf.name} a carpeta`}
              className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
            >
              <FolderInput className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onAskAiAboutPdf(pdf)}
            title="Consultar este PDF"
            aria-label={`Consultar ${pdf.name}`}
            className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
          >
            <MessageSquare className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDeletePdf(pdf)}
            title="Eliminar PDF"
            aria-label={`Eliminar ${pdf.name}`}
            className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {moveMenu?.kind === "pdf" && moveMenu.id === pdf.id && (
          <div
            ref={moveMenuRef}
            className="absolute right-2 top-8 z-30 w-48 rounded-xl bg-elevated border border-white/[0.12] shadow-2xl shadow-black/80 p-1.5 space-y-0.5 animate-scale-in"
          >
            <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-label-3">
              Mover PDF a…
            </div>
            <button
              type="button"
              onClick={() => {
                onMovePdfToFolder(pdf.id, null);
                setMoveMenu(null);
              }}
              className={cn(
                "w-full flex items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] transition-colors",
                !pdf.folderId ? "bg-accent/18 text-accent font-medium" : "text-label-2 hover:bg-white/[0.06] hover:text-label",
              )}
            >
              <FolderOpen className="w-3 h-3 shrink-0" />
              <span className="truncate">Raíz de asignatura</span>
            </button>
            <div className="max-h-40 overflow-y-auto space-y-0.5">
              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    onMovePdfToFolder(pdf.id, f.id);
                    setExpandedIds((prev) => new Set(prev).add(f.id));
                    setMoveMenu(null);
                  }}
                  className={cn(
                    "w-full flex items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] transition-colors",
                    pdf.folderId === f.id
                      ? "bg-accent/18 text-accent font-medium"
                      : "text-label-2 hover:bg-white/[0.06] hover:text-label",
                  )}
                >
                  <Folder className="w-3 h-3 shrink-0" />
                  <span className="truncate">{f.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderFolderNode(folder: StudyFolder, depth = 0): React.ReactNode {
    const expanded = expandedIds.has(folder.id);
    const childFolders = folders.filter((f) => f.parentId === folder.id);
    const folderNotes = notes.filter((n) => n.folderId === folder.id);
    const folderPdfs = pdfs.filter((p) => p.folderId === folder.id);
    const count = childFolders.length + folderNotes.length + folderPdfs.length;
    const isDropTarget = dragOverFolderId === folder.id;

    return (
      <div key={folder.id} className="space-y-0.5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOverFolderId(folder.id);
          }}
          onDragLeave={(e) => {
            e.stopPropagation();
            if (dragOverFolderId === folder.id) setDragOverFolderId(null);
          }}
          onDrop={(e) => void handleFolderDrop(e, folder.id)}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
          className={cn(
            "group flex items-center gap-1 rounded-lg pr-1.5 py-1 transition-colors",
            isDropTarget
              ? "bg-accent/18 ring-1 ring-accent"
              : "hover:bg-white/[0.05]",
          )}
        >
          <button
            type="button"
            onClick={() => toggleExpand(folder.id)}
            className="p-0.5 rounded text-label-3 hover:text-label shrink-0"
            aria-label={expanded ? "Contraer carpeta" : "Expandir carpeta"}
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {renamingFolderId === folder.id ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitRenameFolder(folder);
              }}
              className="flex-1 min-w-0"
            >
              <input
                type="text"
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => void submitRenameFolder(folder)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRenamingFolderId(null);
                }}
                className="w-full rounded bg-surface border border-accent/60 px-1.5 py-0.5 text-[12.5px] text-label focus:outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => toggleExpand(folder.id)}
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left py-0.5"
            >
              {expanded ? (
                <FolderOpen className="w-3.5 h-3.5 text-accent shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-label-2 shrink-0" />
              )}
              <span className="text-[12.5px] font-medium text-label truncate">
                {folder.name}
              </span>
              {count > 0 && (
                <span className="text-[10.5px] text-label-3 tabular-nums shrink-0">
                  {count}
                </span>
              )}
            </button>
          )}

          {renamingFolderId !== folder.id && (
            <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
              <button
                type="button"
                onClick={() => {
                  setExpandedIds((prev) => new Set(prev).add(folder.id));
                  onCreateNote(folder.id);
                }}
                title="Nuevo apunte en esta carpeta"
                className="p-1 rounded text-label-3 hover:text-label hover:bg-white/[0.08]"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  pdfTargetFolderRef.current = folder.id;
                  setExpandedIds((prev) => new Set(prev).add(folder.id));
                  folderPdfInputRef.current?.click();
                }}
                title="Subir PDF, Word (.docx) o .md/.txt en esta carpeta"
                className="p-1 rounded text-label-3 hover:text-label hover:bg-white/[0.08]"
              >
                <FileUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setExpandedIds((prev) => new Set(prev).add(folder.id));
                  setCreatingParentId(folder.id);
                  setNewFolderName("");
                }}
                title="Nueva subcarpeta"
                className="p-1 rounded text-label-3 hover:text-label hover:bg-white/[0.08]"
              >
                <FolderPlus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenamingFolderId(folder.id);
                  setRenameValue(folder.name);
                }}
                title="Renombrar carpeta"
                className="p-1 rounded text-label-3 hover:text-label hover:bg-white/[0.08]"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onDeleteFolder(folder)}
                title="Eliminar carpeta"
                className="p-1 rounded text-label-3 hover:text-sys-red hover:bg-sys-red/15"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* Input inline de subcarpeta */}
        {creatingParentId === folder.id && (
          <form
            onSubmit={(e) => void submitNewFolder(e)}
            style={{ paddingLeft: `${(depth + 1) * 12 + 12}px` }}
            className="pr-1 py-1"
          >
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onBlur={() => {
                if (!newFolderName.trim()) setCreatingParentId("none");
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setCreatingParentId("none");
              }}
              placeholder="Nombre subcarpeta…"
              className="w-full rounded-lg bg-surface border border-accent/60 px-2.5 py-1 text-[12px] text-label placeholder:text-label-3 focus:outline-none"
            />
          </form>
        )}

        {expanded && (
          <div
            style={{ paddingLeft: `${depth * 12 + 16}px` }}
            className="space-y-0.5 border-l border-white/[0.06] ml-3"
          >
            {childFolders.map((cf) => renderFolderNode(cf, 0))}
            {folderNotes.map((n) => renderNoteRow(n))}
            {folderPdfs.map((p) => renderPdfRow(p))}
            {count === 0 && (
              <div className="px-2 py-1 text-[11px] text-label-3 italic">
                Carpeta vacía · suelta aquí Word, .md o PDFs
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-canvas select-none">
      {/* Sección: Asignaturas */}
      <div className="px-3 pt-3 pb-2.5 border-b border-white/[0.06]">
        <div className="flex items-center justify-between mb-2 px-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-label-3">
            Asignaturas
          </span>
          <button
            type="button"
            onClick={onCreateSubject}
            title="Nueva asignatura"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nueva</span>
          </button>
        </div>

        {subjects.length === 0 ? (
          <button
            type="button"
            onClick={onCreateSubject}
            className="w-full rounded-xl border border-dashed border-white/[0.12] py-3 text-[12.5px] text-label-2 hover:text-label hover:border-white/[0.2] transition-colors"
          >
            + Crear primera asignatura
          </button>
        ) : (
          <div className="space-y-0.5 max-h-40 overflow-y-auto pr-0.5">
            {subjects.map((subject) => {
              const active = subject.id === activeSubjectId;
              return (
                <div
                  key={subject.id}
                  className={cn(
                    "group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors",
                    active ? "bg-white/[0.08]" : "hover:bg-white/[0.04]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSubject(subject.id)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                  >
                    <span
                      className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${subject.color}22`, color: subject.color }}
                    >
                      <SubjectIcon icon={subject.icon} className="w-3.5 h-3.5" />
                    </span>
                    <span
                      className={cn(
                        "text-[13px] truncate",
                        active ? "font-semibold text-label" : "font-medium text-label-2",
                      )}
                    >
                      {subject.name}
                    </span>
                  </button>
                  <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => onEditSubject(subject)}
                      title="Renombrar / cambiar estilo"
                      className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
                      aria-label={`Editar ${subject.name}`}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSubject(subject)}
                      title="Eliminar asignatura"
                      className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15"
                      aria-label={`Eliminar ${subject.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Buscador dentro de la asignatura + acceso al buscador global */}
      {activeSubjectId && (
        <div className="px-3 py-2.5 border-b border-white/[0.06]">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-label-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filtrar en asignatura…"
                className="w-full rounded-lg bg-surface border border-white/[0.07] pl-8 pr-2.5 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
              />
            </div>
            <button
              type="button"
              onClick={() => dispatchOpenFileSearch()}
              title="Buscar en todas las asignaturas (⌘K)"
              aria-label="Buscar en todas las asignaturas"
              className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-surface hover:bg-white/[0.06] border border-white/[0.07] px-2 py-1.5 text-[11px] font-medium text-label-2 hover:text-label transition-colors"
            >
              <span>Todo</span>
              <kbd className="hidden xl:inline font-mono text-[10px] text-label-3">⌘K</kbd>
            </button>
          </div>
        </div>
      )}

      {/* Input oculto para importar carpetas completas */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...DIR_INPUT_PROPS}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            const entries = extractEntriesFromFileList(e.target.files);
            void onImportFolder(entries, importTargetRef.current);
          }
          e.target.value = "";
        }}
      />

      {/* Input oculto para subir PDFs, Word o archivos .md/.txt dentro de una carpeta específica */}
      <input
        ref={folderPdfInputRef}
        type="file"
        accept="application/pdf,.pdf,.docx,.doc,.rtf,.md,.markdown,text/markdown,.txt,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,application/rtf,text/rtf"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            const files = Array.from(e.target.files);
            const allPdfs = files.every(
              (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"),
            );
            if (allPdfs) {
              onUploadPdfs(files, pdfTargetFolderRef.current);
            } else {
              void onImportFolder(extractEntriesFromFileList(files), pdfTargetFolderRef.current);
            }
          }
          e.target.value = "";
        }}
      />

      {/* Input oculto para importar archivos Word / .md / .txt directamente a la raíz */}
      <input
        ref={mdFileInputRef}
        type="file"
        accept=".docx,.doc,.rtf,.md,.markdown,text/markdown,.txt,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,application/rtf,text/rtf"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void onImportFolder(extractEntriesFromFileList(e.target.files), null);
          }
          e.target.value = "";
        }}
      />

      {/* Contenido de la asignatura: Carpetas + Apuntes + PDFs */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {!activeSubjectId ? (
          <p className="text-[12.5px] text-label-3 text-center py-8 px-3">
            Crea o selecciona una asignatura para empezar.
          </p>
        ) : (
          <>
            {/* Carpetas coincidentes durante búsqueda local */}
            {hasQuery && filteredFolders.length > 0 && (
              <section>
                <div className="flex items-center justify-between mb-1.5 px-1">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-label-3">
                    <Folder className="w-3 h-3" />
                    Carpetas ({filteredFolders.length})
                  </span>
                </div>
                <div className="space-y-1">
                  {filteredFolders.map((folder) => {
                    const parentName = folder.parentId ? folderMap.get(folder.parentId)?.name : null;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => {
                          const ancestors = getFolderAncestorIds(folder.id, folders);
                          setExpandedIds((prev) => {
                            const next = new Set(prev);
                            for (const id of ancestors) next.add(id);
                            return next;
                          });
                          setQuery("");
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left border border-transparent hover:bg-white/[0.04] transition-colors"
                      >
                        <Folder className="w-3.5 h-3.5 text-accent shrink-0" />
                        <span className="text-[12.5px] font-medium text-label truncate">
                          {folder.name}
                        </span>
                        {parentName && (
                          <span className="text-[10.5px] text-label-3 truncate ml-auto">
                            {parentName}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Carpetas (ocultas durante búsqueda textual para mostrar resultados planos) */}
            {!hasQuery && (
              <section
                onDragOver={(e) => {
                  e.preventDefault();
                }}
                onDrop={(e) => void handleFolderDrop(e, null)}
              >
                <div className="flex items-center justify-between mb-1.5 px-1">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-label-3">
                    <Folder className="w-3 h-3" />
                    Carpetas ({folders.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openFolderImportPicker(null)}
                      disabled={Boolean(importingFolder)}
                      title="Importar carpeta del ordenador (.docx, .md, .txt, .pdf)"
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
                    >
                      <FolderUp className="w-3.5 h-3.5 text-accent" />
                      <span>Importar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingParentId(null);
                        setNewFolderName("");
                      }}
                      title="Nueva carpeta"
                      className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {importingFolder && (
                  <div className="mb-2 rounded-lg bg-accent/12 border border-accent/25 px-2.5 py-1.5 flex items-center gap-2 text-[11.5px] text-accent">
                    <LoaderCircle className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">{importingFolder}</span>
                  </div>
                )}

                {creatingParentId === null && (
                  <form onSubmit={(e) => void submitNewFolder(e)} className="mb-2 px-1">
                    <input
                      type="text"
                      autoFocus
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onBlur={() => {
                        if (!newFolderName.trim()) setCreatingParentId("none");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setCreatingParentId("none");
                      }}
                      placeholder="Nombre de la carpeta…"
                      className="w-full rounded-lg bg-surface border border-accent/60 px-2.5 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none"
                    />
                  </form>
                )}

                {rootFolders.length > 0 && (
                  <div className="space-y-0.5">
                    {rootFolders.map((folder) => renderFolderNode(folder, 0))}
                  </div>
                )}
              </section>
            )}

            {/* Apuntes (raíz o resultados de búsqueda) */}
            <section
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverRootNotes(true);
              }}
              onDragLeave={() => setDragOverRootNotes(false)}
              onDrop={(e) => void handleFolderDrop(e, null)}
              className={cn(
                "rounded-xl transition-colors",
                dragOverRootNotes && "ring-1 ring-accent/70 bg-accent/10 p-1.5 -m-1.5",
              )}
            >
              <div className="flex items-center justify-between mb-1.5 px-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-label-3">
                  <StickyNote className="w-3 h-3" />
                  Documentos ({hasQuery ? filteredNotes.length : rootNotes.length})
                </span>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => mdFileInputRef.current?.click()}
                    disabled={Boolean(importingFolder)}
                    title="Importar archivos Word (.docx), texto (.txt, .rtf) o Markdown (.md)"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
                  >
                    <FileUp className="w-3 h-3 text-accent" />
                    <span>Subir</span>
                  </button>
                  {onCreateWordDoc && (
                    <button
                      type="button"
                      onClick={() => onCreateWordDoc(null)}
                      title="Nuevo documento tipo Word (editor visual)"
                      className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                    >
                      <FileText className="w-3 h-3 text-accent" />
                      <span>Word</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onCreateNote(null)}
                    title="Nuevo apunte Markdown"
                    className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Apunte</span>
                  </button>
                </div>
              </div>

              {(hasQuery ? filteredNotes : rootNotes).length === 0 ? (
                hasQuery ? (
                  <p className="text-[12px] text-label-3 px-2 py-2">Sin resultados.</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => mdFileInputRef.current?.click()}
                    disabled={Boolean(importingFolder)}
                    className="w-full rounded-xl border border-dashed border-white/[0.1] hover:border-white/[0.2] py-3 px-2 text-center text-[12px] text-label-3 hover:text-label-2 disabled:opacity-50 transition-colors"
                  >
                    {folders.length > 0
                      ? "Importar o arrastrar Word, .txt o .md"
                      : "Arrastra o importa Word (.docx), .txt o .md"}
                  </button>
                )
              ) : (
                <div className="space-y-1">
                  {(hasQuery ? filteredNotes : rootNotes).map((note) =>
                    renderNoteRow(note, hasQuery),
                  )}
                </div>
              )}
            </section>

            {/* PDFs (raíz o resultados de búsqueda) */}
            <section
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverRootPdf(true);
              }}
              onDragLeave={() => setDragOverRootPdf(false)}
              onDrop={(e) => void handleFolderDrop(e, null)}
              className={cn(
                "rounded-xl transition-colors",
                dragOverRootPdf && "ring-1 ring-accent bg-accent/10 p-1.5 -m-1.5",
              )}
            >
              <div className="flex items-center justify-between mb-1.5 px-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-label-3">
                  <FolderOpen className="w-3 h-3" />
                  PDFs ({hasQuery ? filteredPdfs.length : rootPdfs.length})
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingPdf}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>{uploadingPdf ? "Subiendo…" : "Subir"}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) onUploadPdfs(e.target.files, null);
                    e.target.value = "";
                  }}
                />
              </div>

              {(hasQuery ? filteredPdfs : rootPdfs).length === 0 ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full rounded-xl border border-dashed border-white/[0.1] hover:border-white/[0.2] py-3 px-2 text-center text-[12px] text-label-3 hover:text-label-2 transition-colors"
                >
                  {hasQuery ? "Ningún PDF coincide." : "Arrastra PDFs o carpetas aquí"}
                </button>
              ) : (
                <div className="space-y-1">
                  {(hasQuery ? filteredPdfs : rootPdfs).map((pdf) =>
                    renderPdfRow(pdf, hasQuery),
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
