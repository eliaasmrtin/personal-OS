// Modelos de dominio compartidos por UI, repositorios y API.

export interface Subject {
  id: string;
  name: string;
  color: string;
  icon: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type SubjectInput = Pick<Subject, "name" | "color" | "icon"> & { position?: number };

export interface Note {
  id: string;
  subjectId: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export type NoteInput = Pick<Note, "title" | "content">;

export interface PdfDocument {
  id: string;
  subjectId: string;
  name: string;
  size: number;
  storagePath: string;
  createdAt: string;
}

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  /** Etiqueta corta mostrada en la burbuja cuando el mensaje viene de una acción rápida. */
  label?: string;
  error?: boolean;
}

export type StudyAction = "summarize" | "explain_formula" | "exam_questions" | "improve_latex";

/** Cuerpo de la petición a /api/ai/study */
export interface StudyRequestBody {
  messages: { role: ChatRole; content: string }[];
  action?: StudyAction;
  selection?: string;
  note?: { title: string; content: string } | null;
  pdf?: { name: string; base64: string } | null;
  subjectName?: string;
}
