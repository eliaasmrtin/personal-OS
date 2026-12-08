# Personal OS

Workspace personal unificado construido con **Next.js 16 (App Router + Turbopack)**, **TypeScript** y **Tailwind CSS v4**, preparado para ejecutarse en **PWA móvil y escritorio**, en **modo local (IndexedDB)** o **sincronizado en la nube con Supabase + cola offline**.

## Módulos principales

- **Inicio (`/`)**: Centro de mando diario con resumen rápido de Google Calendar/Gmail, flashcards pendientes y acceso directo a los espacios de trabajo.
- **Estudio (`/estudio`)**: Editor Markdown/LaTeX (KaTeX + Mermaid), editor visual Word (`.docx` con `mammoth`/`docx`), visor PDF anotable con tinta/formas/texto sincronizado (`pdfjs-dist` + `pdf-lib`), importación desde carpetas y **Google Drive**, búsqueda global (`Ctrl/Cmd+K`) y copiloto IA por asignatura.
- **Flashcards (`/flashcards`)**: Repaso espaciado con motor **FSRS-5**, sintaxis tipo **RemNote** (`>>`, `<<`, `<>`, `::`, `;;`, `>>>`, `{{cloze}}`), oclusión de imagen, tutor IA socrático integrado, planificación de exámenes y recordatorios Web Push.
- **Chat (`/chat`)**: Chat global persistente con memoria a largo plazo (`ai_memories`), adjuntos e imágenes generadas guardadas en Storage, herramientas agénticas sobre Study/Agenda/Finance/Briefing y búsqueda web.
- **Briefing (`/briefing`)**: Síntesis diaria de actualidad RSS y mercados con preferencias configurables y exportación directa a apuntes en Estudio.
- **Economía (`/economia`)**: Patrimonio neto, cartera de activos con cotizaciones en tiempo real, radar macro, cashflow/transacciones y planificador DCA.
- **Agenda (`/agenda`)**: Integración OAuth con **Google Calendar**, **Gmail** y **Google Drive** más asistente IA con acciones sobre calendario y correo.

## Arranque rápido

```bash
npm install
cp .env.example .env.local
npm run dev
```

Abre [http://localhost:3000](http://localhost:3000). Sin configurar variables externas, la app funciona en modo **Local (IndexedDB)** para datos de estudio/finanzas.

## Nube con Supabase y Respaldo

1. Copia `.env.example` a `.env.local` y rellena `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
2. Ejecuta [`supabase/schema.sql`](supabase/schema.sql) en el **SQL Editor** de tu proyecto Supabase (incluye el bloque Fase 7 para `pdf_annotations`, `user_settings`, `ai_usage_daily` e `increment_ai_usage_daily`).
3. En la barra lateral (o en el menú **Más** en móvil), abre **Almacenamiento**, inicia sesión con tu cuenta Supabase y usa:
   - **Exportar todo (.json)** para descargar respaldo integral (`schemaVersion: 2`).
   - **Restaurar (.json)** para importar un respaldo previo.
   - **Subir datos locales (IndexedDB) a la nube** para migrar datos, PDFs e imágenes locales a tu cuenta Supabase.

## Variables de entorno opcionales

Consulta [`.env.example`](.env.example) para ver todas las variables soportadas:

- **Supabase**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- **Seguridad / Gate**: `APP_ACCESS_PASSWORD`.
- **IA**: `GEMINI_API_KEY`, `OPENAI_COMPATIBLE_API_KEY` (OpenAI / Groq / OpenRouter / Mistral / DeepSeek) y límite diario `AI_MAX_REQUESTS_PER_DAY`.
- **Google OAuth**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (requiere URL pública HTTPS o localhost autorizado).
- **Web Push**: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`.

## Verificación y scripts

```bash
npm test            # Suite unitaria Vitest (lib/__tests__/*.test.ts)
npm run lint        # ESLint
npx tsc --noEmit    # Comprobación estricta de tipos TypeScript
npm run build       # Compilación de producción Next.js
```

Consulta [`ARQUITECTURA.md`](ARQUITECTURA.md) para el mapa de archivos, modelo de datos e interfaces.
