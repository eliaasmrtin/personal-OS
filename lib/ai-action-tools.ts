/**
 * Definición de herramientas de modificación de datos en modo híbrido:
 *   - Altas y ediciones: mode = "auto" (se aplican automáticamente con botón Deshacer).
 *   - Eliminaciones:      mode = "confirm" (muestran tarjeta de confirmación en 1 clic).
 */
import "server-only";
import type { AIToolDefinition, AIToolHandlerResult } from "./ai";
import { ASSET_CATEGORIES, TRANSACTION_CATEGORIES } from "./finance-catalog";
import type {
  AccountType,
  AIPdfAnnotationDraft,
  AIPdfAnnotationUpdate,
  AssetCategory,
  ClientAIAction,
  ExamModality,
  GradeTerm,
  TransactionCategory,
  TransactionType,
} from "./types";

import { getZonedDateKey } from "./utils";

function actionId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function todayIsoDate(timeZone?: string): string {
  return getZonedDateKey(new Date(), timeZone);
}

// =============================================================================
// Herramientas de Estudio
// =============================================================================

export const STUDY_DATA_TOOLS: AIToolDefinition[] = [
  {
    name: "create_subject",
    description:
      "Crea una nueva asignatura en el Modo Estudio (y opcionalmente un primer apunte dentro).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Nombre de la asignatura." },
        color: {
          type: "string",
          description:
            "Color hex opcional (#0A84FF, #30D158, #FF9F0A, #BF5AF2, #FF375F, #5E5CE6, #40C8E0, #FFD60A).",
        },
        icon: {
          type: "string",
          enum: [
            "sigma",
            "book-open",
            "calculator",
            "atom",
            "trending-up",
            "code",
            "brain",
            "globe",
            "landmark",
            "flask-conical",
          ],
        },
        initialNoteTitle: { type: "string", description: "Título del primer apunte (opcional)." },
        initialNoteContent: {
          type: "string",
          description: "Contenido Markdown + LaTeX del primer apunte (opcional).",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "rename_subject",
    description: "Renombra o cambia color/icono de una asignatura existente.",
    parameters: {
      type: "object",
      properties: {
        subjectIdOrName: { type: "string", description: "ID o nombre actual de la asignatura." },
        newName: { type: "string", description: "Nuevo nombre." },
        color: { type: "string" },
        icon: { type: "string" },
      },
      required: ["subjectIdOrName", "newName"],
    },
  },
  {
    name: "create_note",
    description:
      "Crea un nuevo apunte en Markdown + LaTeX dentro de la asignatura activa o la indicada.",
    parameters: {
      type: "object",
      properties: {
        subjectIdOrName: {
          type: "string",
          description: "ID o nombre de la asignatura (si se omite, usa la activa).",
        },
        title: { type: "string", description: "Título del apunte." },
        content: { type: "string", description: "Contenido completo en Markdown + LaTeX ($...$, $$...$$)." },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "update_active_note",
    description:
      "Modifica el apunte actualmente abierto en el editor (reemplazándolo por una versión mejorada/corregida o añadiendo contenido al final).",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Nuevo título (opcional, conserva el actual si se omite)." },
        mode: {
          type: "string",
          enum: ["replace", "append"],
          description: "'replace' reemplaza el contenido completo; 'append' lo añade al final.",
        },
        content: { type: "string", description: "Texto en Markdown + LaTeX." },
      },
      required: ["mode", "content"],
    },
  },
  {
    name: "delete_note",
    description:
      "Solicita confirmación al usuario para eliminar un apunte. Nunca borra sin confirmación.",
    parameters: {
      type: "object",
      properties: {
        noteIdOrTitle: { type: "string", description: "ID o título del apunte a eliminar." },
      },
      required: ["noteIdOrTitle"],
    },
  },
  {
    name: "delete_subject",
    description:
      "Solicita confirmación al usuario para eliminar una asignatura completa. Nunca borra sin confirmación.",
    parameters: {
      type: "object",
      properties: {
        subjectIdOrName: { type: "string", description: "ID o nombre de la asignatura a eliminar." },
      },
      required: ["subjectIdOrName"],
    },
  },
  {
    name: "pdf_add_annotations",
    description:
      "Dibuja o añade nuevas anotaciones vectoriales (flechas, rectángulos, elipses, líneas, cuadros de texto o trazos) sobre una página del PDF abierto en coordenadas normalizadas (0..1).",
    parameters: {
      type: "object",
      properties: {
        pdfId: { type: "string", description: "ID del PDF (opcional si es el activo)." },
        page: { type: "number", description: "Número de página (1-based)." },
        annotations: {
          type: "array",
          description: "Lista de anotaciones a añadir.",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["shape", "text", "stroke"] },
              shape: { type: "string", enum: ["line", "arrow", "rect", "ellipse"] },
              tool: { type: "string", enum: ["pen", "highlighter"] },
              x1: { type: "number" },
              y1: { type: "number" },
              x2: { type: "number" },
              y2: { type: "number" },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number" },
              text: { type: "string" },
              color: { type: "string" },
              size: { type: "number" },
              fontSize: { type: "number" },
              bg: { type: "boolean" },
              fill: { type: "boolean" },
              opacity: { type: "number" },
              points: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    x: { type: "number" },
                    y: { type: "number" },
                    p: { type: "number" },
                  },
                },
              },
            },
            required: ["kind"],
          },
        },
      },
      required: ["page", "annotations"],
    },
  },
  {
    name: "pdf_update_annotations",
    description:
      "Modifica anotaciones existentes del usuario en el PDF (cambiar color, grosor, texto, mover con dx/dy o ajustar coordenadas) usando sus IDs exactos de <anotaciones_pdf_actual>.",
    parameters: {
      type: "object",
      properties: {
        pdfId: { type: "string" },
        page: { type: "number", description: "Número de página (1-based)." },
        updates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID exacto de la anotación." },
              color: { type: "string" },
              size: { type: "number" },
              fontSize: { type: "number" },
              text: { type: "string" },
              bg: { type: "boolean" },
              fill: { type: "boolean" },
              dx: { type: "number" },
              dy: { type: "number" },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number" },
              x1: { type: "number" },
              y1: { type: "number" },
              x2: { type: "number" },
              y2: { type: "number" },
            },
            required: ["id"],
          },
        },
      },
      required: ["page", "updates"],
    },
  },
  {
    name: "pdf_replace_annotations",
    description:
      "Reemplaza trazos a mano alzada o anotaciones existentes del usuario (por ejemplo, convertir un dibujo hecho a mano en formas limpias, flechas, recuadros o cuadros de texto ordenados) en una sola operación con Deshacer.",
    parameters: {
      type: "object",
      properties: {
        pdfId: { type: "string" },
        page: { type: "number", description: "Número de página (1-based)." },
        removeIds: {
          type: "array",
          items: { type: "string" },
          description: "IDs de anotaciones del usuario a sustituir.",
        },
        add: {
          type: "array",
          description: "Nuevas anotaciones limpias a insertar.",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["shape", "text", "stroke"] },
              shape: { type: "string", enum: ["line", "arrow", "rect", "ellipse"] },
              tool: { type: "string", enum: ["pen", "highlighter"] },
              x1: { type: "number" },
              y1: { type: "number" },
              x2: { type: "number" },
              y2: { type: "number" },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number" },
              text: { type: "string" },
              color: { type: "string" },
              size: { type: "number" },
              fontSize: { type: "number" },
              bg: { type: "boolean" },
              fill: { type: "boolean" },
              opacity: { type: "number" },
              points: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    x: { type: "number" },
                    y: { type: "number" },
                    p: { type: "number" },
                  },
                },
              },
            },
            required: ["kind"],
          },
        },
      },
      required: ["page", "removeIds", "add"],
    },
  },
  {
    name: "pdf_delete_annotations",
    description:
      "Solicita confirmación al usuario para borrar anotaciones o limpiar los dibujos de una página del PDF. Nunca borra sin confirmación.",
    parameters: {
      type: "object",
      properties: {
        pdfId: { type: "string" },
        page: { type: "number", description: "Número de página (1-based)." },
        ids: {
          type: "array",
          items: { type: "string" },
          description: "IDs concretos a borrar.",
        },
        clearPage: {
          type: "boolean",
          description: "true para borrar todas las anotaciones de esa página.",
        },
      },
      required: ["page"],
    },
  },
  {
    name: "record_grade",
    description:
      "Registra una calificación académica (0 a 10) en el apartado de Notas y Simulador PAU, creando la asignatura si aún no existe.",
    parameters: {
      type: "object",
      properties: {
        subjectName: {
          type: "string",
          description: "Nombre de la asignatura (ej. 'Matemáticas II', 'Física', 'Lengua').",
        },
        title: {
          type: "string",
          description: "Nombre del examen o concepto (ej. 'Parcial Integrales', '1.ª Evaluación').",
        },
        score: { type: "number", description: "Nota obtenida sobre 10 (0 a 10)." },
        weight: {
          type: "number",
          description: "Peso relativo o porcentaje (opcional, por defecto 1).",
        },
        term: {
          type: "string",
          enum: ["1ev", "2ev", "3ev", "final", "pau_sim"],
          description: "Evaluación o bloque: '1ev', '2ev', '3ev', 'final' o 'pau_sim' (simulacro PAU).",
        },
        date: { type: "string", description: "Fecha YYYY-MM-DD (opcional, por defecto hoy)." },
        notes: { type: "string", description: "Comentario breve opcional." },
      },
      required: ["subjectName", "score"],
    },
  },
  {
    name: "update_pau_goal",
    description:
      "Actualiza el objetivo de nota PAU sobre 14, la nota media de 1.º de Bachillerato o el grado universitario objetivo.",
    parameters: {
      type: "object",
      properties: {
        targetScore: {
          type: "number",
          description: "Nota objetivo PAU sobre 14 (entre 5 y 14, por defecto 13).",
        },
        bach1Average: {
          type: "number",
          description: "Nota media final de 1.º de Bachillerato sobre 10 (opcional).",
        },
        targetDegree: {
          type: "string",
          description: "Nombre del grado o carrera objetivo (opcional).",
        },
      },
    },
  },
];

