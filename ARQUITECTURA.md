# Personal OS — Arquitectura

> Una sola app, cuatro espacios mentales. Silenciosa, rápida y preparada para crecer por fases.

## 1. Principios

1. **Modularidad por "modo"**: cada espacio (Briefing, Estudio, Economía, Agenda) es un módulo
   autocontenido (`app/<modo>` + `components/<modo>`). Ninguno depende de los demás.
2. **Datos detrás de un repositorio**: la UI nunca habla con Supabase ni con IndexedDB directamente;
   solo con la interfaz `Repository` de `lib/storage.ts`.
3. **IA detrás de un proveedor**: las rutas `/api/ai/*` solo conocen la interfaz `AIProvider`
   de `lib/ai.ts`. Cambiar Gemini por OpenAI / Claude / Ollama = añadir un archivo y una variable de entorno.
4. **Usable desde el minuto 0**: sin `.env.local` la app funciona en local (IndexedDB) y la IA
   muestra un aviso claro en lugar de romperse.
5. **Estética "Apple Dark Mode"**: tokens de diseño centralizados en `app/globals.css` (`@theme` de Tailwind v4).

## 2. Stack

| Capa | Tecnología |
|---|---|
| Framework | Next.js (App Router) + TypeScript |
| Estilos | Tailwind CSS v4 (tokens en `@theme`) |
| Iconos | `lucide-react` |
| Gráficos | `recharts` |
| Markdown / LaTeX | `react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `katex` |
| Cotizaciones | Yahoo Finance v8/v1 (servidor, caché 30 s, refresco en vivo, búsqueda y gráficas) |
| Datos | Supabase (Postgres + Storage + Auth) **o** IndexedDB local (fallback automático) |
| Noticias RSS | Parser RSS/Atom propio en servidor (`Promise.allSettled`) + curación IA |
| IA | Capa multi-proveedor con fallback automático: Gemini AI Studio + Google Cloud Vertex AI (`@google/genai`), OpenRouter, Groq y Ollama |
| Agenda y Correo | Google Calendar API v3 + Gmail API v1 vía OAuth 2.0 (cookies `httpOnly` cifradas AES-256-GCM) |
| PWA | `public/manifest.json` + `public/sw.js` + iconos |

## 3. Estructura de carpetas

```
Personal OS/
├── ARQUITECTURA.md · PLAN.md · README.md · GOOGLE_OAUTH_SETUP.md
├── .env.example                  # Variables (acceso obligatorio, IA multi-proveedor, Google OAuth, Supabase)
├── proxy.ts                      # Bloqueo global de acceso (cookie httpOnly + excepción CRON_SECRET)
├── supabase/
│   └── schema.sql                # Tablas, RLS y bucket de Storage
├── public/
│   ├── manifest.json             # PWA
│   ├── sw.js                     # Service worker mínimo (network-first)
│   └── icons/                    # Iconos 192/512 + apple-touch
├── app/
│   ├── layout.tsx                # <html>, metadatos, viewport, AppShell
│   ├── globals.css               # Design system (tokens, glass, prose, KaTeX)
│   ├── page.tsx                # Modo 1 · Morning Briefing (Fase 3, completo)
│   ├── login/page.tsx            # Pantalla de acceso con contraseña (APP_ACCESS_PASSWORD)
│   ├── chat/page.tsx             # Copiloto Global transversal (historial, memoria, adjuntos y contexto opcional)
│   ├── estudio/page.tsx          # Modo 2 · Estudio (Apuntes, PDFs, Carpetas, Flashcards y Exámenes PAU)
│   ├── flashcards/page.tsx       # Acceso directo dedicado a Flashcards (en menú lateral y TabBar móvil)
│   ├── economia/page.tsx         # Modo 3 · Economía (Fase 2, completo)
│   ├── agenda/page.tsx           # Modo 4 · Agenda y Correo (Fase 4, completo)
│   └── api/
│       ├── access/
│       │   ├── login/route.ts    # Valida APP_ACCESS_PASSWORD y emite cookie httpOnly pos_access
│       │   └── logout/route.ts   # Borra la cookie pos_access
│       ├── ai/
│       │   ├── briefing/route.ts # Debate y profundización editorial sobre noticias (Markdown + KaTeX + web)
│       │   ├── chat/route.ts     # Copiloto Global transversal (adjuntos multimodales, web + Python + memoria)
│       │   ├── study/route.ts    # Chat de estudio (streaming, apunte + PDF + adjuntos como contexto)
│       │   ├── flashcards/route.ts # Generación automática de flashcards en sintaxis RemNote (apunte o PDF)
│       │   ├── finance/route.ts  # Analista financiero (patrimonio + cartera + gastos + macro)
│       │   ├── workspace/route.ts# Asistente Agenda/Correo, resumen bandeja, borradores y parseo eventos
│       │   └── status/route.ts   # Estado de los 4 proveedores IA y último proveedor usado
│       ├── briefing/
│       │   └── news/route.ts     # Curación RSS multidisciplinar + síntesis IA + x-cron-secret
│       ├── google/
│       │   ├── auth/route.ts     # Inicio de OAuth 2.0 (access_type=offline)
│       │   ├── callback/route.ts # Intercambio de código y cookie httpOnly cifrada AES-256-GCM
│       │   ├── status/route.ts   # Estado OAuth y cuenta conectada
│       │   ├── disconnect/route.ts # Revocación y cierre de sesión Google
│       │   ├── summary/route.ts  # Eventos de hoy + correos sin leer para Morning Briefing
│       │   ├── calendar/route.ts # GET/POST/DELETE Google Calendar v3
│       │   └── gmail/route.ts    # GET/PATCH/POST Gmail v1 (filtros, búsqueda, leer/archivar)
│       └── finance/
│           ├── quotes/route.ts   # Cotizaciones en vivo + conversión EUR (caché 30 s)
│           ├── search/route.ts   # Búsqueda de acciones, ETFs, fondos e índices
│           └── chart/route.ts    # Series históricas y métricas (1D–5A)
├── components/
│   ├── shell/                    # AppShell, Sidebar (desktop), TabBar (móvil), FileSearchModal (⌘K), AIStatusControl, AIMemoryModal, StorageBadge, SW register
│   ├── ui/                       # Primitivas: Modal, ModeHeader, ModelSelector, AIMessageExtras, ChatHistoryBar, ChatComposer, ChatMessageAttachments…
│   ├── chat/                     # GlobalChatWorkspace (Copiloto transversal)
│   ├── markdown/                 # MarkdownRenderer (GFM + KaTeX)
│   ├── briefing/                 # BriefingWorkspace, BriefingAIPanel, BriefingSettingsModal, SaveToStudyModal
│   ├── study/                    # StudyWorkspace (Segmented Control), NoteEditor, PdfViewer, FlashcardsWorkspace, ReviewSession, AIFlashcardsModal, ImageOcclusionModal/View, ExamsWorkspace, ExamModal…
│   ├── finance/                  # FinanceWorkspace, NetWorthHeader, MacroRadar, AssetExplorer…
│   └── agenda/                   # AgendaWorkspace, CalendarSection, MailSection, EventModal, AgendaAIPanel
└── lib/
    ├── access-gate.ts            # Token HMAC-SHA256, comparación en tiempo constante y validación de cookie
    ├── backup.ts                 # Exportación integral de datos (.json) y compendio de apuntes (.md)
    ├── types.ts                  # Modelos de dominio (Briefing + Estudio + Economía + Agenda + AIStreamEvent)
    ├── storage.ts                # Interfaz Repository + selección Supabase/Local
    ├── storage-local.ts          # Implementación IndexedDB (v8: estudio + carpetas + flashcards/imágenes + exámenes + economía + briefing + memoria/chats/adjuntos IA)
    ├── storage-supabase.ts       # Implementación Supabase (Postgres + Storage)
    ├── supabase-client.ts        # Cliente Supabase (solo si hay env vars)
    ├── folder-import.ts          # Importación recursiva de carpetas (.md, .txt, .pdf) por selector o drag & drop
    ├── remnote-parser.ts         # Parser exacto de sintaxis RemNote (>>, <<, <>, ::, ;;, >>>, {{}}) con soporte LaTeX
    ├── fsrs.ts                   # Motor FSRS-5 de repetición espaciada (curva de olvido, intervalos y estados)
    ├── study-rhythm.ts           # Ritmo diario variable (Ligero/Normal/Intenso) y Modo Blindaje de Exámenes
    ├── exam-scheduler.ts         # Planificador automático de exámenes (Clases y Centro PAU) sobre FSRS-5 y energía variable
    ├── briefing-catalog.ts       # Categorías, 15 feeds RSS abiertos y plantillas de apunte
    ├── briefing-prompts.ts       # Prompts de curación editorial y debate IA
    ├── briefing-rss.ts           # Cosecha RSS/Atom en paralelo y fallback determinista
    ├── seed.ts                   # Datos demo Estudio
    ├── finance-seed.ts           # Datos demo Economía
    ├── finance-catalog.ts        # Categorías, radar macro, formatos EUR y CSV
    ├── finance-quotes.ts         # Interfaz QuoteProvider + Yahoo Finance + caché 30 s
    ├── finance-prompts.ts        # System prompt y acciones rápidas financieras
    ├── google-auth.ts            # OAuth 2.0 + cifrado AES-256-GCM en cookies httpOnly + refresh token
    ├── google-api.ts             # Cliente REST Google Calendar v3 y Gmail v1 (texto limpio)
    ├── google-demo.ts            # Datos de ejemplo realistas para Calendario y Gmail
    ├── agenda-prompts.ts         # Prompts de triaje bandeja, borradores, parseo de eventos y chat
    ├── ai.ts                     # Orquestador multi-proveedor con catálogo seleccionable, Vertex AI y fallback automático
    ├── ai-attachments.ts         # Compresión/miniaturas de imágenes, lectura texto y offload > 2,5 MB a Storage
    ├── ai-attachments-server.ts  # Resolución segura de adjuntos en servidor (inline o descarga autenticada desde ai-attachments)
    ├── ai-client.ts              # Lector NDJSON en cliente + contexto de sesión/memoria y guardado sin duplicados
    ├── ai-memory.ts              # Categorías de memoria persistente, formateo de prompt y parser de etiquetas [[MEMORY:...]]
    ├── ai-memory-server.ts       # Carga segura de recuerdos activos en servidor (Supabase Bearer o cliente saneado)
    ├── ai-preferences.ts         # Hook/persistencia de modelo preferido y nivel de razonamiento (low/medium/high)
    ├── use-persistent-chat.ts    # Hook de conversaciones persistentes por módulo y títulos autogenerados
    ├── global-chat-prompts.ts    # System prompt y tarjetas iniciales del Copiloto Global
    ├── ai-web-tools.ts           # Búsqueda web (News/Wiki/arXiv/Yahoo), lectura URL y mercado
    ├── ai-action-tools.ts        # Herramientas híbridas (Estudio y Economía)
    ├── ai-providers/gemini.ts    # Proveedor Gemini (@google/genai, PDF nativo, tools + Python + thinking)
    ├── ai-providers/openai-compatible.ts # Proveedor OpenAI-compatible (OpenRouter, Groq, Ollama)
    ├── study-prompts.ts          # System prompt y acciones rápidas de estudio
    └── utils.ts                  # cn(), ids, fechas, descargas…
