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
| IA | `@google/genai` (Gemini, Interactions API) tras una interfaz agnóstica |
| PWA | `public/manifest.json` + `public/sw.js` + iconos |

## 3. Estructura de carpetas

```
Personal OS/
├── ARQUITECTURA.md · PLAN.md · README.md
├── .env.example                  # Variables opcionales (Supabase, Gemini)
├── supabase/
│   └── schema.sql                # Tablas, RLS y bucket de Storage
├── public/
│   ├── manifest.json             # PWA
│   ├── sw.js                     # Service worker mínimo (network-first)
│   └── icons/                    # Iconos 192/512 + apple-touch
├── app/
│   ├── layout.tsx                # <html>, metadatos, viewport, AppShell
│   ├── globals.css               # Design system (tokens, glass, prose, KaTeX)
│   ├── page.tsx                  # Modo 1 · Briefing (placeholder Fase 3)
│   ├── estudio/page.tsx          # Modo 2 · Estudio (Fase 1, completo)
│   ├── economia/page.tsx         # Modo 3 · Economía (Fase 2, completo)
│   ├── agenda/page.tsx           # Modo 4 · Agenda y Correo (placeholder Fase 4)
│   └── api/
│       ├── ai/
│       │   ├── study/route.ts    # Chat de estudio (streaming, apunte + PDF como contexto)
│       │   ├── finance/route.ts  # Analista financiero (patrimonio + cartera + gastos + macro)
│       │   └── status/route.ts   # ¿Hay proveedor IA configurado?
│       └── finance/
│           ├── quotes/route.ts   # Cotizaciones en vivo + conversión EUR (caché 30 s)
│           ├── search/route.ts   # Búsqueda de acciones, ETFs, fondos e índices
│           └── chart/route.ts    # Series históricas y métricas (1D–5A)
├── components/
│   ├── shell/                    # AppShell, Sidebar (desktop), TabBar (móvil), SW register
│   ├── ui/                       # Primitivas: Modal, ModeHeader…
│   ├── markdown/                 # MarkdownRenderer (GFM + KaTeX)
│   ├── study/                    # StudyWorkspace, SubjectSidebar, NoteEditor, PdfViewer, AIPanel…
│   └── finance/                  # FinanceWorkspace, NetWorthHeader, MacroRadar, Portfolio, Cashflow…
└── lib/
    ├── types.ts                  # Modelos de dominio (Estudio + Economía)
    ├── storage.ts                # Interfaz Repository + selección Supabase/Local
    ├── storage-local.ts          # Implementación IndexedDB (v2: estudio + economía)
    ├── storage-supabase.ts       # Implementación Supabase (Postgres + Storage)
    ├── supabase-client.ts        # Cliente Supabase (solo si hay env vars)
    ├── seed.ts                   # Datos demo Estudio
    ├── finance-seed.ts           # Datos demo Economía
    ├── finance-catalog.ts        # Categorías, radar macro, formatos EUR y CSV
    ├── finance-quotes.ts         # Interfaz QuoteProvider + Yahoo Finance + caché 10 min
    ├── finance-prompts.ts        # System prompt y acciones rápidas financieras
    ├── ai.ts                     # Interfaz AIProvider + registro de proveedores
    ├── ai-providers/gemini.ts    # Implementación Gemini (@google/genai)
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
```

- En **Supabase**: tablas con Row Level Security (`user_id = auth.uid()`), bucket privado `pdfs` con ruta
  `<user_id>/<subject_id>/<pdf_id>.pdf`. Ver `supabase/schema.sql`.
- En **local**: base IndexedDB `personal-os` (v2) con stores `subjects`, `notes`, `pdfs`, `pdf_blobs`,
  `accounts`, `portfolio_positions` y `transactions`.

### Interfaz del repositorio (`lib/storage.ts`)

```ts
interface Repository {
  readonly kind: "local" | "supabase";
  listSubjects(): Promise<Subject[]>;
  createSubject(input: SubjectInput): Promise<Subject>;
  updateSubject(id: string, patch: Partial<SubjectInput>): Promise<Subject>;
  deleteSubject(id: string): Promise<void>;          // borra en cascada apuntes y PDFs

  listNotes(subjectId: string): Promise<Note[]>;
  createNote(subjectId: string, input?: Partial<NoteInput>): Promise<Note>;
  updateNote(id: string, patch: Partial<NoteInput>): Promise<Note>;
  deleteNote(id: string): Promise<void>;

  listPdfs(subjectId: string): Promise<PdfDocument[]>;
  uploadPdf(subjectId: string, file: File): Promise<PdfDocument>;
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
}
```

`getRepository()` devuelve `SupabaseRepository` si existen `NEXT_PUBLIC_SUPABASE_URL` y
`NEXT_PUBLIC_SUPABASE_ANON_KEY`; si no, `LocalRepository`. La UI muestra un indicador discreto
("Local" / "Nube").

## 6. Interfaz agnóstica de IA (`lib/ai.ts`)

```ts
interface AIProvider {
  readonly id: string;               // "gemini" | "openai" | "anthropic" | "ollama"
  readonly model: string;
  isConfigured(): boolean;
  streamChat(req: AIChatRequest): AsyncIterable<string>;   // trozos de texto
}

interface AIChatRequest {
  system?: string;
  messages: { role: "user" | "assistant"; content: string }[];
  attachments?: { kind: "pdf"; name: string; mimeType: string; base64: string }[];
}
```

- `getAIProvider()` lee `AI_PROVIDER` (por defecto `gemini`) y devuelve la implementación registrada.
- **Gemini** (`lib/ai-providers/gemini.ts`): `@google/genai` → `client.interactions.create({ stream: true })`,
  modelo configurable con `GEMINI_MODEL` (por defecto `gemini-3.8-flash`). Los PDFs se envían como contenido
  `document` en base64; el historial se aplana en el turno de usuario (sin estado en servidor, `store: false`).
- Añadir un proveedor nuevo = crear `lib/ai-providers/<id>.ts` que implemente `AIProvider` y registrarlo.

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
| `GEMINI_API_KEY` | No (sin ella la IA queda desactivada con aviso) | Proveedor IA por defecto |
| `GEMINI_MODEL` | No | Por defecto `gemini-3.8-flash` |
| `AI_PROVIDER` | No | `gemini` (por defecto) |
| `NEXT_PUBLIC_SUPABASE_URL` | No | Activa el repositorio Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | No | Activa el repositorio Supabase |

## 8. Extensión en fases futuras

- **Economía (F2 — implementado)**: `lib/finance-quotes.ts` (tras interfaz `QuoteProvider` con caché de 30 s, búsqueda y gráficas multi-rango `1D`–`5A`), `/api/finance/quotes`, `/api/finance/search`, `/api/finance/chart`, `/api/ai/finance`, exportación CSV patrimonial completa y tablas `accounts`, `portfolio_positions` y `transactions`.
- **Briefing (F3)**: `/api/ai/briefing` reutiliza `AIProvider` (+ grounding con búsqueda) y cachea el briefing diario.
- **Agenda (F4)**: OAuth Google (Supabase Auth provider) + `lib/google/*` para Gmail y Calendar.