export function tryHandleStudyDataTool(
  name: string,
  args: Record<string, unknown>,
  timeZone?: string,
): AIToolHandlerResult | null {
  const str = (k: string) => (typeof args[k] === "string" ? args[k].trim() : "");

  let clientAction: ClientAIAction | null = null;

  switch (name) {
    case "create_subject": {
      const subjectName = str("name");
      if (!subjectName) return { result: { error: "Falta el nombre de la asignatura." } };
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Crear asignatura "${subjectName}"`,
        kind: "study.create_subject",
        payload: {
          name: subjectName,
          color: str("color") || undefined,
          icon: str("icon") || undefined,
          initialNoteTitle: str("initialNoteTitle") || undefined,
          initialNoteContent: typeof args.initialNoteContent === "string" ? args.initialNoteContent : undefined,
        },
      };
      break;
    }
    case "rename_subject": {
      const target = str("subjectIdOrName");
      const newName = str("newName");
      if (!target || !newName) return { result: { error: "Faltan datos para renombrar." } };
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Renombrar asignatura a "${newName}"`,
        kind: "study.rename_subject",
        payload: {
          subjectIdOrName: target,
          newName,
          color: str("color") || undefined,
          icon: str("icon") || undefined,
        },
      };
      break;
    }
    case "create_note": {
      const title = str("title") || "Nuevo apunte";
      const content = typeof args.content === "string" ? args.content : "";
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Crear apunte "${title}"`,
        kind: "study.create_note",
        payload: {
          subjectIdOrName: str("subjectIdOrName") || undefined,
          title,
          content,
        },
      };
      break;
    }
    case "update_active_note": {
      const mode = args.mode === "append" ? "append" : "replace";
      const content = typeof args.content === "string" ? args.content : "";
      if (!content) return { result: { error: "Falta el contenido del apunte." } };
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary:
          mode === "append"
            ? "Añadir contenido al apunte abierto"
            : "Actualizar el apunte abierto",
        kind: "study.update_active_note",
        payload: {
          title: str("title") || undefined,
          mode,
          content,
        },
      };
      break;
    }
    case "delete_note": {
      const target = str("noteIdOrTitle");
      if (!target) return { result: { error: "Indica qué apunte eliminar." } };
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "confirm",
        summary: `Eliminar apunte "${target}"`,
        kind: "study.delete_note",
        payload: { noteIdOrTitle: target },
      };
      break;
    }
    case "delete_subject": {
      const target = str("subjectIdOrName");
      if (!target) return { result: { error: "Indica qué asignatura eliminar." } };
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "confirm",
        summary: `Eliminar asignatura "${target}" y todo su contenido`,
        kind: "study.delete_subject",
        payload: { subjectIdOrName: target },
      };
      break;
    }
    case "pdf_add_annotations": {
      const page = typeof args.page === "number" && Number.isFinite(args.page) ? Math.max(1, Math.round(args.page)) : 1;
      const annotations = Array.isArray(args.annotations) ? (args.annotations as AIPdfAnnotationDraft[]) : [];
      if (annotations.length === 0) {
        return { result: { error: "Indica al menos una anotación en 'annotations'." } };
      }
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Añadir ${annotations.length} ${annotations.length === 1 ? "anotación" : "anotaciones"} en pág. ${page}`,
        kind: "study.pdf_add_annotations",
        payload: {
          pdfId: str("pdfId") || undefined,
          page,
          annotations,
        },
      };
      break;
    }
    case "pdf_update_annotations": {
      const page = typeof args.page === "number" && Number.isFinite(args.page) ? Math.max(1, Math.round(args.page)) : 1;
      const updates = Array.isArray(args.updates) ? (args.updates as AIPdfAnnotationUpdate[]) : [];
      if (updates.length === 0) {
        return { result: { error: "Indica al menos una actualización en 'updates'." } };
      }
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Editar ${updates.length} ${updates.length === 1 ? "anotación" : "anotaciones"} en pág. ${page}`,
        kind: "study.pdf_update_annotations",
        payload: {
          pdfId: str("pdfId") || undefined,
          page,
          updates,
        },
      };
      break;
    }
    case "pdf_replace_annotations": {
      const page = typeof args.page === "number" && Number.isFinite(args.page) ? Math.max(1, Math.round(args.page)) : 1;
      const removeIds = Array.isArray(args.removeIds)
        ? args.removeIds.filter((v): v is string => typeof v === "string")
        : [];
      const add = Array.isArray(args.add) ? (args.add as AIPdfAnnotationDraft[]) : [];
      if (removeIds.length === 0 && add.length === 0) {
        return { result: { error: "Indica removeIds o nuevas anotaciones en add." } };
      }
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Pasar a limpio / editar anotaciones de pág. ${page}`,
        kind: "study.pdf_replace_annotations",
        payload: {
          pdfId: str("pdfId") || undefined,
          page,
          removeIds,
          add,
        },
      };
      break;
    }
    case "pdf_delete_annotations": {
      const page = typeof args.page === "number" && Number.isFinite(args.page) ? Math.max(1, Math.round(args.page)) : 1;
      const ids = Array.isArray(args.ids)
        ? args.ids.filter((v): v is string => typeof v === "string")
        : undefined;
      const clearPage = Boolean(args.clearPage);
      if (!clearPage && (!ids || ids.length === 0)) {
        return { result: { error: "Indica ids a eliminar o clearPage=true." } };
      }
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "confirm",
        summary: clearPage
          ? `Borrar todas las anotaciones de la página ${page}`
          : `Borrar ${ids!.length} ${ids!.length === 1 ? "anotación" : "anotaciones"} de la página ${page}`,
        kind: "study.pdf_delete_annotations",
        payload: {
          pdfId: str("pdfId") || undefined,
          page,
          ids,
          clearPage,
        },
      };
      break;
    }
    case "update_note": {
      const target = str("noteIdOrTitle");
      const mode = args.mode === "append" ? "append" : "replace";
      const content = typeof args.content === "string" ? args.content : "";
      if (!target || !content) {
        return { result: { error: "Falta el título/ID del apunte (noteIdOrTitle) o el contenido." } };
      }
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary:
          mode === "append"
            ? `Añadir contenido al apunte "${target}"`
            : `Actualizar apunte "${target}"`,
        kind: "study.update_note",
        payload: {
          noteIdOrTitle: target,
          title: str("title") || undefined,
          mode,
          content,
        },
      };
      break;
    }
    case "create_flashcard": {
      const front = typeof args.front === "string" ? args.front.trim() : "";
      const back = typeof args.back === "string" ? args.back.trim() : "";
      if (!front || !back) {
        return { result: { error: "Faltan anverso (front) y reverso (back) de la flashcard." } };
      }
      const tags = Array.isArray(args.tags)
        ? args.tags
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            .map((t) => t.trim())
        : undefined;
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Crear flashcard "${front.slice(0, 42)}${front.length > 42 ? "…" : ""}"`,
        kind: "study.create_flashcard",
        payload: {
          subjectIdOrName: str("subjectIdOrName") || undefined,
          front,
          back,
          parentContext: str("parentContext") || undefined,
          tags,
        },
      };
      break;
    }
    case "create_exam": {
      const title = str("title");
      const examDate = /^\d{4}-\d{2}-\d{2}$/.test(str("examDate")) ? str("examDate") : todayIsoDate();
      if (!title) {
        return { result: { error: "Falta el título del examen." } };
      }
      const modalityRaw = str("modality").toLowerCase();
      const modality: ExamModality = modalityRaw === "pau" ? "pau" : "course";
      const subjectNames = Array.isArray(args.subjectNames)
        ? args.subjectNames
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            .map((s) => s.trim())
        : undefined;
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Registrar examen "${title}" (${examDate})`,
        kind: "study.create_exam",
        payload: {
          title,
          examDate,
          examTime: /^\d{2}:\d{2}$/.test(str("examTime")) ? str("examTime") : undefined,
          modality,
          subjectNames,
          notes: typeof args.notes === "string" ? args.notes.trim() : undefined,
        },
      };
      break;
    }
    case "record_grade": {
      const subjectName = str("subjectName");
      const rawScore = typeof args.score === "number" ? args.score : Number(args.score);
      if (!subjectName) {
        return { result: { error: "Falta el nombre de la asignatura (subjectName)." } };
      }
      if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > 10) {
        return { result: { error: "La nota (score) debe estar entre 0 y 10." } };
      }
      const rawWeight = typeof args.weight === "number" ? args.weight : Number(args.weight);
      const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? Math.min(1000, rawWeight) : 1;
      const rawTerm = str("term");
      const term: GradeTerm =
        rawTerm === "1ev" ||
        rawTerm === "2ev" ||
        rawTerm === "3ev" ||
        rawTerm === "final" ||
        rawTerm === "pau_sim"
          ? rawTerm
          : "1ev";
      const date = /^\d{4}-\d{2}-\d{2}$/.test(str("date")) ? str("date") : todayIsoDate(timeZone);
      const title = str("title") || `Nota (${term})`;
      const score = Math.round(rawScore * 1000) / 1000;
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary: `Registrar ${score.toFixed(2)} en ${subjectName} (${title})`,
        kind: "study.record_grade",
        payload: {
          subjectName,
          title,
          score,
          weight,
          term,
          date,
          notes: typeof args.notes === "string" ? args.notes.trim() : undefined,
        },
      };
      break;
    }
    case "update_pau_goal": {
      const hasTarget = args.targetScore !== undefined && args.targetScore !== null;
      const hasBach1 = args.bach1Average !== undefined;
      const hasDegree = typeof args.targetDegree === "string" && args.targetDegree.trim().length > 0;
      if (!hasTarget && !hasBach1 && !hasDegree) {
        return {
          result: {
            error: "Indica al menos targetScore (5..14), bach1Average (0..10) o targetDegree.",
          },
        };
      }
      let targetScore: number | undefined;
      if (hasTarget) {
        const parsed = typeof args.targetScore === "number" ? args.targetScore : Number(args.targetScore);
        if (!Number.isFinite(parsed) || parsed < 5 || parsed > 14) {
          return { result: { error: "El objetivo PAU (targetScore) debe estar entre 5 y 14." } };
        }
        targetScore = Math.round(parsed * 100) / 100;
      }
      let bach1Average: number | null | undefined;
      if (hasBach1) {
        if (args.bach1Average === null) {
          bach1Average = null;
        } else {
          const parsed =
            typeof args.bach1Average === "number" ? args.bach1Average : Number(args.bach1Average);
          if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10) {
            return { result: { error: "La media de 1.º Bachillerato debe estar entre 0 y 10." } };
          }
          bach1Average = Math.round(parsed * 1000) / 1000;
        }
      }
      const targetDegree = hasDegree ? str("targetDegree") : undefined;
      clientAction = {
        id: actionId(),
        domain: "study",
        mode: "auto",
        summary:
          targetScore !== undefined
            ? `Fijar objetivo PAU en ${targetScore.toFixed(2)} / 14`
            : "Actualizar configuración PAU",
        kind: "study.update_pau_goal",
        payload: {
          ...(targetScore !== undefined ? { targetScore } : {}),
          ...(bach1Average !== undefined ? { bach1Average } : {}),
          ...(targetDegree !== undefined ? { targetDegree } : {}),
        },
      };
      break;
    }
    default:
      return null;
  }

  return {
    statusLabel:
      clientAction.mode === "auto"
        ? `Aplicando: ${clientAction.summary}…`
        : `Preparando confirmación…`,
    clientAction,
    result:
      clientAction.mode === "auto"
        ? {
            status: "applied_on_client",
            summary: clientAction.summary,
            note: "Cambio aplicado en la aplicación con opción de Deshacer.",
          }
        : {
            status: "awaiting_user_confirmation",
            summary: clientAction.summary,
            note: "Se ha mostrado un botón de confirmación al usuario antes de eliminar.",
          },
  };
}