```

## 4. Navegación y shell

- `AppShell` envuelve todas las páginas.
- **Escritorio (≥ md)**: `Sidebar` izquierda colapsable (iconos + etiquetas ↔ solo iconos); el estado se
  persiste en `localStorage`.
- **Móvil (< md)**: `TabBar` inferior estilo iOS con 4 iconos, cristal translúcido y `safe-area-inset-bottom`.
- **Modo Estudio = sin distracciones**: el módulo de estudio ocupa toda la altura, con sus propios paneles
  (asignaturas · editor · IA). Además existe un *Modo Enfoque* que oculta todo excepto la lectura.
- **Bloqueo de acceso (`proxy.ts`)**: todas las páginas y rutas `/api/*` requieren una cookie `httpOnly` firmada (`pos_access`) validada contra `APP_ACCESS_PASSWORD` (fail-closed si falta la variable). Las únicas excepciones son `/login`, `/api/access/login` y `/api/briefing/news` cuando incluye el `CRON_SECRET` correcto en `x-cron-secret` o `Authorization: Bearer`. En `/login`, `AppShell` omite la navegación y se puede cerrar sesión desde el modal de Estado.

## 5. Esquema de datos

```mermaid
erDiagram
  SUBJECTS ||--o{ NOTES : contiene
  SUBJECTS ||--o{ PDF_DOCUMENTS : adjunta
  SUBJECTS {
    uuid id PK
    uuid user_id FK
    text name
    text color
    text icon
    int position
    timestamptz created_at
    timestamptz updated_at
  }
  NOTES {
    uuid id PK
    uuid user_id FK
    uuid subject_id FK
    text title
    text content
    timestamptz created_at
    timestamptz updated_at
  }
  PDF_DOCUMENTS {
    uuid id PK
    uuid user_id FK
    uuid subject_id FK
    text name
    bigint size
    text storage_path
    timestamptz created_at
  }
  ACCOUNTS ||--o{ TRANSACTIONS : registra
  ACCOUNTS {
    uuid id PK
    uuid user_id FK
    text name
    text type
    numeric balance
    int position
  }
  PORTFOLIO_POSITIONS {
    uuid id PK
    uuid user_id FK
    text ticker
    text name
    text category
    numeric shares
    numeric avg_buy_price
  }
  TRANSACTIONS {
    uuid id PK
    uuid user_id FK
    uuid account_id FK
    text type
    numeric amount
    text category
    date date
    text note
  }
  DAILY_BRIEFINGS {
    uuid id PK
    uuid user_id FK
    date briefing_date
    text executive_summary
    jsonb items
    boolean ai_generated
    int sources_used
  }
  BRIEFING_PREFERENCES {
    uuid user_id PK
    text[] enabled_categories
    text[] disabled_feed_ids
    jsonb custom_feeds
  }
```

- En **Supabase**: tablas con Row Level Security (`user_id = auth.uid()`), bucket privado `pdfs` (`<user_id>/<subject_id>/<pdf_id>.pdf`), bucket privado `flashcard-images` (`<user_id>/<subject_id>/<image_id>.<ext>`) y bucket privado `ai-attachments` (`<user_id>/<conversation_id>/<file_id>.<ext>`). Incluye `study_folders` (carpetas anidadas dentro de asignaturas), `flashcards` (con `image_occlusion jsonb`), `flashcard_reviews`, `study_stats`, `exams`, `ai_memories`, `ai_conversations` y `ai_messages` con RLS estricto. Ver `supabase/schema.sql`.
- En **local**: base IndexedDB `personal-os` (v8) con stores `subjects`, `study_folders`, `notes`, `pdfs`, `pdf_blobs`,
  `accounts`, `portfolio_positions`, `transactions`, `daily_briefings`, `briefing_preferences`, `flashcards`, `flashcard_reviews`, `study_stats`, `flashcard_images`, `exams`, `ai_memories`, `ai_conversations`, `ai_messages` y `ai_attachment_blobs`.

### Interfaz del repositorio (`lib/storage.ts`)

```ts
interface Repository {
  readonly kind: "local" | "supabase";
  listSubjects(): Promise<Subject[]>;
  createSubject(input: SubjectInput): Promise<Subject>;
  updateSubject(id: string, patch: Partial<SubjectInput>): Promise<Subject>;
  deleteSubject(id: string): Promise<void>;          // borra en cascada apuntes y PDFs

  // Carpetas dentro de asignaturas
  listFolders(subjectId: string): Promise<StudyFolder[]>;
  createFolder(subjectId: string, input: StudyFolderInput): Promise<StudyFolder>;
  updateFolder(id: string, patch: Partial<StudyFolderInput>): Promise<StudyFolder>;
  deleteFolder(id: string): Promise<void>;

  listNotes(subjectId: string): Promise<Note[]>;
  listAllNotes(): Promise<Note[]>;
  getLatestNote(): Promise<Note | null>;
  createNote(subjectId: string, input?: Partial<NoteInput>): Promise<Note>;
  updateNote(id: string, patch: Partial<NoteInput>): Promise<Note>;
  deleteNote(id: string): Promise<void>;

  listPdfs(subjectId: string): Promise<PdfDocument[]>;
  uploadPdf(subjectId: string, file: File, folderId?: string | null): Promise<PdfDocument>;
  updatePdf(id: string, patch: { name?: string; folderId?: string | null }): Promise<PdfDocument>;
  getPdfBlob(pdf: PdfDocument): Promise<Blob>;
  deletePdf(pdf: PdfDocument): Promise<void>;

  listAccounts(): Promise<Account[]>;
  createAccount(input: AccountInput): Promise<Account>;
  updateAccount(id: string, patch: Partial<AccountInput>): Promise<Account>;
  deleteAccount(id: string): Promise<void>;

  listPositions(): Promise<PortfolioPosition[]>;
  createPosition(input: PortfolioPositionInput): Promise<PortfolioPosition>;
  updatePosition(id: string, patch: Partial<PortfolioPositionInput>): Promise<PortfolioPosition>;
  deletePosition(id: string): Promise<void>;

  listTransactions(): Promise<Transaction[]>;
  createTransaction(input: TransactionInput): Promise<Transaction>;
  updateTransaction(id: string, patch: Partial<TransactionInput>): Promise<Transaction>;
  deleteTransaction(id: string): Promise<void>;

  getDailyBriefing(date: string): Promise<DailyBriefing | null>;
  saveDailyBriefing(input: DailyBriefingInput): Promise<DailyBriefing>;
  getBriefingPreferences(): Promise<BriefingPreferences>;
  saveBriefingPreferences(input: BriefingPreferencesInput): Promise<BriefingPreferences>;

  // Fase 5A & 5B · Flashcards, Oclusión de Imágenes y Exámenes
  listFlashcards(subjectId?: string): Promise<Flashcard[]>;
  createFlashcard(input: FlashcardInput): Promise<Flashcard>;
  updateFlashcard(id: string, patch: FlashcardPatch): Promise<Flashcard>;
  deleteFlashcard(id: string): Promise<void>;
  syncNoteFlashcards(noteId: string, subjectId: string, parsed: ParsedFlashcard[]): Promise<SyncNoteFlashcardsResult>;
  reviewFlashcard(id: string, rating: FlashcardRating): Promise<{ card: Flashcard; review: FlashcardReview; stats: StudyStats }>;
  getStudyStats(): Promise<StudyStats>;
  uploadFlashcardImage(subjectId: string, file: File | Blob): Promise<string>;
  getFlashcardImageBlob(imageRef: string): Promise<Blob>;
  listExams(): Promise<Exam[]>;
  createExam(input: ExamInput): Promise<Exam>;
  updateExam(id: string, patch: ExamPatch): Promise<Exam>;
  deleteExam(id: string): Promise<void>;

  // Memoria persistente de IA
  listMemories(): Promise<AIMemory[]>;
  createMemory(input: AIMemoryInput): Promise<AIMemory>;
  updateMemory(id: string, patch: AIMemoryPatch): Promise<AIMemory>;
  deleteMemory(id: string): Promise<void>;

  // Fase 6B · Historial de chats persistente y adjuntos
  listConversations(module?: AIConversationModule, limit?: number): Promise<AIConversation[]>;
  createConversation(input: AIConversationInput): Promise<AIConversation>;
  updateConversation(id: string, patch: AIConversationPatch): Promise<AIConversation>;
  deleteConversation(id: string): Promise<void>;
  listMessages(conversationId: string): Promise<AIMessageRecord[]>;
  addMessage(input: AIMessageInput): Promise<AIMessageRecord>;
  uploadChatAttachment(file: File | Blob, fileName: string, conversationId?: string | null): Promise<{ storagePath: string; mimeType: string; size: number }>;
  getChatAttachmentUrl(storagePath: string): Promise<string>;
}
```

`getRepository()` devuelve `SupabaseRepository` si existen `NEXT_PUBLIC_SUPABASE_URL` y
`NEXT_PUBLIC_SUPABASE_ANON_KEY`; si no, `LocalRepository`. La UI muestra un indicador discreto
("Local" / "Nube").

## 6. Interfaz agnóstica de IA (`lib/ai.ts`)

```ts
interface AIProvider {
  readonly id: string;               // "vertex" | "gemini" | "openrouter" | "groq" | "ollama"
  readonly model: string;
  readonly deepModel?: string;
  isConfigured(): boolean;
  streamEvents(req: AIChatRequest): AsyncIterable<AIStreamEvent>;
  streamChat(req: AIChatRequest): AsyncIterable<string>;   // trozos de texto
}

interface AIChatRequest {
  system?: string;
  messages: { role: "user" | "assistant"; content: string }[];
  attachments?: { kind: "pdf" | "image"; name: string; mimeType: string; base64: string }[];
  reasoning?: "fast" | "deep";
  modelId?: string;
  thinkingLevel?: "low" | "medium" | "high";
}
```

- `getAIProvider()` devuelve un `MultiAIProvider` que enruta al proveedor del `modelId` solicitado (o encadena los configurados por prioridad: **Gemini AI Studio** → **Google Cloud Vertex** → **OpenRouter** → **Groq** → **Ollama**, priorizando Gemini/Vertex cuando se adjunta un PDF). Si el modelo o proveedor devuelve `429` o falla antes de emitir texto, salta automáticamente al fallback configurado e informa en `meta.fallbackFrom`.
- **Gemini AI Studio y Vertex AI** (`lib/ai-providers/gemini.ts`): `@google/genai` → `client.interactions.create`, catálogo seleccionable (`gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.5-flash-lite` y variantes `vertex:gemini-4-*` con `vertexai: true`), selector de nivel de razonamiento Gemini 4 (`low` / `medium` / `high`), herramientas, ejecución de código Python (`code_execution`) y salida estructurada JSON (`response_format`).
- **OpenAI-compatible** (`lib/ai-providers/openai-compatible.ts`): implementa `OpenRouter` (`openrouter/free`), `Groq` (`openai/gpt-oss-120b`) y `Ollama` local con streaming SSE, salida JSON y bucle de herramientas con fallback automático.
- **Memoria persistente (`ai_memories`)**: los recuerdos activos (`perfil`, `estudios`, `economia`, `preferencias`) se inyectan automáticamente en el *System Prompt* de todos los endpoints `/api/ai/*`. Se crean desde la detección silenciosa `[[MEMORY:...]]` en el chat, el botón *"Recordar esto"* en cualquier mensaje o el gestor `AIMemoryModal`.
- **Protección de costes y anti-bucles (Capa 4)**: `lib/ai.ts` aplica en servidor un tope diario (`AI_DAILY_MAX_REQUESTS`, por defecto `80` entre todos los `/api/ai/*`), un limitador de ráfaga por minuto (`AI_RATE_LIMIT_PER_MIN`, por defecto `12`, devolviendo HTTP `429` sin llamar a Gemini/Vertex AI) y `maxOutputTokens` acotado (`4096` en chat rápido, `8192` en estudio/análisis profundo), con contador visible en `AIStatusControl`.
- Las respuestas fluyen en NDJSON (`AIStreamEvent`) combinando estado en vivo, metadatos del modelo/proveedor usado (`meta`), citas verificadas y tarjetas de acción híbrida.
- En la cabecera de los paneles IA, `ModelSelector` permite elegir modelo y nivel de razonamiento y guarda la preferencia en `localStorage`; en el shell (`components/shell/AIStatusControl.tsx`) se configuran el modelo por defecto, el gestor de memoria y el estado de los proveedores.

### Flujo `/api/ai/study`

```mermaid
sequenceDiagram
  participant UI as AIPanel (cliente)
  participant API as /api/ai/study
  participant P as AIProvider (Gemini)
  UI->>API: POST { messages, action?, note?, pdf? (base64) }
  API->>API: construye system prompt + contexto (apunte / PDF)
  API->>P: streamChat()
  P-->>API: trozos de texto
  API-->>UI: text/plain en streaming
  UI->>UI: MarkdownRenderer (GFM + KaTeX) en vivo
```

## 7. Variables de entorno

| Variable | Obligatoria | Uso |
|---|---|---|
| `APP_ACCESS_PASSWORD` | Sí | Contraseña global de acceso (fail-closed; sin ella nadie puede entrar) |
| `AI_PROVIDER` | No | Proveedor preferido (`gemini` o `vertex`; PDFs priorizan siempre `gemini`/`vertex`) |
| `AI_DAILY_MAX_REQUESTS` | No | Tope diario de seguridad entre todos los `/api/ai/*` (por defecto `80`) |
| `AI_RATE_LIMIT_PER_MIN` | No | Límite anti-bucles por minuto en servidor (por defecto `12`) |
| `GEMINI_API_KEY` | No | Proveedor 1A · Google AI Studio (soporte nativo de PDFs) |
| `GEMINI_MODEL` | No | Modelo por defecto (por defecto `gemini-3.8-flash`) |
| `GEMINI_DEEP_MODEL` | No | Modelo modo profundo por defecto (por defecto `gemini-4-hydrogen`) |
| `GOOGLE_CLOUD_PROJECT` | No | Proveedor 1B opcional · ID de proyecto GCP para Vertex AI |
| `GOOGLE_CLOUD_LOCATION` | No | Región Vertex AI (por defecto `global`) |
| `GOOGLE_CLOUD_CREDENTIALS_JSON` | No | Credenciales JSON de cuenta de servicio GCP para Vertex AI |
| `OPENROUTER_API_KEY` | No | Proveedor 2 fallback gratuito (OpenRouter) |
| `OPENROUTER_MODEL` | No | Modelo OpenRouter (por defecto `openrouter/free`) |
| `GROQ_API_KEY` | No | Proveedor 3 fallback rápido (Groq) |
| `GROQ_MODEL` | No | Modelo Groq (por defecto `openai/gpt-oss-120b`) |
| `OLLAMA_BASE_URL` | No | Proveedor 4 opcional local (p. ej. `http://localhost:11434`) |
| `OLLAMA_MODEL` | No | Modelo Ollama (por defecto `llama3.2`) |
| `GOOGLE_CLIENT_ID` | No | ID cliente OAuth 2.0 para Google Calendar y Gmail |
| `GOOGLE_CLIENT_SECRET` | No | Secreto OAuth 2.0 de Google |
| `GOOGLE_REDIRECT_URI` | No | URI callback (`http://localhost:3000/api/google/callback` por defecto) |
| `GOOGLE_TOKEN_SECRET` | No | Clave de cifrado AES-256-GCM para cookies `httpOnly` de Google |
| `NEXT_PUBLIC_SUPABASE_URL` | No | Activa el repositorio Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | No | Activa el repositorio Supabase |
| `CRON_SECRET` | No | Autoriza peticiones automatizadas (`x-cron-secret`) a `/api/briefing/news` |

## 8. Extensión en fases futuras

- **Economía (F2 — implementado)**: `lib/finance-quotes.ts` (tras interfaz `QuoteProvider` con caché de 30 s, búsqueda y gráficas multi-rango `1D`–`5A`), `/api/finance/quotes`, `/api/finance/search`, `/api/finance/chart`, `/api/ai/finance`, exportación CSV patrimonial completa y tablas `accounts`, `portfolio_positions` y `transactions`.
- **Briefing (F3 — implementado)**: `/api/briefing/news` (cosecha paralela de RSS abiertos + curación IA con fallback automático y soporte `CRON_SECRET`), `/api/ai/briefing` (panel de profundización con web search, lectura de artículo y KaTeX), integración directa con Economía y Estudio, y tablas `daily_briefings` y `briefing_preferences`.
- **Agenda y Correo (F4 — implementado)**: OAuth 2.0 Google con cookies `httpOnly` cifradas AES-256-GCM (`/api/google/*`), `lib/google-auth.ts`, `lib/google-api.ts`, Modo Demo elegante (`lib/google-demo.ts`), vistas Agenda/Semana/Mes, creación rápida y por texto natural IA, bandeja Gmail limpia con resumen ejecutivo 30 s y borradores IA (`/api/ai/workspace`), y tarjeta en tiempo real en Morning Briefing.
- **Flashcards estilo RemNote + FSRS (F5A — implementado)**: Segmented Control en Modo Estudio (*Apuntes y PDFs* · *Flashcards* · *Exámenes y PAU*), parser matemático `lib/remnote-parser.ts` (`>>`, `<<`, `<>`, `::`, `;;`, `>>>`/`<<<`/`<->`/`:::`, `{{...}}`/`{{c1::...}}` con LaTeX), sincronización automática Apunte ↔ Flashcards conservando historial FSRS (`source_hash`), algoritmo FSRS-5 en `lib/fsrs.ts`, sesión de repaso en Modo Enfoque con atajos de teclado (`Espacio`/`Enter`, `1`–`4`), generador automático IA (`/api/ai/flashcards`) para apuntes y PDFs, y tablas `flashcards`, `flashcard_reviews` y `study_stats` en Supabase + IndexedDB v4.
- **Oclusión de Imágenes + Gestor de Exámenes y PAU (F5B — implementado)**: Editor interactivo de Oclusión de Imágenes (`ImageOcclusionModal`, `ImageOcclusionView`) con subida/drag & drop/`Ctrl+V`, cajas numeradas redimensionables/agrupables, modos *"Ocultar todas y preguntar una"* / *"Ocultar solo objetivo"* y bucket privado `flashcard-images` (+ IndexedDB `flashcard_images`); Gestor de Exámenes (`ExamsWorkspace`, `ExamModal`) para **Clase** y **PAU** con sincronización opcional a Google Calendar (`/api/google/calendar`), planificador automático (`lib/exam-scheduler.ts`) con diagnóstico FSRS, meta diaria, cola priorizada de repaso, **Centro PAU** unificado con **Simulacro PAU Mixto**, y conexión en tiempo real con la tarjeta de Estudio en Morning Briefing.
- **Fase 6A (implementado)**: Selector de modelos Gemini 4 (`Carbon`, `Neon`, `Hydrogen`) + Vertex AI (`GOOGLE_CLOUD_PROJECT` + `GOOGLE_CLOUD_CREDENTIALS_JSON`), nivel de razonamiento configurable (`low`/`medium`/`high`) y memoria persistente `ai_memories` con detección automática `[[MEMORY:...]]`.
- **Fase 6B · Historial de Chats, Adjuntos Multimodales y Copiloto Global (implementado)**: Tablas `ai_conversations` y `ai_messages` + bucket privado `ai-attachments` en Supabase e IndexedDB v8; barra **"+ Nuevo chat" / "Historial"** (`ChatHistoryBar`) en todos los módulos con título autogenerado, renombrado y borrado; compositor multimodal (`ChatComposer`) con botón clip, pegado `Ctrl+V`, drag & drop, compresión automática de imágenes en navegador y subida previa a Storage para archivos > 2,5 MB (`lib/ai-attachments.ts` y `lib/ai-attachments-server.ts`); y nuevo modo **Chat Global** (`/chat` + `/api/ai/chat`) accesible desde Sidebar, TabBar móvil y `Cmd/Ctrl + K` con toggles opcionales de contexto (Apuntes, Exámenes, Portfolio).
- **Optimización PAU + Aprendizaje Activo + Ritmo Variable + Gráficos de Cartera (implementado)**: Tutor IA de Estudio en modo **Activo (socrático por defecto)** / **Directo** con acciones PAU de Ciencias y Humanidades (`pau_drill`, `grade_attempt`, `active_recall`, `explain_formula`, `summarize`, `improve_latex`); `ReviewSession` con borrador en blanco (`B`) y etiquetado de fallos en 1 clic (`#error-concepto`, `#error-calculo`, `#error-memoria`, `#trampa-pau`) + filtro **Fallos / Débiles** en `FlashcardsWorkspace`; selector de energía diaria (`Ligero` / `Normal` / `Intenso`) en `lib/study-rhythm.ts`, `exam-scheduler.ts`, `ExamsWorkspace` y `FlashcardsWorkspace`; **Modo Blindaje de Exámenes** en `BriefingWorkspace`; respaldo integral en 1 clic (`lib/backup.ts` desde `StorageBadge` en modo Local y Supabase); búsqueda de flashcards y acciones rápidas en `⌘K` (`FileSearchModal`); plantillas técnicas en `EditorToolbar`; y en Economía, **Gráfico de mis inversiones** en `PortfolioSection` (distribución por posición + comparativa porcentual `1M`–`5A`) junto con botón **Encoger / Expandir** persistido (`components/finance/chart-collapse.ts`) en todas las gráficas del módulo.
