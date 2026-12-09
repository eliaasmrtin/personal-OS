"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  FolderInput,
  GraduationCap,
  Layers,
  ListChecks,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Modal } from "@/components/ui/Modal";
import {
  applyScienceBach2Preset,
  calculatePauProjection,
  clampPauTarget,
  clampScore,
  computeGradeTrend,
  GRADE_TERM_META,
  GRADE_TERMS,
  guessPauMetaForSubjectName,
  mergeStudySubjectsIntoGrades,
  parseDecimalInput,
  useAcademicGrades,
} from "@/lib/grades";
import type {
  GradeEntry,
  GradeStage,
  GradeSubject,
  GradeTerm,
  PauSpecificWeight,
  Subject,
} from "@/lib/types";
import { cn, getLocalDateKey, uid } from "@/lib/utils";

interface GradesWorkspaceProps {
  studySubjects?: Subject[];
}

const SUBJECT_COLORS = [
  "#0A84FF",
  "#BF5AF2",
  "#30D158",
  "#FF9F0A",
  "#40C8E0",
  "#FF375F",
  "#5E5CE6",
  "#FFD60A",
] as const;

function scoreToneClass(score: number | null, pace: number): string {
  if (score === null) return "text-label-3";
  if (score >= pace) return "text-sys-green";
  if (score >= pace - 0.6) return "text-accent";
  if (score >= 5) return "text-sys-orange";
  return "text-sys-red";
}

function scoreBarColor(score: number, pace: number): string {
  if (score >= pace) return "#30D158";
  if (score >= pace - 0.6) return "#0A84FF";
  if (score >= 5) return "#FF9F0A";
  return "#FF453A";
}

function formatScore(val: number | null, digits = 2): string {
  if (val === null || !Number.isFinite(val)) return "—";
  return val.toFixed(digits);
}

// -----------------------------------------------------------------------------
// Modal para crear / editar una calificación
// -----------------------------------------------------------------------------

interface GradeEntryModalProps {
  open: boolean;
  subjects: GradeSubject[];
  defaultSubjectId: string | null;
  editing: GradeEntry | null;
  onClose: () => void;
  onSave: (data: {
    id?: string;
    subjectId: string;
    newSubjectName?: string;
    title: string;
    score: number;
    weight: number;
    term: GradeTerm;
    date: string;
    notes: string;
  }) => void;
}