// =============================================================================
// Herramientas de Economía
// =============================================================================

const VALID_TX_CATEGORIES = new Set<string>(TRANSACTION_CATEGORIES);
const VALID_ASSET_CATEGORIES = new Set<string>(ASSET_CATEGORIES.map((c) => c.id));

export const FINANCE_DATA_TOOLS: AIToolDefinition[] = [
  {
    name: "create_transaction",
    description:
      "Registra un nuevo gasto o ingreso y opcionalmente actualiza el saldo de la cuenta.",
    parameters: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["expense", "income"] },
        amount: { type: "number", description: "Importe positivo en euros." },
        category: {
          type: "string",
          enum: TRANSACTION_CATEGORIES,
        },
        date: { type: "string", description: "Fecha YYYY-MM-DD (por defecto hoy)." },
        accountNameOrId: {
          type: "string",
          description: "Nombre o ID de la cuenta (opcional; por defecto la principal).",
        },
        note: { type: "string", description: "Concepto breve." },
        updateAccountBalance: {
          type: "boolean",
          description: "Si true (por defecto), descuenta/suma en el saldo de la cuenta.",
        },
      },
      required: ["type", "amount", "category"],
    },
  },
  {
    name: "update_transaction",
    description: "Edita un movimiento existente usando su transactionId del contexto.",
    parameters: {
      type: "object",
      properties: {
        transactionId: { type: "string", description: "ID del movimiento." },
        type: { type: "string", enum: ["expense", "income"] },
        amount: { type: "number" },
        category: { type: "string", enum: TRANSACTION_CATEGORIES },
        date: { type: "string" },
        note: { type: "string" },
      },
      required: ["transactionId"],
    },
  },
  {
    name: "upsert_account",
    description:
      "Actualiza el saldo/tipo de una cuenta bancaria o efectivo existente, o crea una nueva si no existe.",
    parameters: {
      type: "object",
      properties: {
        accountId: { type: "string", description: "ID si ya existe (opcional)." },
        name: { type: "string", description: "Nombre de la cuenta." },
        type: { type: "string", enum: ["checking", "savings", "cash"] },
        balance: { type: "number", description: "Saldo en euros." },
      },
      required: ["name", "balance"],
    },
  },
  {
    name: "upsert_position",
    description:
      "Añade una nueva acción/ETF/fondo a la cartera o actualiza participaciones y precio medio de una posición existente.",
    parameters: {
      type: "object",
      properties: {
        positionId: { type: "string", description: "ID si ya existe (opcional)." },
        ticker: { type: "string", description: "Símbolo de Yahoo Finance (ej. QQQ, VWCE.DE, AAPL)." },
        name: { type: "string", description: "Nombre descriptivo del activo." },
        category: {
          type: "string",
          enum: ["vanguard_all_cap", "nasdaq_100", "gold", "emerging_markets", "other"],
        },
        shares: { type: "number", description: "Número total de participaciones." },
        avgBuyPriceEur: { type: "number", description: "Precio medio de compra en EUR." },
      },
      required: ["ticker", "shares", "avgBuyPriceEur"],
    },
  },
  {
    name: "delete_transaction",
    description: "Solicita confirmación para eliminar un movimiento por su ID.",
    parameters: {
      type: "object",
      properties: {
        transactionId: { type: "string" },
      },
      required: ["transactionId"],
    },
  },
  {
    name: "delete_position",
    description: "Solicita confirmación para eliminar una posición de la cartera.",
    parameters: {
      type: "object",
      properties: {
        positionIdOrTicker: { type: "string", description: "ID o ticker de la posición." },
      },
      required: ["positionIdOrTicker"],
    },
  },
  {
    name: "delete_account",
    description: "Solicita confirmación para eliminar una cuenta de liquidez.",
    parameters: {
      type: "object",
      properties: {
        accountIdOrName: { type: "string", description: "ID o nombre de la cuenta." },
      },
      required: ["accountIdOrName"],
    },
  },
];

