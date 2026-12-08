# Personal OS — Arquitectura y Contrato Técnico

> Documento vivo actualizado al estado real del repositorio.

## 1. Visión General

Aplicación Next.js 16 (App Router, Turbopack, TypeScript estricto) con PWA (`public/sw.js` + `public/offline.html`) y doble backend transparente tras una única interfaz `Repository`:

- **Modo Local**: IndexedDB (`personal-os-db` v9 + `personal-os-offline-queue`) y `localStorage`.
- **Modo Nube con resiliencia offline**: `OfflineSyncRepository` envuelve `SupabaseRepository` en `getRepository()`, enviando operaciones autenticadas por usuario (`auth.uid()` + RLS) y encolando mutaciones offline para reintentar automáticamente al recuperar conectividad.

## 2. Mapa Real de Directorios

```text
app/
├── page.tsx, layout.tsx, globals.css   # Inicio (HomeWorkspace) y shell raíz PWA
├── login/page.tsx                      # Acceso protegido con APP_ACCESS_PASSWORD
├── estudio/page.tsx                    # Estudio (apuntes MD/Word/PDF, carpetas, IA)
├── flashcards/page.tsx                 # Repaso FSRS-5, RemNote, exámenes, Push
├── chat/page.tsx                       # Chat agéntico global con historial y memoria
├── briefing/page.tsx                   # Briefing RSS + síntesis IA
├── economia/page.tsx                   # Patrimonio, cartera, cashflow y DCA
├── agenda/page.tsx                     # Google Calendar, Gmail, Drive y asistente IA
└── api/
    ├── access/{login,logout}/          # Gate HMAC-SHA256
    ├── ai/{status,chat,study,flashcards,flashcard-tutor,finance,briefing,workspace}/
    ├── briefing/news/                  # Lectura RSS + síntesis por fecha IANA
    ├── finance/{quotes,chart,search}/  # Datos de mercado
    ├── google/{auth,callback,status,disconnect,summary,calendar,gmail,drive}/
    └── notifications/{vapid-key,subscriptions,preferences,test,cron}/

components/
├── shell/      # AppShell (sidebar + 5-tab móvil + hoja Más), StorageBadge, AIStatusControl, AIMemoryModal, FileSearchModal
├── home/       # HomeWorkspace
├── study/      # StudyWorkspace, NoteEditor, VisualWordEditor, PdfViewer, PdfAnnotatedPage, ReviewSession, FlashcardTutor, ImageOcclusion*
├── chat/       # GlobalChatWorkspace
├── briefing/   # BriefingWorkspace, BriefingAIPanel, BriefingSettingsModal, SaveToStudyModal
├── finance/    # FinanceWorkspace, PortfolioSection, CashflowSection, DcaModal, AssetExplorer, MacroRadar
├── agenda/     # AgendaWorkspace, CalendarSection, MailSection, EventModal, AgendaAIPanel
├── markdown/   # MarkdownRenderer (KaTeX + GFM), MermaidDiagram
└── ui/         # Modal (portal a document.body), ResizablePanel, ChatComposer, GoogleDrivePickerModal, ModelSelector

lib/
├── storage.ts              # Interfaz Repository y factoría getRepository()
├── storage-local.ts        # IndexedDB LocalRepository (v9)
├── storage-supabase.ts     # SupabaseRepository (RLS + buckets study-pdfs / ai-attachments)
├── storage-sync.ts         # OfflineSyncRepository (cola automática + flush)
├── offline-queue.ts        # Cola persistente IndexedDB personal-os-offline-queue
├── user-settings-sync.ts   # Sincronización bidireccional user_settings (DCA, prioridades, ritmo)
├── backup.ts               # Exportación v2, validación, importFullBackup y migrateLocalToSupabase
├── pdf-annotations.ts      # Persistencia local + fusión de anotaciones PDF
├── remnote-parser.ts       # Parser de sintaxis RemNote y clozes
├── fsrs.ts                 # Motor FSRS-5
├── ai.ts                   # Selección de proveedor, cuotas distribuidas, prompts base
├── ai-providers/           # gemini.ts y openai-compatible.ts
├── ai-action-tools.ts      # Tool calling transversal (Estudio, Flashcards, Exámenes, Economía y Agenda)
├── global-ai-actions.ts    # Ejecutor cliente de acciones multi-dominio desde /chat
├── global-context-builder.ts # Contexto agregado de toda la app para Copiloto Global
├── url-security.ts         # Guardas SSRF (isBlockedIp, isBlockedHostname, validatePublicUrl)
├── access-gate.ts          # Tokens HMAC-SHA256, comparación tiempo constante, sanitizeNextPath
├── notification-schedule.ts# Ventanas horarias en zona IANA y payloads Web Push
├── use-persistent-chat.ts  # Historial por conversación + hidratación de imágenes IA en Storage
├── utils.ts                # Utilidades comunes y cálculo horario IANA (DEFAULT_APP_TIMEZONE)
└── __tests__/              # Tests unitarios Vitest

supabase/
└── schema.sql              # Tablas, triggers, RLS, RPCs y Storage policies
```

## 3. Modelo de Datos en Supabase (`supabase/schema.sql`)

- **Estudio y Flashcards**: `subjects`, `study_folders` (jerarquía autorreferenciada con `parent_id`), `notes`, `pdf_documents` + Storage privado `study-pdfs`, `pdf_annotations` (`pages` JSONB + `updated_at`), `flashcards` (estado FSRS-5 e imágenes de oclusión), `flashcard_reviews`, `study_stats`, `exams`.
- **Economía**: `accounts`, `portfolio_positions`, `transactions`.
- **Briefing y Notificaciones**: `daily_briefings`, `briefing_preferences`, `push_subscriptions`, `notification_preferences`.
- **IA y Preferencias**: `ai_memories`, `ai_conversations`, `ai_messages` + Storage privado `ai-attachments`, `user_settings` (`dca_plan`, `flashcard_priorities`, `study_rhythm`), y `ai_usage_daily` + función `public.increment_ai_usage_daily(p_date, p_max)` (`service_role`).

Todas las tablas de usuario aplican Row-Level Security con `user_id = auth.uid()`.

## 4. Seguridad y Resiliencia

- **Protección de acceso (`proxy.ts`)**: Exige cookie HMAC `pos_access` válida cuando `APP_ACCESS_PASSWORD` está configurada y bloquea open redirects con `sanitizeNextPath`.
- **Service Worker (`public/sw.js`)**: Excluye `/api/`, `/login`, `/_next/webpack-hmr` y orígenes externos; ante fallos de navegación offline sirve `/offline.html` cacheado.
- **Anti-SSRF (`lib/url-security.ts`)**: Valida protocolos públicos, bloquea IPs privadas/link-local/CGNAT/loopback/ULA y resuelve DNS antes de hacer fetch.
- **Zona horaria IANA (`lib/utils.ts`)**: Todos los resúmenes de Briefing, Agenda, Finanzas y límites diarios de IA usan `getZonedDateKey` / `getZonedDayBounds` (por defecto `Europe/Madrid` o parámetro `tz`).