function GradeEntryModal({
  open,
  subjects,
  defaultSubjectId,
  editing,
  onClose,
  onSave,
}: GradeEntryModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Editar nota" : "Registrar nueva nota"}
      subtitle="Añade exámenes parciales, evaluaciones, notas finales o simulacros PAU."
      maxWidthClass="max-w-md"
    >
      {open && (
        <GradeEntryForm
          key={editing?.id ?? `new:${defaultSubjectId ?? ""}`}
          subjects={subjects}
          defaultSubjectId={defaultSubjectId}
          editing={editing}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}

function GradeEntryForm({
  subjects,
  defaultSubjectId,
  editing,
  onClose,
  onSave,
}: Omit<GradeEntryModalProps, "open">) {
  const [subjectId, setSubjectId] = useState<string>(
    editing?.subjectId ?? defaultSubjectId ?? subjects[0]?.id ?? "__new__",
  );
  const [newSubjectName, setNewSubjectName] = useState("");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [scoreStr, setScoreStr] = useState(editing ? String(editing.score) : "");
  const [weightStr, setWeightStr] = useState(editing ? String(editing.weight) : "1");
  const [term, setTerm] = useState<GradeTerm>(editing?.term ?? "1ev");
  const [date, setDate] = useState(editing?.date ?? getLocalDateKey());
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsedScore = parseDecimalInput(scoreStr);
    if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 10) {
      setError("Introduce una nota válida entre 0 y 10 (ej. 8,75).");
      return;
    }

    const parsedWeight = parseDecimalInput(weightStr || "1");
    if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) {
      setError("El peso debe ser mayor que 0 (usa 1 si todas pesan igual).");
      return;
    }

    if (subjectId === "__new__" && !newSubjectName.trim()) {
      setError("Escribe el nombre de la asignatura.");
      return;
    }

    onSave({
      id: editing?.id,
      subjectId,
      newSubjectName: subjectId === "__new__" ? newSubjectName.trim() : undefined,
      title: title.trim() || GRADE_TERM_META[term].label,
      score: clampScore(parsedScore),
      weight: Math.min(1000, parsedWeight),
      term,
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getLocalDateKey(),
      notes: notes.trim(),
    });
    onClose();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-[12px] font-medium text-label-2">Asignatura</span>
        <select
          value={subjectId}
          onChange={(e) => setSubjectId(e.target.value)}
          className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label focus:outline-none focus:border-accent"
        >
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.stage === "1bach" ? "1.º Bach" : "2.º Bach"})
            </option>
          ))}
          <option value="__new__">+ Crear asignatura nueva…</option>
        </select>
      </label>

      {subjectId === "__new__" && (
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Nombre de la asignatura</span>
          <input
            type="text"
            value={newSubjectName}
            onChange={(e) => setNewSubjectName(e.target.value)}
            placeholder="Ej. Matemáticas II"
            autoFocus
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
        </label>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Nota (0 – 10)</span>
          <input
            type="text"
            inputMode="decimal"
            required
            value={scoreStr}
            onChange={(e) => setScoreStr(e.target.value)}
            placeholder="Ej. 9,25"
            autoFocus={subjectId !== "__new__"}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[14px] font-mono tabular-nums text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">
            Peso <span className="text-label-3 font-normal">(1 = igual, o %)</span>
          </span>
          <input
            type="text"
            inputMode="decimal"
            value={weightStr}
            onChange={(e) => setWeightStr(e.target.value)}
            placeholder="1 o 40"
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[14px] font-mono tabular-nums text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-[12px] font-medium text-label-2">Concepto / Examen</span>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Ej. Parcial Integrales, Examen 1.ª Ev…"
          className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
        />
      </label>

      <div className="space-y-1.5">
        <span className="block text-[12px] font-medium text-label-2">Bloque / Evaluación</span>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
          {GRADE_TERMS.map((t) => {
            const meta = GRADE_TERM_META[t];
            const active = term === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTerm(t)}
                className={cn(
                  "rounded-lg border px-2 py-1.5 text-[11.5px] font-medium transition-colors",
                  active
                    ? "bg-accent/18 border-accent/50 text-accent"
                    : "bg-surface border-white/[0.08] text-label-2 hover:text-label",
                )}
              >
                {meta.shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Fecha</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label focus:outline-none focus:border-accent"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Comentario (opcional)</span>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ej. Error tonto en signo"
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
        </label>
      </div>

      {error && (
        <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-semibold text-white transition-colors"
        >
          {editing ? "Guardar cambios" : "Guardar nota"}
        </button>
      </div>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Modal para crear / editar asignatura en el expediente
// -----------------------------------------------------------------------------

interface GradeSubjectModalProps {
  open: boolean;
  editing: GradeSubject | null;
  onClose: () => void;
  onSave: (data: {
    id?: string;
    name: string;
    color: string;
    stage: GradeStage;
    inPauAcceso: boolean;
    pauWeight: PauSpecificWeight;
    includeInAverage: boolean;
  }) => void;
}

function GradeSubjectModal({ open, editing, onClose, onSave }: GradeSubjectModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Configurar asignatura" : "Nueva asignatura de notas"}
      subtitle="Define si pertenece a 1.º o 2.º de Bachillerato y cómo pondera en la PAU."
      maxWidthClass="max-w-md"
    >
      {open && (
        <GradeSubjectForm
          key={editing?.id ?? "new-subject"}
          editing={editing}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}

function GradeSubjectForm({
  editing,
  onClose,
  onSave,
}: Omit<GradeSubjectModalProps, "open">) {
  const [name, setName] = useState(editing?.name ?? "");
  const [color, setColor] = useState(editing?.color ?? "#0A84FF");
  const [stage, setStage] = useState<GradeStage>(editing?.stage ?? "2bach");
  const [inPauAcceso, setInPauAcceso] = useState(editing?.inPauAcceso ?? false);
  const [pauWeight, setPauWeight] = useState<PauSpecificWeight>(editing?.pauWeight ?? 0);
  const [includeInAverage, setIncludeInAverage] = useState(editing?.includeInAverage ?? true);
  const [error, setError] = useState<string | null>(null);

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!editing) {
      const guessed = guessPauMetaForSubjectName(nextName);
      setInPauAcceso(guessed.inPauAcceso);
      setPauWeight(guessed.pauWeight);
      setColor(guessed.color);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Escribe el nombre de la asignatura.");
      return;
    }
    onSave({
      id: editing?.id,
      name: name.trim(),
      color,
      stage,
      inPauAcceso: stage === "2bach" ? inPauAcceso : false,
      pauWeight: stage === "2bach" ? pauWeight : 0,
      includeInAverage,
    });
    onClose();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-[12px] font-medium text-label-2">Nombre</span>
        <input
          type="text"
          required
          autoFocus
          value={name}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder="Ej. Matemáticas II, Física, Lengua II…"
          className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
        />
      </label>

      <div className="space-y-1.5">
        <span className="block text-[12px] font-medium text-label-2">Curso</span>
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface p-1 border border-white/[0.08]">
          {(
            [
              { id: "2bach", label: "2.º Bachillerato" },
              { id: "1bach", label: "1.º Bachillerato" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStage(item.id)}
              className={cn(
                "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                stage === item.id ? "bg-elevated-2 text-label" : "text-label-2 hover:text-label",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {stage === "2bach" && (
        <>
          <div className="space-y-1.5">
            <span className="block text-[12px] font-medium text-label-2">
              Ponderación Fase Específica PAU
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { w: 0 as PauSpecificWeight, label: "No pondera (0)" },
                  { w: 0.1 as PauSpecificWeight, label: "× 0,1" },
                  { w: 0.2 as PauSpecificWeight, label: "× 0,2" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.w}
                  type="button"
                  onClick={() => setPauWeight(opt.w)}
                  className={cn(
                    "rounded-lg border px-2.5 py-2 text-[12px] font-medium transition-colors",
                    pauWeight === opt.w
                      ? "bg-sys-purple/18 border-sys-purple/45 text-sys-purple"
                      : "bg-surface border-white/[0.08] text-label-2 hover:text-label",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl bg-surface border border-white/[0.08] p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={inPauAcceso}
              onChange={(e) => setInPauAcceso(e.target.checked)}
              className="mt-0.5 accent-accent"
            />
            <span className="text-[12.5px] text-label-2 leading-snug">
              <strong className="text-label block">Entra en Fase de Acceso (obligatoria PAU)</strong>
              Marca las 4 materias troncales de examen obligatorio (Lengua, Historia/Filosofía,
              Idioma y Modalidad).
            </span>
          </label>
        </>
      )}

      <label className="flex items-center gap-2.5 rounded-xl bg-surface border border-white/[0.08] px-3 py-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={includeInAverage}
          onChange={(e) => setIncludeInAverage(e.target.checked)}
          className="accent-accent"
        />
        <span className="text-[12.5px] text-label-2">
          Incluir en la Nota Media de Bachillerato (NMB)
        </span>
      </label>

      <div className="space-y-1.5">
        <span className="block text-[12px] font-medium text-label-2">Color</span>
        <div className="flex items-center gap-2 flex-wrap">
          {SUBJECT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={`Color ${c}`}
              className={cn(
                "w-6 h-6 rounded-full transition-transform",
                color === c ? "ring-2 ring-white scale-110" : "opacity-75 hover:opacity-100",
              )}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-semibold text-white transition-colors"
        >
          {editing ? "Guardar cambios" : "Crear asignatura"}
        </button>
      </div>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Workspace principal de Notas y Simulador PAU
// -----------------------------------------------------------------------------

export function GradesWorkspace({ studySubjects = [] }: GradesWorkspaceProps) {
  const [state, setState] = useAcademicGrades();

  const [entryModal, setEntryModal] = useState<{
    open: boolean;
    defaultSubjectId: string | null;
    editing: GradeEntry | null;
  }>({ open: false, defaultSubjectId: null, editing: null });

  const [subjectModal, setSubjectModal] = useState<{
    open: boolean;
    editing: GradeSubject | null;
  }>({ open: false, editing: null });

  const [deletingSubject, setDeletingSubject] = useState<GradeSubject | null>(null);
  const [targetInput, setTargetInput] = useState<string | null>(null);
  const [bach1Input, setBach1Input] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<"subjects" | "trend">("subjects");
  const [listMode, setListMode] = useState<"by_subject" | "timeline">("by_subject");
  const [termFilter, setTermFilter] = useState<"all" | GradeTerm>("all");
  const [stageFilter, setStageFilter] = useState<"all" | GradeStage>("all");
  const [showPauSettings, setShowPauSettings] = useState(false);

  const projection = useMemo(() => calculatePauProjection(state), [state]);
  const subjectMap = useMemo(
    () => new Map(state.subjects.map((s) => [s.id, s])),
    [state.subjects],
  );

  const trendData = useMemo(() => computeGradeTrend(state.entries), [state.entries]);

  const subjectChartData = useMemo(
    () =>
      projection.subjectSummaries
        .filter((s) => s.courseAverage !== null || s.effectivePauScore !== null)
        .map((s) => {
          const score = s.courseAverage ?? s.effectivePauScore ?? 0;
          return {
            id: s.subject.id,
            name: s.subject.name.length > 14 ? `${s.subject.name.slice(0, 13)}…` : s.subject.name,
            fullName: s.subject.name,
            score: Math.round(score * 100) / 100,
            pauScore:
              s.effectivePauScore !== null ? Math.round(s.effectivePauScore * 100) / 100 : null,
            color: scoreBarColor(score, projection.paceGradePerSubject),
          };
        }),
    [projection.paceGradePerSubject, projection.subjectSummaries],
  );

  const pauSimulatorSubjects = useMemo(
    () =>
      projection.subjectSummaries.filter(
        (s) => s.subject.inPauAcceso || s.subject.pauWeight > 0,
      ),
    [projection.subjectSummaries],
  );

  const filteredSummaries = useMemo(() => {
    return projection.subjectSummaries.filter((s) => {
      if (stageFilter !== "all" && s.subject.stage !== stageFilter) return false;
      if (termFilter !== "all" && !s.entries.some((e) => e.term === termFilter)) {
        return false;
      }
      return true;
    });
  }, [projection.subjectSummaries, stageFilter, termFilter]);

  const timelineEntries = useMemo(() => {
    return state.entries
      .filter((e) => {
        const subj = subjectMap.get(e.subjectId);
        if (!subj) return false;
        if (stageFilter !== "all" && subj.stage !== stageFilter) return false;
        if (termFilter !== "all" && e.term !== termFilter) return false;
        return true;
      })
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [stageFilter, state.entries, subjectMap, termFilter]);

  function handleSaveEntry(data: {
    id?: string;
    subjectId: string;
    newSubjectName?: string;
    title: string;
    score: number;
    weight: number;
    term: GradeTerm;
    date: string;
    notes: string;
  }) {
    setState((prev) => {
      let targetSubjectId = data.subjectId;
      let nextSubjects = prev.subjects;

      if (targetSubjectId === "__new__" && data.newSubjectName) {
        const guessed = guessPauMetaForSubjectName(data.newSubjectName);
        const createdSubj: GradeSubject = {
          id: uid(),
          name: data.newSubjectName,
          color: guessed.color,
          stage: "2bach",
          inPauAcceso: guessed.inPauAcceso,
          pauWeight: guessed.pauWeight,
          includeInAverage: true,
          pauSimulatedScore: null,
          linkedSubjectId: null,
          position: prev.subjects.length,
        };
        targetSubjectId = createdSubj.id;
        nextSubjects = [...prev.subjects, createdSubj];
      }

      const now = new Date().toISOString();
      let nextEntries: GradeEntry[];
      if (data.id) {
        nextEntries = prev.entries.map((e) =>
          e.id === data.id
            ? {
                ...e,
                subjectId: targetSubjectId,
                title: data.title,
                score: data.score,
                weight: data.weight,
                term: data.term,
                date: data.date,
                notes: data.notes || undefined,
                updatedAt: now,
              }
            : e,
        );
      } else {
        const created: GradeEntry = {
          id: uid(),
          subjectId: targetSubjectId,
          title: data.title,
          score: data.score,
          weight: data.weight,
          term: data.term,
          date: data.date,
          notes: data.notes || undefined,
          createdAt: now,
          updatedAt: now,
        };
        nextEntries = [created, ...prev.entries];
      }

      return { ...prev, subjects: nextSubjects, entries: nextEntries };
    });
  }

  function handleSaveSubject(data: {
    id?: string;
    name: string;
    color: string;
    stage: GradeStage;
    inPauAcceso: boolean;
    pauWeight: PauSpecificWeight;
    includeInAverage: boolean;
  }) {
    setState((prev) => {
      if (data.id) {
        return {
          ...prev,
          subjects: prev.subjects.map((s) =>
            s.id === data.id
              ? {
                  ...s,
                  name: data.name,
                  color: data.color,
                  stage: data.stage,
                  inPauAcceso: data.inPauAcceso,
                  pauWeight: data.pauWeight,
                  includeInAverage: data.includeInAverage,
                }
              : s,
          ),
        };
      }
      const created: GradeSubject = {
        id: uid(),
        name: data.name,
        color: data.color,
        stage: data.stage,
        inPauAcceso: data.inPauAcceso,
        pauWeight: data.pauWeight,
        includeInAverage: data.includeInAverage,
        pauSimulatedScore: null,
        linkedSubjectId: null,
        position: prev.subjects.length,
      };
      return { ...prev, subjects: [...prev.subjects, created] };
    });
  }

  function handleDeleteEntry(entryId: string) {
    setState((prev) => ({
      ...prev,
      entries: prev.entries.filter((e) => e.id !== entryId),
    }));
  }

  function handleDeleteSubject(subjectId: string) {
    setState((prev) => ({
      ...prev,
      subjects: prev.subjects.filter((s) => s.id !== subjectId),
      entries: prev.entries.filter((e) => e.subjectId !== subjectId),
    }));
  }

  function commitTargetScore(raw: string) {
    setTargetInput(null);
    const parsed = parseDecimalInput(raw);
    if (!Number.isFinite(parsed)) return;
    setState((prev) => ({
      ...prev,
      pau: { ...prev.pau, targetScore: clampPauTarget(parsed) },
    }));
  }

  function commitBach1Average(raw: string) {
    setBach1Input(null);
    const trimmed = raw.trim();
    if (!trimmed) {
      setState((prev) => ({
        ...prev,
        pau: { ...prev.pau, bach1Average: null },
      }));
      return;
    }
    const parsed = parseDecimalInput(trimmed);
    if (!Number.isFinite(parsed)) return;
    setState((prev) => ({
      ...prev,
      pau: { ...prev.pau, bach1Mode: "direct", bach1Average: clampScore(parsed) },
    }));
  }

  const displayedTarget =
    targetInput !== null ? targetInput : state.pau.targetScore.toFixed(2);
  const displayedBach1 =
    bach1Input !== null
      ? bach1Input
      : state.pau.bach1Average !== null
        ? state.pau.bach1Average.toFixed(2)
        : "";

  const projectedPct14 =
    projection.projectedTotal !== null
      ? Math.min(100, (projection.projectedTotal / 14) * 100)
      : 0;
  const targetMarkerPct = Math.min(100, (projection.targetScore / 14) * 100);
  const bachSegmentPct = (projection.bachContribution / 14) * 100;
  const accesoSegmentPct = (projection.accesoContribution / 14) * 100;
  const specificSegmentPct = (projection.specificContribution / 14) * 100;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-base">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 pb-14 animate-fade-in">
        {/* Cabecera */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-label">
              Notas y Simulador PAU
            </h1>
            <p className="text-[13px] text-label-2 mt-0.5">
              Registra tus calificaciones por evaluación y calcula en tiempo real cómo vas hacia tu
              objetivo sobre 14.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowPauSettings((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12.5px] font-medium transition-colors",
                showPauSettings
                  ? "bg-white/[0.08] border-white/[0.16] text-label"
                  : "bg-surface hover:bg-elevated border-white/[0.08] text-label-2 hover:text-label",
              )}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Ajustes PAU</span>
            </button>

            <button
              type="button"
              onClick={() => setSubjectModal({ open: true, editing: null })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-surface hover:bg-elevated border border-white/[0.09] px-3 py-2 text-[12.5px] font-medium text-label transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-accent" />
              <span>Asignatura</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setEntryModal({
                  open: true,
                  defaultSubjectId: state.subjects[0]?.id ?? null,
                  editing: null,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-3.5 py-2 text-[13px] font-semibold text-white shadow-lg shadow-accent/20 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Añadir nota</span>
            </button>
          </div>
        </div>

        {/* Ajustes rápidos PAU (colapsable) */}
        {showPauSettings && (
          <div className="rounded-2xl bg-surface border border-white/[0.08] p-4 sm:p-5 space-y-4 animate-fade-in">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-label">
                Configuración del cálculo PAU / Selectividad
              </h2>
              {studySubjects.length > 0 && (
                <button
                  type="button"
                  onClick={() => setState((prev) => mergeStudySubjectsIntoGrades(prev, studySubjects))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                >
                  <FolderInput className="w-3.5 h-3.5 text-accent" />
                  <span>Importar asignaturas de Estudio</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-[11.5px] font-medium text-label-2">
                  Grado / meta (opcional)
                </span>
                <input
                  type="text"
                  value={state.pau.targetDegree}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      pau: { ...prev.pau, targetDegree: e.target.value },
                    }))
                  }
                  placeholder="Ej. Doble Grado Informática y Matemáticas"
                  className="w-full rounded-lg bg-canvas border border-white/[0.08] px-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11.5px] font-medium text-label-2">
                  Origen de 1.º Bachillerato
                </span>
                <select
                  value={state.pau.bach1Mode}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      pau: {
                        ...prev.pau,
                        bach1Mode: e.target.value === "subjects" ? "subjects" : "direct",
                      },
                    }))
                  }
                  className="w-full rounded-lg bg-canvas border border-white/[0.08] px-3 py-1.5 text-[12.5px] text-label focus:outline-none focus:border-accent"
                >
                  <option value="direct">Media final directa (ej. 9,15)</option>
                  <option value="subjects">Calcular desde asignaturas de 1.º</option>
                </select>
              </label>

              <label className="flex items-center gap-2.5 rounded-xl bg-canvas border border-white/[0.08] px-3 py-2 cursor-pointer self-end">
                <input
                  type="checkbox"
                  checked={state.pau.hasCoOfficialLanguage}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      pau: { ...prev.pau, hasCoOfficialLanguage: e.target.checked },
                    }))
                  }
                  className="accent-accent"
                />
                <span className="text-[12px] text-label-2">
                  Comunidad con lengua cooficial (5 en Acceso)
                </span>
              </label>
            </div>
          </div>
        )}

        {/* Tarjeta Hero: Objetivo PAU (13.00) y Proyección Real */}
        <section className="rounded-2xl bg-surface border border-white/[0.08] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sys-purple/15 border border-sys-purple/30 px-2.5 py-0.5 text-[11px] font-semibold text-sys-purple">
                  <Award className="w-3.5 h-3.5" />
                  <span>OBJETIVO PAU / ADMISIÓN</span>
                </span>
                {state.pau.targetDegree && (
                  <span className="text-[12px] text-label-2 truncate">
                    {state.pau.targetDegree}
                  </span>
                )}
              </div>

              <div className="flex items-baseline gap-3 flex-wrap">
                <div className="flex items-baseline gap-1.5">
                  <span
                    className={cn(
                      "font-display text-3xl sm:text-4xl font-semibold tabular-nums tracking-tight",
                      projection.projectedTotal === null
                        ? "text-label-2"
                        : projection.status === "exceeded" || projection.status === "on_track"
                          ? "text-sys-green"
                          : projection.status === "close"
                            ? "text-accent"
                            : "text-sys-orange",
                    )}
                  >
                    {formatScore(projection.projectedTotal)}
                  </span>
                  <span className="text-[15px] text-label-3 font-mono">/ 14,00</span>
                </div>

                {projection.deltaToTarget !== null && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold tabular-nums border",
                      projection.deltaToTarget >= 0
                        ? "bg-sys-green/12 border-sys-green/30 text-sys-green"
                        : projection.deltaToTarget >= -0.6
                          ? "bg-accent/12 border-accent/30 text-accent"
                          : "bg-sys-orange/12 border-sys-orange/30 text-sys-orange",
                    )}
                  >
                    {projection.deltaToTarget >= 0 ? "+" : ""}
                    {projection.deltaToTarget.toFixed(2)} vs {projection.targetScore.toFixed(2)}
                  </span>
                )}

                {projection.hasAnyManualSimulation && (
                  <span className="rounded-full bg-sys-purple/15 border border-sys-purple/30 px-2.5 py-0.5 text-[11px] font-medium text-sys-purple">
                    Con simulación manual activa
                  </span>
                )}
              </div>
            </div>

            {/* Control editable de Objetivo PAU */}
            <div className="rounded-xl bg-canvas border border-white/[0.08] p-3 flex flex-col gap-2 min-w-[210px]">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-label-2">
                  <Target className="w-3.5 h-3.5 text-accent" />
                  <span>Tu objetivo PAU</span>
                </span>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label="Objetivo PAU sobre 14"
                    value={displayedTarget}
                    onChange={(e) => setTargetInput(e.target.value)}
                    onBlur={(e) => commitTargetScore(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.currentTarget.blur();
                      }
                    }}
                    className="w-16 rounded-lg bg-surface border border-white/[0.1] px-2 py-1 text-right text-[13.5px] font-mono font-semibold tabular-nums text-label focus:outline-none focus:border-accent"
                  />
                  <span className="text-[11.5px] text-label-3 font-mono">/ 14</span>
                </div>
              </div>

              <div className="flex items-center gap-1">
                {[12.5, 13, 13.5, 14].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setTargetInput(null);
                      setState((prev) => ({
                        ...prev,
                        pau: { ...prev.pau, targetScore: preset },
                      }));
                    }}
                    className={cn(
                      "flex-1 rounded-md py-1 text-[11px] font-mono transition-colors",
                      Math.abs(projection.targetScore - preset) < 0.01
                        ? "bg-accent text-white font-semibold"
                        : "bg-surface text-label-2 hover:text-label hover:bg-elevated",
                    )}
                  >
                    {preset.toFixed(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Barra segmentada sobre 14 con marcador del objetivo */}
          <div className="space-y-1.5">
            <div className="relative h-3 w-full rounded-full bg-white/[0.06] overflow-visible">
              <div className="h-full w-full rounded-full overflow-hidden flex">
                {projection.projectedTotal !== null ? (
                  <>
                    <div
                      className="h-full bg-accent transition-all duration-500"
                      style={{ width: `${bachSegmentPct}%` }}
                      title={`Bachillerato (60%): ${projection.bachContribution.toFixed(2)} pts`}
                    />
                    <div
                      className="h-full bg-sys-teal transition-all duration-500"
                      style={{ width: `${accesoSegmentPct}%` }}
                      title={`Fase Acceso (40%): ${projection.accesoContribution.toFixed(2)} pts`}
                    />
                    <div
                      className="h-full bg-sys-purple transition-all duration-500"
                      style={{ width: `${specificSegmentPct}%` }}
                      title={`Fase Específica: ${projection.specificContribution.toFixed(2)} pts`}
                    />
                  </>
                ) : (
                  <div
                    className="h-full bg-white/[0.08]"
                    style={{ width: `${projectedPct14}%` }}
                  />
                )}
              </div>

              {/* Marcador del objetivo */}
              <div
                className="absolute -top-1 -bottom-1 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)] pointer-events-none"
                style={{ left: `${targetMarkerPct}%` }}
                aria-hidden="true"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-label-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-accent" />
                  <span>Bachillerato (60%): {projection.bachContribution.toFixed(2)}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sys-teal" />
                  <span>Fase Acceso (40%): {projection.accesoContribution.toFixed(2)}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sys-purple" />
                  <span>Específicas: +{projection.specificContribution.toFixed(2)}</span>
                </span>
              </div>
              <span className="font-mono text-label-2">
                Meta: {projection.targetScore.toFixed(2)} / 14
              </span>
            </div>
          </div>

          {/* 3 Bloques de fórmula PAU */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Bloque 1: Bachillerato (60%) */}
            <div className="rounded-xl bg-canvas/80 border border-white/[0.07] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-label">
                  1. Bachillerato (60%)
                </span>
                <span className="font-mono text-[13px] font-semibold text-accent tabular-nums">
                  {projection.bachContribution.toFixed(2)} / 6,00
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[12px]">
                <div className="rounded-lg bg-surface border border-white/[0.06] px-2.5 py-2">
                  <span className="block text-[10.5px] text-label-3">1.º Bachillerato</span>
                  {state.pau.bach1Mode === "direct" ? (
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Nota media 1.º Bachillerato"
                      value={displayedBach1}
                      placeholder="Ej. 9,10"
                      onChange={(e) => setBach1Input(e.target.value)}
                      onBlur={(e) => commitBach1Average(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                      }}
                      className="mt-0.5 w-full bg-transparent text-[14px] font-mono font-semibold tabular-nums text-label placeholder:text-label-3 focus:outline-none"
                    />
                  ) : (
                    <span className="mt-0.5 block text-[14px] font-mono font-semibold tabular-nums text-label">
                      {formatScore(projection.bach1Average)}
                    </span>
                  )}
                </div>

                <div className="rounded-lg bg-surface border border-white/[0.06] px-2.5 py-2">
                  <span className="block text-[10.5px] text-label-3">
                    2.º Bach ({projection.bach2GradedCount}/{projection.bach2TotalCount})
                  </span>
                  <span className="mt-0.5 block text-[14px] font-mono font-semibold tabular-nums text-label">
                    {formatScore(projection.bach2Average)}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11.5px] text-label-2">
                <span>
                  NMB proyectada:{" "}
                  <strong className="font-mono text-label">
                    {formatScore(projection.nmbProjected)}
                  </strong>
                </span>
                {projection.nmbEstimatedWithoutBach1 && (
                  <span className="text-[10.5px] text-sys-orange">Sin 1.º Bach aún</span>
                )}
              </div>
            </div>

            {/* Bloque 2: Fase Acceso (40%) */}
            <div className="rounded-xl bg-canvas/80 border border-white/[0.07] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-label">
                  2. Fase de Acceso (40%)
                </span>
                <span className="font-mono text-[13px] font-semibold text-sys-teal tabular-nums">
                  {projection.accesoContribution.toFixed(2)} / 4,00
                </span>
              </div>

              <div className="flex items-baseline justify-between">
                <span className="text-[22px] font-mono font-semibold tabular-nums text-label">
                  {formatScore(projection.accesoAverage)}
                </span>
                <span className="text-[11.5px] text-label-3">
                  {projection.accesoGradedCount} / {projection.expectedAccesoCount} con nota
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {projection.accesoSubjects.length > 0 ? (
                  projection.accesoSubjects.map(({ subject, score }) => (
                    <span
                      key={subject.id}
                      className="rounded-md bg-surface border border-white/[0.06] px-2 py-0.5 text-[11px] text-label-2"
                    >
                      {subject.name.split(" ")[0]}:{" "}
                      <strong className="font-mono text-label">{formatScore(score)}</strong>
                    </span>
                  ))
                ) : (
                  <span className="text-[11.5px] text-label-3">
                    Marca tus 4 materias troncales como &ldquo;Acceso&rdquo;.
                  </span>
                )}
              </div>
            </div>

            {/* Bloque 3: Fase Específica (+4 max) */}
            <div className="rounded-xl bg-canvas/80 border border-white/[0.07] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-label">
                  3. Fase Específica (+4 máx)
                </span>
                <span className="font-mono text-[13px] font-semibold text-sys-purple tabular-nums">
                  +{projection.specificContribution.toFixed(2)} / 4,00
                </span>
              </div>

              {projection.bestSpecifics.length > 0 ? (
                <div className="space-y-1.5">
                  {projection.bestSpecifics.map((c) => (
                    <div
                      key={c.subject.id}
                      className="flex items-center justify-between rounded-lg bg-surface border border-white/[0.06] px-2.5 py-1.5 text-[12px]"
                    >
                      <span className="text-label truncate pr-2">{c.subject.name}</span>
                      <span className="font-mono text-sys-purple shrink-0">
                        {c.score.toFixed(2)} × {c.weight} = +{c.contribution.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[12px] text-label-3 leading-relaxed">
                  Configura ponderación ×0,1 o ×0,2 en tus optativas/modalidad (cuentan las 2
                  mejores ≥ 5,0).
                </p>
              )}
            </div>
          </div>

          {/* Diagnóstico inteligente "¿Qué tal voy hacia el 13.00?" */}
          <div
            className={cn(
              "rounded-xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3",
              projection.status === "exceeded" || projection.status === "on_track"
                ? "bg-sys-green/10 border-sys-green/25"
                : projection.status === "close"
                  ? "bg-accent/10 border-accent/25"
                  : projection.status === "needs_push"
                    ? "bg-sys-orange/10 border-sys-orange/25"
                    : "bg-elevated/60 border-white/[0.08]",
            )}
          >
            <div className="flex items-start gap-2.5">
              {projection.status === "exceeded" || projection.status === "on_track" ? (
                <CheckCircle2 className="w-4 h-4 text-sys-green shrink-0 mt-0.5" />
              ) : projection.status === "incomplete" ? (
                <Sparkles className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle
                  className={cn(
                    "w-4 h-4 shrink-0 mt-0.5",
                    projection.status === "close" ? "text-accent" : "text-sys-orange",
                  )}
                />
              )}
              <div className="space-y-0.5 text-[12.5px]">
                <div className="font-semibold text-label">{projection.statusLabel}</div>
                <p className="text-label-2 leading-relaxed">{projection.statusDetail}</p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0 text-[11.5px] font-mono text-label-2 border-t sm:border-t-0 sm:border-l border-white/[0.08] pt-2 sm:pt-0 sm:pl-4">
              <div>
                <span className="block text-[10px] font-sans uppercase tracking-wider text-label-3">
                  Ritmo / materia
                </span>
                <span className="text-[13px] font-semibold text-label">
                  {projection.paceGradePerSubject.toFixed(2)}
                </span>
              </div>
              {projection.requiredPauAvgWithCurrentNmb !== null && (
                <div>
                  <span className="block text-[10px] font-sans uppercase tracking-wider text-label-3">
                    PAU necesaria
                  </span>
                  <span
                    className={cn(
                      "text-[13px] font-semibold",
                      projection.requiredPauAvgWithCurrentNmb > 10
                        ? "text-sys-red"
                        : "text-label",
                    )}
                  >
                    {projection.requiredPauAvgWithCurrentNmb.toFixed(2)}
                  </span>
                </div>
              )}
              {projection.maxReachableWithCurrentNmb !== null && (
                <div>
                  <span className="block text-[10px] font-sans uppercase tracking-wider text-label-3">
                    Techo actual
                  </span>
                  <span className="text-[13px] font-semibold text-label">
                    {projection.maxReachableWithCurrentNmb.toFixed(2)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Simulador "¿Y si...?" + Gráficas Recharts */}
        {state.subjects.length > 0 && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Simulador interactivo por materia PAU */}
            <div className="lg:col-span-5 rounded-2xl bg-surface border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[14.5px] font-semibold text-label">
                    Simulador &ldquo;¿Y si…?&rdquo; PAU
                  </h2>
                  <p className="text-[12px] text-label-3">
                    Ajusta notas esperadas en el examen PAU y observa el impacto al instante.
                  </p>
                </div>
                {projection.hasAnyManualSimulation && (
                  <button
                    type="button"
                    onClick={() =>
                      setState((prev) => ({
                        ...prev,
                        subjects: prev.subjects.map((s) => ({
                          ...s,
                          pauSimulatedScore: null,
                        })),
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-label-2 hover:text-label transition-colors shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Resetear</span>
                  </button>
                )}
              </div>

              {pauSimulatorSubjects.length === 0 ? (
                <p className="text-[12.5px] text-label-3 py-6 text-center">
                  Marca al menos una asignatura como &ldquo;Fase de Acceso&rdquo; o con ponderación
                  ×0,1 / ×0,2 para simular tu PAU.
                </p>
              ) : (
                <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                  {pauSimulatorSubjects.map((summary) => {
                    const subj = summary.subject;
                    const value = summary.effectivePauScore ?? 8;
                    const isManual = subj.pauSimulatedScore !== null;
                    const leverage = projection.leverageBySubject[subj.id]?.pauImpactPerPoint ?? 0;

                    return (
                      <div
                        key={subj.id}
                        className="rounded-xl bg-canvas/70 border border-white/[0.06] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: subj.color }}
                            />
                            <span className="text-[12.5px] font-medium text-label truncate">
                              {subj.name}
                            </span>
                            {subj.inPauAcceso && (
                              <span className="rounded bg-sys-teal/15 px-1.5 py-0.5 text-[10px] font-medium text-sys-teal shrink-0">
                                Acceso
                              </span>
                            )}
                            {subj.pauWeight > 0 && (
                              <span className="rounded bg-sys-purple/15 px-1.5 py-0.5 text-[10px] font-medium text-sys-purple shrink-0">
                                ×{subj.pauWeight}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {leverage > 0 && (
                              <span
                                title="Puntos sobre 14 por cada +1,00 en el examen PAU de esta materia"
                                className="text-[10.5px] font-mono text-label-3 hidden sm:inline"
                              >
                                +{leverage.toFixed(2)}/pt
                              </span>
                            )}
                            <span
                              className={cn(
                                "font-mono text-[13px] font-semibold tabular-nums",
                                isManual ? "text-sys-purple" : "text-label",
                              )}
                            >
                              {summary.effectivePauScore !== null || isManual
                                ? value.toFixed(2)
                                : "—"}
                            </span>
                            {isManual && (
                              <button
                                type="button"
                                title="Volver a nota del curso / simulacros"
                                onClick={() =>
                                  setState((prev) => ({
                                    ...prev,
                                    subjects: prev.subjects.map((item) =>
                                      item.id === subj.id
                                        ? { ...item, pauSimulatedScore: null }
                                        : item,
                                    ),
                                  }))
                                }
                                className="p-0.5 rounded text-label-3 hover:text-label"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min={0}
                            max={10}
                            step={0.05}
                            value={value}
                            aria-label={`Simular nota PAU de ${subj.name}`}
                            onChange={(e) => {
                              const nextVal = clampScore(Number(e.target.value));
                              setState((prev) => ({
                                ...prev,
                                subjects: prev.subjects.map((item) =>
                                  item.id === subj.id
                                    ? { ...item, pauSimulatedScore: nextVal }
                                    : item,
                                ),
                              }));
                            }}
                            className="flex-1 accent-sys-purple cursor-pointer"
                          />
                          <span className="text-[10px] text-label-3 w-14 text-right shrink-0">
                            {isManual
                              ? "Simulada"
                              : summary.effectivePauSource === "simulacro"
                                ? "Simulacro"
                                : summary.effectivePauSource === "curso"
                                  ? "Curso"
                                  : "Sin nota"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Gráfico de medias por asignatura o evolución temporal */}
            <div className="lg:col-span-7 rounded-2xl bg-surface border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[14.5px] font-semibold text-label">
                    {chartMode === "subjects"
                      ? "Media por asignatura vs. ritmo objetivo"
                      : "Evolución de tus calificaciones"}
                  </h2>
                  <p className="text-[12px] text-label-3">
                    Línea de referencia en {projection.paceGradePerSubject.toFixed(2)} para llegar a{" "}
                    {projection.targetScore.toFixed(2)} / 14.
                  </p>
                </div>

                <div className="inline-flex items-center rounded-xl bg-canvas p-0.5 border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setChartMode("subjects")}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      chartMode === "subjects"
                        ? "bg-elevated-2 text-label"
                        : "text-label-2 hover:text-label",
                    )}
                  >
                    <BarChart3 className="w-3.5 h-3.5 text-accent" />
                    <span>Asignaturas</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode("trend")}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      chartMode === "trend"
                        ? "bg-elevated-2 text-label"
                        : "text-label-2 hover:text-label",
                    )}
                  >
                    <TrendingUp className="w-3.5 h-3.5 text-sys-green" />
                    <span>Evolución</span>
                  </button>
                </div>
              </div>

              <div className="h-64 w-full min-w-0">
                {chartMode === "subjects" ? (
                  subjectChartData.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-[12.5px] text-label-3 text-center px-4">
                      Registra al menos una nota para visualizar la comparativa frente al ritmo de{" "}
                      {projection.paceGradePerSubject.toFixed(2)}.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={subjectChartData}
                        margin={{ top: 12, right: 12, left: -18, bottom: 8 }}
                      >
                        <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                        <XAxis
                          dataKey="name"
                          tick={{ fill: "rgba(235,235,245,0.6)", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          domain={[0, 10]}
                          ticks={[0, 2, 4, 5, 6, 8, 10]}
                          tick={{ fill: "rgba(235,235,245,0.45)", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: "rgba(255,255,255,0.04)" }}
                          contentStyle={{
                            backgroundColor: "#1c1c1e",
                            border: "1px solid rgba(255,255,255,0.12)",
                            borderRadius: "10px",
                            fontSize: "12px",
                          }}
                          formatter={(value) => [`${Number(value).toFixed(2)}`, "Media"]}
                          labelFormatter={(_label, payload) =>
                            payload?.[0]?.payload?.fullName ?? String(_label)
                          }
                        />
                        <ReferenceLine
                          y={projection.paceGradePerSubject}
                          stroke="#BF5AF2"
                          strokeDasharray="4 4"
                          label={{
                            value: `Meta ${projection.paceGradePerSubject.toFixed(2)}`,
                            fill: "#BF5AF2",
                            fontSize: 10.5,
                            position: "insideTopRight",
                          }}
                        />
                        <Bar dataKey="score" radius={[6, 6, 0, 0]} maxBarSize={42}>
                          {subjectChartData.map((entry) => (
                            <Cell key={entry.id} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )
                ) : trendData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-label-3 text-center px-4">
                    Aquí verás la evolución cronológica y la media acumulada conforme añadas
                    exámenes.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={trendData}
                      margin={{ top: 12, right: 12, left: -18, bottom: 8 }}
                    >
                      <defs>
                        <linearGradient id="gradeTrendFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0A84FF" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#0A84FF" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: "rgba(235,235,245,0.6)", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={[0, 10]}
                        ticks={[0, 2, 4, 5, 6, 8, 10]}
                        tick={{ fill: "rgba(235,235,245,0.45)", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#1c1c1e",
                          border: "1px solid rgba(255,255,255,0.12)",
                          borderRadius: "10px",
                          fontSize: "12px",
                        }}
                        formatter={(value, name) => [
                          Number(value).toFixed(2),
                          name === "score" ? "Nota" : "Media acumulada",
                        ]}
                        labelFormatter={(_l, payload) => {
                          const p = payload?.[0]?.payload;
                          return p ? `${p.title} (${p.date})` : String(_l);
                        }}
                      />
                      <ReferenceLine
                        y={projection.paceGradePerSubject}
                        stroke="#BF5AF2"
                        strokeDasharray="4 4"
                      />
                      <Area
                        type="monotone"
                        dataKey="score"
                        stroke="#0A84FF"
                        strokeWidth={2}
                        fill="url(#gradeTrendFill)"
                      />
                      <Area
                        type="monotone"
                        dataKey="runningAvg"
                        stroke="#30D158"
                        strokeWidth={2}
                        fill="none"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Sección de asignaturas y notas registradas */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15px] font-semibold text-label">
                Registro de asignaturas y notas ({state.entries.length})
              </h2>

              <div className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.08]">
                {(
                  [
                    { id: "all", label: "Todos" },
                    { id: "2bach", label: "2.º Bach" },
                    { id: "1bach", label: "1.º Bach" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStageFilter(item.id)}
                    className={cn(
                      "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                      stageFilter === item.id
                        ? "bg-elevated-2 text-label"
                        : "text-label-3 hover:text-label-2",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setTermFilter("all")}
                  className={cn(
                    "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                    termFilter === "all"
                      ? "bg-elevated-2 text-label"
                      : "text-label-3 hover:text-label-2",
                  )}
                >
                  Todas las ev.
                </button>
                {GRADE_TERMS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTermFilter(t)}
                    className={cn(
                      "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                      termFilter === t
                        ? "bg-elevated-2 text-label"
                        : "text-label-3 hover:text-label-2",
                    )}
                  >
                    {GRADE_TERM_META[t].shortLabel}
                  </button>
                ))}
              </div>
            </div>

            {state.subjects.length > 0 && (
              <div className="inline-flex items-center rounded-xl bg-surface p-0.5 border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setListMode("by_subject")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                    listMode === "by_subject"
                      ? "bg-elevated-2 text-label"
                      : "text-label-2 hover:text-label",
                  )}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Por asignaturas</span>
                </button>
                <button
                  type="button"
                  onClick={() => setListMode("timeline")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                    listMode === "timeline"
                      ? "bg-elevated-2 text-label"
                      : "text-label-2 hover:text-label",
                  )}
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  <span>Historial</span>
                </button>
              </div>
            )}
          </div>

          {/* Estado vacío inicial */}
          {state.subjects.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-white/[0.08] p-8 sm:p-10 text-center space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-accent/15 text-accent flex items-center justify-center mx-auto">
                <GraduationCap className="w-6 h-6" />
              </div>
              <div className="space-y-1.5 max-w-lg mx-auto">
                <h3 className="text-[16.5px] font-semibold text-label">
                  Empieza tu expediente hacia el {projection.targetScore.toFixed(2)} en la PAU
                </h3>
                <p className="text-[13px] text-label-2 leading-relaxed">
                  Carga tus asignaturas en un clic o añádelas manualmente. Podrás registrar parciales,
                  evaluaciones y simulacros PAU con sus pesos y ponderaciones (0,1 / 0,2).
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setState((prev) => applyScienceBach2Preset(prev))}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2.5 text-[13px] font-semibold text-white transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Cargar plantilla 2.º Bach Ciencias</span>
                </button>

                {studySubjects.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setState((prev) => mergeStudySubjectsIntoGrades(prev, studySubjects))
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-4 py-2.5 text-[13px] font-medium text-label transition-colors"
                  >
                    <BookOpen className="w-4 h-4 text-accent" />
                    <span>Importar desde Estudio ({studySubjects.length})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSubjectModal({ open: true, editing: null })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-4 py-2.5 text-[13px] font-medium text-label transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Crear asignatura manual</span>
                </button>
              </div>
            </div>
          ) : listMode === "timeline" ? (
            /* Historial cronológico plano */
            timelineEntries.length === 0 ? (
              <div className="rounded-2xl bg-surface border border-white/[0.07] p-8 text-center text-[13px] text-label-3">
                No hay notas registradas con los filtros seleccionados.
              </div>
            ) : (
              <div className="rounded-2xl bg-surface border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                {timelineEntries.map((entry) => {
                  const subj = subjectMap.get(entry.subjectId);
                  if (!subj) return null;
                  const meta = GRADE_TERM_META[entry.term];
                  return (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.02] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: subj.color }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13.5px] font-medium text-label truncate">
                              {entry.title}
                            </span>
                            <span
                              className={cn(
                                "rounded-md border px-1.5 py-0.5 text-[10px] font-medium",
                                meta.badgeClass,
                              )}
                            >
                              {meta.shortLabel}
                            </span>
                            <span className="text-[11.5px] text-label-2">{subj.name}</span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-label-3 mt-0.5">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {entry.date}
                            </span>
                            {entry.weight !== 1 && <span>· Peso {entry.weight}</span>}
                            {entry.notes && <span className="truncate">· {entry.notes}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={cn(
                            "font-mono text-[15px] font-semibold tabular-nums",
                            scoreToneClass(entry.score, projection.paceGradePerSubject),
                          )}
                        >
                          {entry.score.toFixed(2)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEntryModal({
                              open: true,
                              defaultSubjectId: entry.subjectId,
                              editing: entry,
                            })
                          }
                          title="Editar nota"
                          className="p-1.5 rounded-lg text-label-3 hover:text-label hover:bg-white/[0.06]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEntry(entry.id)}
                          title="Eliminar nota"
                          className="p-1.5 rounded-lg text-label-3 hover:text-sys-red hover:bg-sys-red/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            /* Tarjetas por asignatura */
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredSummaries.map((summary) => {
                const { subject, entries, termAverages, courseAverage } = summary;
                const visibleEntries =
                  termFilter === "all"
                    ? entries
                    : entries.filter((e) => e.term === termFilter);
                const leverage = projection.leverageBySubject[subject.id];

                return (
                  <div
                    key={subject.id}
                    className="rounded-2xl bg-surface border border-white/[0.08] p-4 sm:p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3.5">
                      {/* Cabecera asignatura */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: subject.color }}
                            />
                            <h3 className="text-[15.5px] font-semibold text-label truncate">
                              {subject.name}
                            </h3>
                            <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] text-label-2">
                              {subject.stage === "1bach" ? "1.º Bach" : "2.º Bach"}
                            </span>
                            {subject.inPauAcceso && (
                              <span className="rounded-md bg-sys-teal/15 border border-sys-teal/25 px-1.5 py-0.5 text-[10.5px] font-medium text-sys-teal">
                                PAU Acceso
                              </span>
                            )}
                            {subject.pauWeight > 0 && (
                              <span className="rounded-md bg-sys-purple/15 border border-sys-purple/25 px-1.5 py-0.5 text-[10.5px] font-medium text-sys-purple">
                                ×{subject.pauWeight}
                              </span>
                            )}
                            {!subject.includeInAverage && (
                              <span className="rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] text-label-3">
                                Fuera de NMB
                              </span>
                            )}
                          </div>

                          {leverage && (leverage.pauImpactPerPoint > 0 || leverage.bach2ImpactPerPoint > 0) && (
                            <p className="text-[11px] text-label-3 font-mono">
                              Impacto/pt: Curso +{leverage.bach2ImpactPerPoint.toFixed(2)}
                              {leverage.pauImpactPerPoint > 0
                                ? ` · PAU +${leverage.pauImpactPerPoint.toFixed(2)}`
                                : ""}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={cn(
                              "font-display text-2xl font-semibold tabular-nums",
                              scoreToneClass(courseAverage, projection.paceGradePerSubject),
                            )}
                          >
                            {formatScore(courseAverage)}
                          </span>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => setSubjectModal({ open: true, editing: subject })}
                              title="Configurar asignatura"
                              className="p-1.5 rounded-lg text-label-3 hover:text-label hover:bg-white/[0.06]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingSubject(subject)}
                              title="Eliminar asignatura"
                              className="p-1.5 rounded-lg text-label-3 hover:text-sys-red hover:bg-sys-red/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Resumen por evaluaciones */}
                      <div className="grid grid-cols-5 gap-1.5 text-center">
                        {GRADE_TERMS.map((t) => {
                          const val = termAverages[t];
                          return (
                            <div
                              key={t}
                              className="rounded-lg bg-canvas/70 border border-white/[0.05] py-1.5 px-1"
                            >
                              <div className="text-[10px] text-label-3">
                                {GRADE_TERM_META[t].shortLabel}
                              </div>
                              <div
                                className={cn(
                                  "text-[12.5px] font-mono font-semibold tabular-nums mt-0.5",
                                  val !== null ? "text-label" : "text-label-4",
                                )}
                              >
                                {formatScore(val)}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Lista de calificaciones de la asignatura */}
                      {visibleEntries.length === 0 ? (
                        <p className="text-[12px] text-label-3 py-2 text-center border border-dashed border-white/[0.07] rounded-xl">
                          Sin notas registradas todavía en esta vista.
                        </p>
                      ) : (
                        <ul className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                          {visibleEntries.map((entry) => {
                            const meta = GRADE_TERM_META[entry.term];
                            return (
                              <li
                                key={entry.id}
                                className="flex items-center justify-between gap-2 rounded-xl bg-canvas/60 border border-white/[0.05] px-3 py-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[12.5px] font-medium text-label truncate">
                                      {entry.title}
                                    </span>
                                    <span
                                      className={cn(
                                        "rounded border px-1.5 py-0.2 text-[10px] font-medium",
                                        meta.badgeClass,
                                      )}
                                    >
                                      {meta.shortLabel}
                                    </span>
                                    {entry.weight !== 1 && (
                                      <span className="text-[10.5px] font-mono text-label-3">
                                        ×{entry.weight}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-label-3 truncate">
                                    {entry.date}
                                    {entry.notes ? ` · ${entry.notes}` : ""}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <span
                                    className={cn(
                                      "font-mono text-[13.5px] font-semibold tabular-nums mr-1",
                                      scoreToneClass(
                                        entry.score,
                                        projection.paceGradePerSubject,
                                      ),
                                    )}
                                  >
                                    {entry.score.toFixed(2)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEntryModal({
                                        open: true,
                                        defaultSubjectId: subject.id,
                                        editing: entry,
                                      })
                                    }
                                    title="Editar nota"
                                    className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.06]"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteEntry(entry.id)}
                                    title="Eliminar nota"
                                    className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/10"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setEntryModal({
                          open: true,
                          defaultSubjectId: subject.id,
                          editing: null,
                        })
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.08] py-2 text-[12px] font-medium text-label transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5 text-accent" />
                      <span>Añadir nota en {subject.name}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Modal crear / editar nota */}
      <GradeEntryModal
        open={entryModal.open}
        subjects={state.subjects}
        defaultSubjectId={entryModal.defaultSubjectId}
        editing={entryModal.editing}
        onClose={() =>
          setEntryModal({ open: false, defaultSubjectId: null, editing: null })
        }
        onSave={handleSaveEntry}
      />

      {/* Modal crear / editar asignatura */}
      <GradeSubjectModal
        open={subjectModal.open}
        editing={subjectModal.editing}
        onClose={() => setSubjectModal({ open: false, editing: null })}
        onSave={handleSaveSubject}
      />

      {/* Modal confirmar borrado de asignatura */}
      <Modal
        open={deletingSubject !== null}
        onClose={() => setDeletingSubject(null)}
        title="Eliminar asignatura de notas"
        subtitle="Se borrarán también las calificaciones registradas dentro de esta asignatura (no afecta a tus apuntes ni flashcards)."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-[13px] text-label-2">
            ¿Seguro que quieres eliminar{" "}
            <strong className="text-label">{deletingSubject?.name}</strong>?
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingSubject(null)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                if (!deletingSubject) return;
                handleDeleteSubject(deletingSubject.id);
                setDeletingSubject(null);
              }}
              className="rounded-xl bg-sys-red hover:bg-sys-red/90 px-4 py-2 text-[13px] font-medium text-white"
            >
              Eliminar
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