export function tryHandleFinanceDataTool(
  name: string,
  args: Record<string, unknown>,
  timeZone?: string,
): AIToolHandlerResult | null {
  const str = (k: string) => (typeof args[k] === "string" ? args[k].trim() : "");
  const num = (k: string) => (typeof args[k] === "number" ? args[k] : Number(args[k]));

  let clientAction: ClientAIAction | null = null;

  switch (name) {
    case "create_transaction": {
      const txType: TransactionType = args.type === "income" ? "income" : "expense";
      const amount = Math.abs(num("amount"));
      if (!Number.isFinite(amount) || amount <= 0) {
        return { result: { error: "El importe debe ser un número positivo." } };
      }
      const rawCat = str("category");
      const category: TransactionCategory = VALID_TX_CATEGORIES.has(rawCat)
        ? (rawCat as TransactionCategory)
        : txType === "income"
          ? "Ingresos"
          : "Otros";
      const date = /^\d{4}-\d{2}-\d{2}$/.test(str("date")) ? str("date") : todayIsoDate(timeZone);
      const note = str("note");
      clientAction = {
        id: actionId(),
        domain: "finance",
        mode: "auto",
        summary: `Registrar ${txType === "income" ? "ingreso" : "gasto"} de ${amount.toFixed(2)} € en ${category}${note ? ` (${note})` : ""}`,
        kind: "finance.create_transaction",
        payload: {
          type: txType,
          amount,
          category,
          date,
          accountNameOrId: str("accountNameOrId") || undefined,
          note,
          updateAccountBalance:
            typeof args.updateAccountBalance === "boolean" ? args.updateAccountBalance : true,
        },
      };
      break;
    }
    case "update_transaction": {
      const transactionId = str("transactionId");
      if (!transactionId) return { result: { error: "Falta transactionId." } };
      const rawCat = str("category");
      const amount = num("amount");
      clientAction = {
        id: actionId(),
        domain: "finance",
        mode: "auto",
        summary: `Actualizar movimiento ${transactionId.slice(0, 8)}`,
        kind: "finance.update_transaction",
        payload: {
          transactionId,
          type:
            args.type === "income" || args.type === "expense"
              ? (args.type as TransactionType)
              : undefined,
          amount: Number.isFinite(amount) && amount > 0 ? amount : undefined,
          category: VALID_TX_CATEGORIES.has(rawCat)
            ? (rawCat as TransactionCategory)
            : undefined,
          date: /^\d{4}-\d{2}-\d{2}$/.test(str("date")) ? str("date") : undefined,
          note: typeof args.note === "string" ? args.note.trim() : undefined,
        },
      };
      break;
    }
    case "upsert_account": {
      const nameVal = str("name");
      const balance = num("balance");
      if (!nameVal || !Number.isFinite(balance)) {
        return { result: { error: "Falta nombre o saldo válido de la cuenta." } };
      }
      const rawType = str("type");
      const accType: AccountType | undefined =
        rawType === "checking" || rawType === "savings" || rawType === "cash"
          ? rawType
          : undefined;
      clientAction = {
        id: actionId(),
        domain: "finance",
        mode: "auto",
        summary: `Guardar cuenta "${nameVal}" con ${balance.toFixed(2)} €`,
        kind: "finance.upsert_account",
        payload: {
          accountId: str("accountId") || undefined,
          name: nameVal,
          type: accType,
          balance,
        },
      };
      break;
    }
    case "upsert_position": {
      const ticker = str("ticker").toUpperCase();
      const shares = num("shares");
      const avgBuyPriceEur = num("avgBuyPriceEur");
      if (!ticker || !Number.isFinite(shares) || shares < 0) {
        return { result: { error: "Falta ticker o participaciones válidas." } };
      }
      const rawCat = str("category");
      const category: AssetCategory | undefined = VALID_ASSET_CATEGORIES.has(rawCat)
        ? (rawCat as AssetCategory)
        : undefined;
      clientAction = {
        id: actionId(),
        domain: "finance",
        mode: "auto",
        summary: `Guardar posición ${ticker} (${shares} part.)`,
        kind: "finance.upsert_position",
        payload: {
          positionId: str("positionId") || undefined,
          ticker,
          name: str("name") || undefined,
          category,
          shares,
          avgBuyPriceEur:
            Number.isFinite(avgBuyPriceEur) && avgBuyPriceEur >= 0 ? avgBuyPriceEur : 0,
        },
      };
      break;
    }
    case "delete_transaction": {
      const transactionId = str("transactionId");
      if (!transactionId) return { result: { error: "Falta transactionId." } };
      clientAction = {
        id: actionId(),
        domain: "finance",
        mode: "confirm",
        summary: `Eliminar movimiento (${transactionId.slice(0, 8)})`,
        kind: "finance.delete_transaction",
        payload: { transactionId },
      };
      break;
    }
    case "delete_position": {
      const target = str("positionIdOrTicker");
      if (!target) return { result: { error: "Indica el ticker o ID de la posición." } };
      clientAction = {
        id: actionId(),
        domain: "finance",
        mode: "confirm",
        summary: `Eliminar posición "${target.toUpperCase()}" de la cartera`,
        kind: "finance.delete_position",
        payload: { positionIdOrTicker: target },
      };
      break;
    }
    case "delete_account": {
      const target = str("accountIdOrName");
      if (!target) return { result: { error: "Indica el nombre o ID de la cuenta." } };
      clientAction = {
        id: actionId(),
        domain: "finance",
        mode: "confirm",
        summary: `Eliminar cuenta "${target}"`,
        kind: "finance.delete_account",
        payload: { accountIdOrName: target },
      };
      break;
    }
    default:
      return null;
  }

  return {
    statusLabel:
      clientAction.mode === "auto"
        ? `Aplicando: ${clientAction.summary}…`
        : "Preparando confirmación…",
    clientAction,
    result:
      clientAction.mode === "auto"
        ? {
            status: "applied_on_client",
            summary: clientAction.summary,
            note: "Cambio aplicado en la aplicación con opción de Deshacer.",
          }
        : {
            status: "awaiting_user_confirmation",
            summary: clientAction.summary,
            note: "Se ha mostrado al usuario un botón de confirmación antes de eliminar.",
          },
  };
}

