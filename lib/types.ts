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

export interface StudyFolder {
  id: string;
  subjectId: string;
  parentId: string | null;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type StudyFolderInput = {
  name: string;
  parentId?: string | null;
  position?: number;
};

export interface Note {
  id: string;
  subjectId: string;
  folderId?: string | null;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export type NoteInput = Pick<Note, "title" | "content"> & { folderId?: string | null };

export interface PdfDocument {
  id: string;
  subjectId: string;
  folderId?: string | null;
  name: string;
  size: number;
  storagePath: string;
  createdAt: string;
}

export type ChatRole = "user" | "assistant";

export type AIReasoningMode = "fast" | "deep";

export type AIThinkingLevel = "low" | "medium" | "high";

export type AIModelTier = "max" | "balanced" | "fast";

export type AIMemoryCategory = "perfil" | "estudios" | "economia" | "preferencias";

export interface AIMemory {
  id: string;
  category: AIMemoryCategory;
  content: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AIMemoryInput {
  category: AIMemoryCategory;
  content: string;
  active?: boolean;
}

export type AIMemoryPatch = Partial<AIMemoryInput>;

export interface AIMemoryContextItem {
  category: AIMemoryCategory;
  content: string;
}

export interface AIModelCatalogItem {
  id: string;
  apiModel: string;
  providerId: AIProviderId;
  providerGroup: "vertex" | "gemini" | "other";
  providerLabel: string;
  label: string;
  description: string;
  tier: AIModelTier;
  tierLabel: string;
  supportsThinking: boolean;
  supportsPdf: boolean;
  configured: boolean;
  recommended?: boolean;
}

export interface AIMessageModelMeta {
  providerId: AIProviderId;
  providerLabel: string;
  model: string;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  fallbackFrom?: string;
}

export interface AISource {
  title: string;
  url: string;
  publisher?: string;
}

export interface AIMediaItem {
  id: string;
  kind: "generated_image" | "web_image";
  url: string;
  alt: string;
  caption?: string;
  sourceUrl?: string;
  attribution?: string;
  aspectRatio?: string;
}

export interface PdfAnnotationSummary {
  id: string;
  kind: "stroke" | "shape" | "text";
  tool?: "pen" | "highlighter";
  shape?: "line" | "arrow" | "rect" | "ellipse";
  color: string;
  text?: string;
  bounds: { x1: number; y1: number; x2: number; y2: number };
}

export interface PdfAnnotationsContext {
  pdfId: string;
  pdfName: string;
  currentPage: number;
  totalPages: number;
  currentPageAnnotations: PdfAnnotationSummary[];
  pagesWithAnnotations: Array<{ page: number; count: number }>;
}

export type AIPdfAnnotationDraft =
  | {
      kind: "shape";
      shape: "line" | "arrow" | "rect" | "ellipse";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color?: string;
      size?: number;
      fill?: boolean;
    }
  | {
      kind: "text";
      x: number;
      y: number;
      text: string;
      width?: number;
      fontSize?: number;
      color?: string;
      bg?: boolean;
    }
  | {
      kind: "stroke";
      tool: "pen" | "highlighter";
      points: Array<{ x: number; y: number; p?: number }>;
      color?: string;
      size?: number;
      opacity?: number;
    };

export interface AIPdfAnnotationUpdate {
  id: string;
  color?: string;
  size?: number;
  fontSize?: number;
  text?: string;
  bg?: boolean;
  fill?: boolean;
  dx?: number;
  dy?: number;
  x?: number;
  y?: number;
  width?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

export interface ChatActionItem {
  action: ClientAIAction;
  status: "applied" | "pending" | "confirmed" | "cancelled" | "undone" | "failed";
  detail?: string;
  canUndo?: boolean;
}

export type AIConversationModule = "global" | "estudio" | "economia" | "briefing" | "agenda";

export type ChatAttachmentKind = "image" | "pdf" | "text";

export interface ChatAttachmentMeta {
  id: string;
  kind: ChatAttachmentKind;
  name: string;
  mimeType: string;
  size: number;
  storagePath?: string;
  previewDataUrl?: string;
  textPreview?: string;
  externalUrl?: string;
  source?: "local" | "google_drive";
}

export interface AIIncomingAttachment {
  name: string;
  mimeType: string;
  kind: ChatAttachmentKind;
  size?: number;
  base64?: string;
  textContent?: string;
  storagePath?: string;
  driveFileId?: string;
}

export interface AIConversation {
  id: string;
  module: AIConversationModule;
  contextId: string | null;
  title: string;
  modelId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AIConversationInput {
  module: AIConversationModule;
  contextId?: string | null;
  title?: string;
  modelId?: string | null;
}

export interface AIConversationPatch {
  title?: string;
  modelId?: string | null;
  contextId?: string | null;
}

export interface AIMessageRecord {
  id: string;
  conversationId: string;
  role: ChatRole;
  content: string;
  attachments: ChatAttachmentMeta[];
  modelUsed: string | null;
  createdAt: string;
}

export interface AIMessageInput {
  conversationId: string;
  role: ChatRole;
  content: string;
  attachments?: ChatAttachmentMeta[];
  modelUsed?: string | null;
}

export interface GlobalChatContextToggles {
  includeNotes: boolean;
  includeFlashcards: boolean;
  includeExams: boolean;
  includeBriefing: boolean;
  includePortfolio: boolean;
  includeAgenda: boolean;
}

export interface GlobalAIRequestBody {
  messages: { role: ChatRole; content: string }[];
  attachments?: AIIncomingAttachment[];
  contextSummary?: string;
  timeZone?: string;
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  memories?: AIMemoryContextItem[];
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  /** Etiqueta corta mostrada en la burbuja cuando el mensaje viene de una acción rápida. */
  label?: string;
  error?: boolean;
  sources?: AISource[];
  media?: AIMediaItem[];
  actions?: ChatActionItem[];
  statusLabel?: string;
  modelMeta?: AIMessageModelMeta;
  savedMemories?: AIMemoryContextItem[];
  attachments?: ChatAttachmentMeta[];
  createdAt?: string;
  modelUsed?: string | null;
}

export type StudyAction =
  | "pau_drill"
  | "grade_attempt"
  | "active_recall"
  | "explain_formula"
  | "summarize"
  | "improve_latex";

/** Cuerpo de la petición a /api/ai/study */
export interface StudyRequestBody {
  messages: { role: ChatRole; content: string }[];
  action?: StudyAction;
  socraticMode?: boolean;
  selection?: string;
  note?: { title: string; content: string } | null;
  pdf?: { name: string; base64: string } | null;
  pdfAnnotationsContext?: PdfAnnotationsContext | null;
  attachments?: AIIncomingAttachment[];
  subjectName?: string;
  gradesSummary?: string;
  timeZone?: string;
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  memories?: AIMemoryContextItem[];
  catalog?: {
    subjects: { id: string; name: string }[];
    notes: { id: string; title: string }[];
  };
}

// -----------------------------------------------------------------------------
// Fase 2 · Modo Economía
// -----------------------------------------------------------------------------

export type AccountType = "checking" | "savings" | "cash";

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  balance: number;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type AccountInput = Pick<Account, "name" | "type" | "balance"> & { position?: number };

export type AssetCategory =
  | "vanguard_all_cap"
  | "nasdaq_100"
  | "gold"
  | "emerging_markets"
  | "other";

export interface PortfolioPosition {
  id: string;
  ticker: string;
  name: string;
  category: AssetCategory;
  shares: number;
  avgBuyPriceEur: number;
  createdAt: string;
  updatedAt: string;
}

export type PortfolioPositionInput = Pick<
  PortfolioPosition,
  "ticker" | "name" | "category" | "shares" | "avgBuyPriceEur"
>;

export type TransactionType = "expense" | "income";

export type TransactionCategory =
  | "Comida"
  | "Transporte"
  | "Vivienda"
  | "Estudios"
  | "Ocio"
  | "Inversión"
  | "Ingresos"
  | "Otros";

export interface Transaction {
  id: string;
  accountId: string | null;
  type: TransactionType;
  amount: number;
  category: TransactionCategory;
  /** Formato YYYY-MM-DD */
  date: string;
  note: string;
  createdAt: string;
}

export type TransactionInput = Pick<
  Transaction,
  "accountId" | "type" | "amount" | "category" | "date" | "note"
>;

export interface MarketQuote {
  symbol: string;
  shortName: string;
  currency: string;
  price: number;
  prevClose: number;
  change: number;
  changePercent: number;
  priceEur: number;
  prevCloseEur: number;
  sparkline: number[];
  stale?: boolean;
}

export interface QuotesResponse {
  quotes: Record<string, MarketQuote>;
  fx: { eurUsd: number; eurGbp: number };
  updatedAt: string;
  fallbackUsed: boolean;
  warning?: string;
}

export type FinanceAction = "diversification" | "expenses" | "markets" | "asset_analysis";

export interface FinanceAIRequestBody {
  messages: { role: ChatRole; content: string }[];
  action?: FinanceAction;
  summary: string;
  timeZone?: string;
  attachments?: AIIncomingAttachment[];
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  memories?: AIMemoryContextItem[];
}

// -----------------------------------------------------------------------------
// Acciones híbridas y eventos de streaming de la IA
// -----------------------------------------------------------------------------

export type ClientAIAction =
  | {
      id: string;
      domain: "finance";
      mode: "auto";
      summary: string;
      kind: "finance.create_transaction";
      payload: {
        type: TransactionType;
        amount: number;
        category: TransactionCategory;
        date: string;
        accountNameOrId?: string;
        note?: string;
        updateAccountBalance?: boolean;
      };
    }
  | {
      id: string;
      domain: "finance";
      mode: "auto";
      summary: string;
      kind: "finance.update_transaction";
      payload: {
        transactionId: string;
        type?: TransactionType;
        amount?: number;
        category?: TransactionCategory;
        date?: string;
        note?: string;
      };
    }
  | {
      id: string;
      domain: "finance";
      mode: "auto";
      summary: string;
      kind: "finance.upsert_account";
      payload: {
        accountId?: string;
        name: string;
        type?: AccountType;
        balance: number;
      };
    }
  | {
      id: string;
      domain: "finance";
      mode: "auto";
      summary: string;
      kind: "finance.upsert_position";
      payload: {
        positionId?: string;
        ticker: string;
        name?: string;
        category?: AssetCategory;
        shares: number;
        avgBuyPriceEur: number;
      };
    }
  | {
      id: string;
      domain: "finance";
      mode: "confirm";
      summary: string;
      kind: "finance.delete_transaction";
      payload: { transactionId: string };
    }
  | {
      id: string;
      domain: "finance";
      mode: "confirm";
      summary: string;
      kind: "finance.delete_position";
      payload: { positionIdOrTicker: string };
    }
  | {
      id: string;
      domain: "finance";
      mode: "confirm";
      summary: string;
      kind: "finance.delete_account";
      payload: { accountIdOrName: string };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.create_subject";
      payload: {
        name: string;
        color?: string;
        icon?: string;
        initialNoteTitle?: string;
        initialNoteContent?: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.rename_subject";
      payload: {
        subjectIdOrName: string;
        newName: string;
        color?: string;
        icon?: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.create_note";
      payload: {
        subjectIdOrName?: string;
        title: string;
        content: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.update_active_note";
      payload: {
        title?: string;
        mode: "replace" | "append";
        content: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.update_note";
      payload: {
        noteIdOrTitle: string;
        title?: string;
        mode: "replace" | "append";
        content: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.create_flashcard";
      payload: {
        subjectIdOrName?: string;
        front: string;
        back: string;
        parentContext?: string;
        tags?: string[];
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.create_exam";
      payload: {
        title: string;
        examDate: string;
        examTime?: string;
        modality?: ExamModality;
        subjectNames?: string[];
        notes?: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.record_grade";
      payload: {
        subjectName: string;
        title: string;
        score: number;
        weight?: number;
        term?: GradeTerm;
        date?: string;
        notes?: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.update_pau_goal";
      payload: {
        targetScore?: number;
        bach1Average?: number | null;
        targetDegree?: string;
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "confirm";
      summary: string;
      kind: "study.delete_note";
      payload: { noteIdOrTitle: string };
    }
  | {
      id: string;
      domain: "study";
      mode: "confirm";
      summary: string;
      kind: "study.delete_subject";
      payload: { subjectIdOrName: string };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.pdf_add_annotations";
      payload: {
        pdfId?: string;
        page: number;
        annotations: AIPdfAnnotationDraft[];
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.pdf_update_annotations";
      payload: {
        pdfId?: string;
        page: number;
        updates: AIPdfAnnotationUpdate[];
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "auto";
      summary: string;
      kind: "study.pdf_replace_annotations";
      payload: {
        pdfId?: string;
        page: number;
        removeIds: string[];
        add: AIPdfAnnotationDraft[];
      };
    }
  | {
      id: string;
      domain: "study";
      mode: "confirm";
      summary: string;
      kind: "study.pdf_delete_annotations";
      payload: {
        pdfId?: string;
        page: number;
        ids?: string[];
        clearPage?: boolean;
      };
    }
  | {
      id: string;
      domain: "workspace";
      mode: "auto";
      summary: string;
      kind: "workspace.create_event";
      payload: CalendarEventInput;
    }
  | {
      id: string;
      domain: "workspace";
      mode: "auto";
      summary: string;
      kind: "workspace.update_event";
      payload: {
        eventIdOrTitle: string;
        title?: string;
        date?: string;
        startTime?: string;
        endTime?: string;
        allDay?: boolean;
        location?: string;
        description?: string;
      };
    }
  | {
      id: string;
      domain: "workspace";
      mode: "confirm";
      summary: string;
      kind: "workspace.delete_event";
      payload: { eventIdOrTitle: string; eventDate?: string };
    }
  | {
      id: string;
      domain: "workspace";
      mode: "confirm";
      summary: string;
      kind: "workspace.send_email";
      payload: SendEmailInput;
    }
  | {
      id: string;
      domain: "workspace";
      mode: "confirm";
      summary: string;
      kind: "workspace.delete_email";
      payload: { emailIdOrSubject: string };
    };

export type AIStreamEvent =
  | { type: "status"; label: string }
  | {
      type: "meta";
      providerId: AIProviderId;
      providerLabel: string;
      model: string;
      modelId?: string;
      thinkingLevel?: AIThinkingLevel;
      fallbackFrom?: string;
    }
  | { type: "text"; delta: string }
  | { type: "sources"; sources: AISource[] }
  | { type: "media"; media: AIMediaItem[] }
  | { type: "action"; action: ClientAIAction }
  | { type: "error"; message: string };

// -----------------------------------------------------------------------------
// Proveedores de IA Multi-Proveedor
// -----------------------------------------------------------------------------

export type AIProviderId = "vertex" | "gemini" | "openrouter" | "groq" | "ollama";

export interface AIProviderStatusItem {
  id: AIProviderId;
  label: string;
  model: string;
  configured: boolean;
  supportsPdf: boolean;
  priority: number;
}

export interface AILastUsedInfo {
  providerId: AIProviderId;
  providerLabel: string;
  model: string;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  timestamp: string;
  fallbackFrom?: string;
}

export interface AIUsageStatus {
  todayCount: number;
  dailyMax: number;
  minuteCount: number;
  minuteMax: number;
  dateKey: string;
}

export interface AIStatusResponse {
  configured: boolean;
  provider?: AIProviderId;
  label?: string;
  model?: string;
  deepModel?: string;
  providers: AIProviderStatusItem[];
  models: AIModelCatalogItem[];
  defaultModelId?: string;
  vertexConfigured?: boolean;
  lastUsed: AILastUsedInfo | null;
  usage?: AIUsageStatus;
  error?: string;
}

export interface AssetSearchResult {
  symbol: string;
  name: string;
  quoteType: string;
  exchange: string;
}

export type ChartRange = "1D" | "1S" | "1M" | "3M" | "6M" | "1A" | "3A" | "5A" | "MAX";

export interface AssetChartPoint {
  timestamp: number;
  label: string;
  price: number;
}

export interface AssetDetail {
  symbol: string;
  name: string;
  quoteType: string;
  exchange: string;
  currency: string;
  price: number;
  priceEur: number;
  prevClose: number;
  dayChange: number;
  dayChangePercent: number;
  periodChange: number;
  periodChangePercent: number;
  dayHigh: number | null;
  dayLow: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  volume: number | null;
  requestedRange: ChartRange;
  effectiveRange: ChartRange;
  dailyNavNote?: boolean;
  points: AssetChartPoint[];
  updatedAt: string;
}

// -----------------------------------------------------------------------------
// Fase 3 · Morning Briefing
// -----------------------------------------------------------------------------

export type BriefingCategory =
  | "Geopolítica"
  | "Política"
  | "Economía"
  | "Tecnología"
  | "Ciencia"
  | "Matemáticas"
  | "Filosofía";

export interface BriefingFeedSource {
  id: string;
  name: string;
  url: string;
  category: BriefingCategory;
  builtIn?: boolean;
  enabled?: boolean;
}

export interface BriefingNewsItem {
  id: string;
  titulo: string;
  categoria: BriefingCategory;
  resumen: string;
  ideaClave: string;
  fuente: string;
  urlOriginal: string;
  fechaPublicacion: string;
}

export interface DailyBriefing {
  id: string;
  /** Formato YYYY-MM-DD (local) */
  date: string;
  executiveSummary: string;
  items: BriefingNewsItem[];
  aiGenerated: boolean;
  model?: string;
  notice?: string;
  sourcesUsed: number;
  createdAt: string;
  updatedAt: string;
}

export type DailyBriefingInput = Omit<DailyBriefing, "id" | "createdAt" | "updatedAt">;

export interface BriefingPreferences {
  enabledCategories: BriefingCategory[];
  disabledFeedIds: string[];
  customFeeds: BriefingFeedSource[];
  updatedAt: string;
}

export type BriefingPreferencesInput = Omit<BriefingPreferences, "updatedAt">;

export type BriefingQuickAction = "context" | "implications" | "critical" | "formal";

export interface BriefingAIRequestBody {
  messages: { role: ChatRole; content: string }[];
  action?: BriefingQuickAction;
  newsItem?: BriefingNewsItem | null;
  allItems?: BriefingNewsItem[];
  executiveSummary?: string;
  timeZone?: string;
  attachments?: AIIncomingAttachment[];
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  memories?: AIMemoryContextItem[];
}

// -----------------------------------------------------------------------------
// Fase 4 · Agenda y Correo (Google Calendar + Gmail)
// -----------------------------------------------------------------------------

export type CalendarViewMode = "agenda" | "week" | "month";

export interface CalendarEventItem {
  id: string;
  title: string;
  description: string;
  location: string;
  start: string;
  end: string;
  allDay: boolean;
  color: string;
  colorId?: string;
  meetLink?: string;
  htmlLink?: string;
  status?: string;
}

export interface CalendarEventInput {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  allDay?: boolean;
  location?: string;
  description?: string;
  colorId?: string;
}

export interface SendEmailInput {
  to: string;
  subject: string;
  body: string;
  threadId?: string;
}

export type MailFilter = "priority" | "unread" | "all";

export interface EmailMessageItem {
  id: string;
  threadId: string;
  fromName: string;
  fromEmail: string;
  to: string;
  subject: string;
  snippet: string;
  bodyText: string;
  date: string;
  unread: boolean;
  important: boolean;
  starred: boolean;
  labels: string[];
  gmailUrl: string;
}

export interface GoogleConnectionStatus {
  oauthConfigured: boolean;
  connected: boolean;
  email: string | null;
  driveEnabled?: boolean;
}

export type DriveFilterMode = "recent" | "photos" | "docs" | "drive" | "shared";

export interface GoogleDriveItem {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  isGoogleDoc: boolean;
  supported: boolean;
  attachmentKind: ChatAttachmentKind | null;
  size: number | null;
  modifiedTime: string | null;
  hasThumbnail: boolean;
  iconLink?: string;
  webViewLink?: string;
  targetId?: string;
  targetMimeType?: string;
}

export interface GoogleDriveListResponse {
  items: GoogleDriveItem[];
  nextPageToken: string | null;
}

export interface GoogleSummaryResponse {
  oauthConfigured: boolean;
  connected: boolean;
  email: string | null;
  todayEvents: CalendarEventItem[];
  unreadCount: number;
  highlightedEmails?: EmailMessageItem[];
}

export type WorkspaceQuickAction = "free_slots" | "urgent_emails" | "extract_deadlines";

export interface WorkspaceAIRequestBody {
  mode?: "chat" | "inbox_summary" | "draft_reply" | "parse_event";
  messages?: { role: ChatRole; content: string }[];
  action?: WorkspaceQuickAction;
  events?: CalendarEventItem[];
  emails?: EmailMessageItem[];
  focusedEmail?: EmailMessageItem | null;
  replyInstruction?: string;
  naturalText?: string;
  timeZone?: string;
  attachments?: AIIncomingAttachment[];
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  memories?: AIMemoryContextItem[];
}

// -----------------------------------------------------------------------------
// Fase 5A · Sistema de Flashcards estilo RemNote + FSRS
// -----------------------------------------------------------------------------

export type StudySubTab = "notes" | "flashcards" | "exams" | "grades";

export type FlashcardType =
  | "basic_forward"
  | "basic_reverse"
  | "bidirectional"
  | "concept"
  | "descriptor"
  | "multiline"
  | "cloze"
  | "image_occlusion"
  | "manual";

export type OcclusionMode = "hide_all_guess_one" | "hide_one";

export interface OcclusionBox {
  id: string;
  /** Cajas con el mismo número de grupo se ocultan/revelan juntas en una misma tarjeta. */
  group: number;
  /** Coordenadas normalizadas en porcentaje (0..100) respecto a la imagen. */
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

export interface ImageOcclusionData {
  /** Ruta en Supabase Storage (`<uid>/<subject>/<id>.ext`), `local-img:<id>` o data URL. */
  imageRef: string;
  imageWidth?: number;
  imageHeight?: number;
  mode: OcclusionMode;
  boxes: OcclusionBox[];
  /** Grupo de caja(s) que esta flashcard concreta pregunta. */
  targetGroup: number;
  caption?: string;
}

export type FlashcardState = "new" | "learning" | "review" | "relearning";

export type FlashcardPriority = "none" | "maintenance" | "active" | "exam";

/** 1 = Otra vez · 2 = Difícil · 3 = Bien · 4 = Fácil */
export type FlashcardRating = 1 | 2 | 3 | 4;

export interface Flashcard {
  id: string;
  subjectId: string;
  noteId: string | null;
  sourceHash: string | null;
  cardType: FlashcardType;
  front: string;
  back: string;
  parentContext: string;
  tags: string[];
  priority?: FlashcardPriority;
  imageOcclusion?: ImageOcclusionData | null;
  archived: boolean;
  dueAt: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: FlashcardState;
  lastReview: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardInput {
  subjectId: string;
  noteId?: string | null;
  sourceHash?: string | null;
  cardType?: FlashcardType;
  front: string;
  back: string;
  parentContext?: string;
  tags?: string[];
  priority?: FlashcardPriority;
  imageOcclusion?: ImageOcclusionData | null;
}

export interface FlashcardPatch {
  subjectId?: string;
  front?: string;
  back?: string;
  parentContext?: string;
  tags?: string[];
  priority?: FlashcardPriority;
  imageOcclusion?: ImageOcclusionData | null;
  cardType?: FlashcardType;
  archived?: boolean;
  dueAt?: string;
  stability?: number;
  difficulty?: number;
  reps?: number;
  lapses?: number;
  state?: FlashcardState;
  lastReview?: string | null;
}

export interface FlashcardReview {
  id: string;
  flashcardId: string | null;
  subjectId: string;
  rating: FlashcardRating;
  prevState: FlashcardState;
  nextState: FlashcardState;
  intervalDays: number;
  reviewedAt: string;
}

export interface StudyStats {
  currentStreak: number;
  longestStreak: number;
  lastStudyDate: string | null;
  totalReviews: number;
  todayReviews: number;
  todayDate: string | null;
  updatedAt: string;
}

export interface SyncNoteFlashcardsResult {
  created: number;
  updated: number;
  archived: number;
  deleted: number;
  cards: Flashcard[];
}

export interface GeneratedFlashcardBlock {
  id: string;
  /** Bloque listo en sintaxis RemNote (ej. `Derivada de $\sin x$ >> $\cos x$`) */
  syntax: string;
  /** Contexto/encabezado sugerido */
  context?: string;
  /** Etiquetas sugeridas */
  tags?: string[];
}

export interface FlashcardsAIRequestBody {
  subjectName?: string;
  note?: { title: string; content: string } | null;
  pdf?: { name: string; base64: string } | null;
  /** Número estimado de bloques; si es null o se omite, la IA decide cuántos crear. */
  count?: number | null;
  focus?: string;
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  memories?: AIMemoryContextItem[];
}

export interface FlashcardsAIResponse {
  blocks: GeneratedFlashcardBlock[];
  providerLabel?: string;
  model?: string;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
}

export interface FlashcardTutorRequestBody {
  messages: { role: ChatRole; content: string }[];
  card: {
    id: string;
    cardType: FlashcardType;
    front: string;
    back: string;
    parentContext?: string;
    tags?: string[];
    state?: FlashcardState;
    reps?: number;
    lapses?: number;
    imageOcclusion?: {
      mode: OcclusionMode;
      targetGroup: number;
      caption?: string;
      labels?: string[];
    };
  };
  revealed: boolean;
  scratchpadText?: string;
  subjectName?: string;
  note?: { title: string; content: string } | null;
  timeZone?: string;
  attachments?: AIIncomingAttachment[];
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  memories?: AIMemoryContextItem[];
}

// -----------------------------------------------------------------------------
// Fase 5B · Gestor de Exámenes (Clases y PAU) + Planificador Automático
// -----------------------------------------------------------------------------

export type ExamModality = "course" | "pau";

export interface Exam {
  id: string;
  title: string;
  modality: ExamModality;
  /** Formato YYYY-MM-DD */
  examDate: string;
  /** Formato HH:mm (opcional) */
  examTime: string | null;
  subjectIds: string[];
  noteIds: string[];
  tags: string[];
  calendarEventId: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExamInput {
  title: string;
  modality: ExamModality;
  examDate: string;
  examTime?: string | null;
  subjectIds: string[];
  noteIds?: string[];
  tags?: string[];
  calendarEventId?: string | null;
  notes?: string;
}

export type ExamPatch = Partial<ExamInput>;

// -----------------------------------------------------------------------------
// Anotaciones sobre PDFs y Preferencias Sincronizadas
// -----------------------------------------------------------------------------

export interface PdfStrokePoint {
  x: number;
  y: number;
  p: number;
}

export interface PdfStrokeAnnotation {
  id: string;
  kind: "stroke";
  tool: "pen" | "highlighter";
  color: string;
  size: number;
  opacity: number;
  pressureEnabled: boolean;
  points: PdfStrokePoint[];
}

export interface PdfShapeAnnotation {
  id: string;
  kind: "shape";
  shape: "line" | "arrow" | "rect" | "ellipse";
  color: string;
  size: number;
  fill?: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PdfTextAnnotation {
  id: string;
  kind: "text";
  color: string;
  fontSize: number;
  x: number;
  y: number;
  width?: number;
  text: string;
  bg?: boolean;
}

export type PdfAnnotation = PdfStrokeAnnotation | PdfShapeAnnotation | PdfTextAnnotation;

export interface PdfAnnotationsDoc {
  pdfId: string;
  pages: Record<string, PdfAnnotation[]>;
  updatedAt: string;
}

export type GradeTerm = "1ev" | "2ev" | "3ev" | "final" | "pau_sim";

export type GradeStage = "2bach" | "1bach";

export type PauSpecificWeight = 0 | 0.1 | 0.2;

export interface GradeSubject {
  id: string;
  name: string;
  color: string;
  stage: GradeStage;
  inPauAcceso: boolean;
  pauWeight: PauSpecificWeight;
  includeInAverage: boolean;
  pauSimulatedScore: number | null;
  linkedSubjectId?: string | null;
  position: number;
}

export interface GradeEntry {
  id: string;
  subjectId: string;
  title: string;
  score: number;
  weight: number;
  term: GradeTerm;
  date: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PauConfig {
  targetScore: number;
  bach1Mode: "direct" | "subjects";
  bach1Average: number | null;
  bach1SubjectCount: number;
  hasCoOfficialLanguage: boolean;
  targetDegree: string;
}

export interface AcademicGradesState {
  subjects: GradeSubject[];
  entries: GradeEntry[];
  pau: PauConfig;
  updatedAt: string;
}

export type UserSettingKey =
  | "dca_plan"
  | "flashcard_priorities"
  | "study_rhythm"
  | "academic_grades";

export interface UserSettingRecord<T = unknown> {
  key: UserSettingKey;
  value: T;
  updatedAt: string;
}
