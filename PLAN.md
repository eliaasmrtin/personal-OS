# Personal OS — Plan Maestro

## Fases completadas

- **Fase 0 — Shell y núcleo modular**: Layout global (`AppShell`), navegación multipágina (`Inicio`, `Estudio`, `Flashcards`, `Chat`, `Briefing`, `Economía`, `Agenda`), puerta de acceso (`proxy.ts` + `/login`) y sistema de almacenamiento dual (`Repository` en `LocalRepository` + `SupabaseRepository`).
- **Fase 1 — Módulo Estudio**: Árbol de asignaturas y subcarpetas anidadas (`study_folders`), editor Markdown/LaTeX/Mermaid, editor visual Word (`.docx` con `mammoth` y exportación `docx`), visor PDF interactivo con anotaciones vectoriales/texto (`PdfViewer` + `pdf-lib`), búsqueda global (`FileSearchModal`), importación desde carpetas y **Google Drive**, y copiloto IA por contexto.
- **Fase 2 — Flashcards FSRS-5 y Exámenes**: Parser sintaxis **RemNote** (`remnote-parser.ts`), algoritmo **FSRS-5** (`fsrs.ts`), oclusión de imagen (`ImageOcclusionModal` / `ImageOcclusionView`), tutor IA por tarjeta (`FlashcardTutor`), planificador de exámenes (`ExamsWorkspace` + `exam-scheduler.ts`) y notificaciones **Web Push** programadas (`/api/notifications/*`).
- **Fase 3 — Briefing y Economía**: Lectura de fuentes RSS (`briefing-rss.ts`) con guardas SSRF (`url-security.ts`), generación y guardado directo a Estudio, gestión de cuentas bancarias, transacciones, cartera con cotizaciones en tiempo real (`/api/finance/*`), radar macro y planificador DCA (`portfolio-dca.ts`).
- **Fase 4 — Agenda y Chat Agéntico Global**: Conexión OAuth con Google Calendar, Gmail y Drive (`/api/google/*`), resumen diario en Inicio (`/`), asistente global en `/chat`, memoria persistente en la nube (`ai_memories`), generación/adjuntos de imágenes en chat (`uploadChatAttachment`) y catálogo multi-proveedor Gemini + OpenAI-compatible (`lib/ai.ts`).
- **Fase 5 — PWA Offline, Sincronización Total y Hardening**:
  - Navegación móvil Apple-HIG (5 tabs + hoja **Más** con controles completos de almacenamiento, IA, memoria y cierre de sesión; portales modales con `createPortal`).
  - Sincronización en Supabase de anotaciones PDF (`pdf_annotations`) y preferencias de usuario (`user_settings`: plan DCA, prioridades de flashcards y ritmo de estudio) con degradación segura si falta migración.
  - Respaldo v2 exportable/restaurable (`.json`) y migración **Local → Supabase** en 1 clic incluyendo binarios PDF e imágenes de oclusión.
  - Cola de mutaciones offline en IndexedDB (`offline-queue.ts` + `OfflineSyncRepository` en `storage-sync.ts`) y página fallback PWA (`/offline.html` en `sw.js`).
  - Límite diario distribuido de IA en Supabase (`ai_usage_daily` + RPC `increment_ai_usage_daily`), hidratación de imágenes generadas en historial, normalización horaria con zona IANA (`Europe/Madrid` / cliente `tz`) y suite de pruebas unitarias con Vitest (`npm test`).

## Mantenimiento continuo

- Ejecutar el bloque **Fase 7** de [`supabase/schema.sql`](supabase/schema.sql) en cualquier proyecto Supabase existente antes de usar sincronización de anotaciones PDF, preferencias y cuota distribuida.
- Ejecutar `npm test && npm run lint && npx tsc --noEmit && npm run build` antes de cada despliegue a producción en Vercel.