// =============================================================================
// Herramientas de Agenda y Correo (Workspace)
// =============================================================================

export const WORKSPACE_DATA_TOOLS: AIToolDefinition[] = [
  {
    name: "create_calendar_event",
    description:
      "Crea un nuevo evento, cita, examen o bloque de estudio en el calendario del usuario.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Título claro del evento o cita." },
        date: { type: "string", description: "Fecha en formato YYYY-MM-DD." },
        startTime: { type: "string", description: "Hora de inicio HH:MM (24h). Por defecto 09:00." },
        endTime: { type: "string", description: "Hora de fin HH:MM (24h). Por defecto +1h." },
        allDay: { type: "boolean", description: "true si dura todo el día." },
        location: { type: "string", description: "Ubicación o enlace (opcional)." },
        description: { type: "string", description: "Descripción breve (opcional)." },
        colorId: {
          type: "string",
          enum: ["1", "2", "3", "5", "6", "7", "9", "11"],
          description: "Color opcional (9=azul, 3=púrpura, 2=verde, 6=naranja, 11=rojo).",
        },
      },
      required: ["title", "date"],
    },
  },
  {
    name: "update_calendar_event",
    description:
      "Modifica o reprograma una cita o evento existente usando su ID o título exacto.",
    parameters: {
      type: "object",
      properties: {
        eventIdOrTitle: { type: "string", description: "ID o título del evento existente." },
        title: { type: "string", description: "Nuevo título (opcional)." },
        date: { type: "string", description: "Nueva fecha YYYY-MM-DD (opcional)." },
        startTime: { type: "string", description: "Nueva hora inicio HH:MM (opcional)." },
        endTime: { type: "string", description: "Nueva hora fin HH:MM (opcional)." },
        allDay: { type: "boolean" },
        location: { type: "string" },
        description: { type: "string" },
      },
      required: ["eventIdOrTitle"],
    },
  },
  {
    name: "delete_calendar_event",
    description:
      "Solicita confirmación al usuario para eliminar una cita o evento del calendario. Nunca borra sin confirmación.",
    parameters: {
      type: "object",
      properties: {
        eventIdOrTitle: { type: "string", description: "ID o título del evento a eliminar." },
        eventDate: { type: "string", description: "Fecha YYYY-MM-DD opcional para desambiguar." },
      },
      required: ["eventIdOrTitle"],
    },
  },
  {
    name: "send_email",
    description:
      "Prepara el envío de un correo electrónico por Gmail y muestra al usuario una tarjeta de confirmación previa con destinatario, asunto y cuerpo completos.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "string", description: "Dirección de correo del destinatario." },
        subject: { type: "string", description: "Asunto del correo." },
        body: { type: "string", description: "Cuerpo completo en texto plano listo para enviar." },
        threadId: {
          type: "string",
          description: "threadId del hilo original si es una respuesta (opcional).",
        },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "delete_email",
    description:
      "Solicita confirmación al usuario para mover un correo a la papelera de Gmail. Nunca borra sin confirmación.",
    parameters: {
      type: "object",
      properties: {
        emailIdOrSubject: { type: "string", description: "ID o asunto del correo a eliminar." },
      },
      required: ["emailIdOrSubject"],
    },
  },
];

export function tryHandleWorkspaceDataTool(
  name: string,
  args: Record<string, unknown>,
  timeZone?: string,
): AIToolHandlerResult | null {
  const str = (k: string) => (typeof args[k] === "string" ? args[k].trim() : "");

  let clientAction: ClientAIAction | null = null;

  switch (name) {
    case "create_calendar_event": {
      const title = str("title");
      const date = /^\d{4}-\d{2}-\d{2}$/.test(str("date")) ? str("date") : todayIsoDate(timeZone);
      if (!title) return { result: { error: "Falta el título del evento." } };
      const allDay = Boolean(args.allDay);
      const startTime = /^\d{2}:\d{2}$/.test(str("startTime")) ? str("startTime") : "09:00";
      const endTime = /^\d{2}:\d{2}$/.test(str("endTime")) ? str("endTime") : "10:00";

      clientAction = {
        id: actionId(),
        domain: "workspace",
        mode: "auto",
        summary: `Crear cita "${title}" (${date}${allDay ? "" : ` · ${startTime}`})`,
        kind: "workspace.create_event",
        payload: {
          title,
          date,
          startTime,
          endTime,
          allDay,
          location: str("location") || undefined,
          description: str("description") || undefined,
          colorId: str("colorId") || undefined,
        },
      };
      break;
    }
    case "update_calendar_event": {
      const eventIdOrTitle = str("eventIdOrTitle");
      if (!eventIdOrTitle) return { result: { error: "Falta el ID o título del evento." } };
      clientAction = {
        id: actionId(),
        domain: "workspace",
        mode: "auto",
        summary: `Actualizar cita "${str("title") || eventIdOrTitle}"`,
        kind: "workspace.update_event",
        payload: {
          eventIdOrTitle,
          title: str("title") || undefined,
          date: /^\d{4}-\d{2}-\d{2}$/.test(str("date")) ? str("date") : undefined,
          startTime: /^\d{2}:\d{2}$/.test(str("startTime")) ? str("startTime") : undefined,
          endTime: /^\d{2}:\d{2}$/.test(str("endTime")) ? str("endTime") : undefined,
          allDay: typeof args.allDay === "boolean" ? args.allDay : undefined,
          location: typeof args.location === "string" ? args.location.trim() : undefined,
          description: typeof args.description === "string" ? args.description.trim() : undefined,
        },
      };
      break;
    }
    case "delete_calendar_event": {
      const target = str("eventIdOrTitle");
      if (!target) return { result: { error: "Indica qué evento eliminar." } };
      clientAction = {
        id: actionId(),
        domain: "workspace",
        mode: "confirm",
        summary: `Eliminar cita "${target}"`,
        kind: "workspace.delete_event",
        payload: {
          eventIdOrTitle: target,
          eventDate: /^\d{4}-\d{2}-\d{2}$/.test(str("eventDate")) ? str("eventDate") : undefined,
        },
      };
      break;
    }
    case "send_email": {
      const to = str("to");
      const subject = str("subject") || "(Sin asunto)";
      const body = typeof args.body === "string" ? args.body.trim() : "";
      if (!to || !body) {
        return { result: { error: "Faltan destinatario (to) o cuerpo (body) del correo." } };
      }
      clientAction = {
        id: actionId(),
        domain: "workspace",
        mode: "confirm",
        summary: `Enviar correo a ${to} · "${subject}"`,
        kind: "workspace.send_email",
        payload: {
          to,
          subject,
          body,
          threadId: str("threadId") || undefined,
        },
      };
      break;
    }
    case "delete_email": {
      const target = str("emailIdOrSubject");
      if (!target) return { result: { error: "Indica qué correo eliminar." } };
      clientAction = {
        id: actionId(),
        domain: "workspace",
        mode: "confirm",
        summary: `Mover a papelera "${target}"`,
        kind: "workspace.delete_email",
        payload: { emailIdOrSubject: target },
      };
      break;
    }
    default:
      return null;
  }

  return {
    statusLabel:
      clientAction.mode === "auto"
        ? `Aplicando: ${clientAction.summary}…`
        : clientAction.kind === "workspace.send_email"
          ? "Preparando envío para confirmar…"
          : "Preparando confirmación…",
    clientAction,
    result:
      clientAction.mode === "auto"
        ? {
            status: "applied_on_client",
            summary: clientAction.summary,
            note: "Cita aplicada en el calendario con opción de Deshacer.",
          }
        : clientAction.kind === "workspace.send_email"
          ? {
              status: "awaiting_user_confirmation",
              summary: clientAction.summary,
              note: "Se mostró al usuario la vista previa del correo con botón 'Enviar correo'. No ha sido enviado todavía hasta que pulse confirmar.",
            }
          : {
              status: "awaiting_user_confirmation",
              summary: clientAction.summary,
              note: "Se mostró al usuario un botón de confirmación antes de eliminar.",
            },
  };
}

// =============================================================================
// Conjunto transversal para el Copiloto Global (Estudio + Economía + Agenda)
// =============================================================================

const GLOBAL_EXTRA_STUDY_TOOLS: AIToolDefinition[] = [
  {
    name: "update_note",
    description:
      "Modifica o amplía cualquier apunte existente en Estudio buscando por su ID o título exacto.",
    parameters: {
      type: "object",
      properties: {
        noteIdOrTitle: { type: "string", description: "ID o título del apunte existente." },
        title: { type: "string", description: "Nuevo título (opcional)." },
        mode: {
          type: "string",
          enum: ["replace", "append"],
          description: "'replace' reemplaza el contenido completo; 'append' lo añade al final.",
        },
        content: { type: "string", description: "Texto completo en Markdown + LaTeX." },
      },
      required: ["noteIdOrTitle", "mode", "content"],
    },
  },
  {
    name: "create_flashcard",
    description: "Crea una nueva flashcard FSRS manualmente dentro de una asignatura.",
    parameters: {
      type: "object",
      properties: {
        subjectIdOrName: {
          type: "string",
          description: "Nombre o ID de la asignatura (si se omite usa la primera disponible).",
        },
        front: { type: "string", description: "Pregunta o anverso en Markdown + LaTeX." },
        back: { type: "string", description: "Respuesta o reverso en Markdown + LaTeX." },
        parentContext: { type: "string", description: "Tema o jerarquía padre (opcional)." },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Etiquetas opcionales.",
        },
      },
      required: ["front", "back"],
    },
  },
  {
    name: "create_exam",
    description: "Registra un nuevo examen o prueba PAU en el calendario de exámenes de Personal OS.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Título del examen." },
        examDate: { type: "string", description: "Fecha en formato YYYY-MM-DD." },
        examTime: { type: "string", description: "Hora HH:MM opcional." },
        modality: {
          type: "string",
          enum: ["course", "pau"],
          description: "'course' para asignatura normal o 'pau' para selectividad/EBAU.",
        },
        subjectNames: {
          type: "array",
          items: { type: "string" },
          description: "Nombres o IDs de asignaturas asociadas.",
        },
        notes: { type: "string", description: "Temario o notas del examen (opcional)." },
      },
      required: ["title", "examDate"],
    },
  },
];

export const GLOBAL_APP_DATA_TOOLS: AIToolDefinition[] = [
  ...STUDY_DATA_TOOLS.filter((t) => t.name !== "update_active_note" && !t.name.startsWith("pdf_")),
  ...GLOBAL_EXTRA_STUDY_TOOLS,
  ...FINANCE_DATA_TOOLS,
  ...WORKSPACE_DATA_TOOLS,
];

export function tryHandleGlobalAppDataTool(
  name: string,
  args: Record<string, unknown>,
  timeZone?: string,
): AIToolHandlerResult | null {
  const normalizedArgs =
    timeZone && typeof args.date !== "string" && name === "create_calendar_event"
      ? { ...args, date: todayIsoDate(timeZone) }
      : timeZone && typeof args.date !== "string" && name === "create_transaction"
        ? { ...args, date: todayIsoDate(timeZone) }
        : timeZone && typeof args.examDate !== "string" && name === "create_exam"
          ? { ...args, examDate: todayIsoDate(timeZone) }
          : args;

  return (
    tryHandleStudyDataTool(name, normalizedArgs, timeZone) ??
    tryHandleFinanceDataTool(name, normalizedArgs, timeZone) ??
    tryHandleWorkspaceDataTool(name, normalizedArgs, timeZone)
  );
}
