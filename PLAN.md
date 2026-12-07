# Personal OS — Plan por fases

Leyenda: `[x]` hecho · `[ ]` pendiente

---

## Fase 1 — Fundaciones + Modo Estudio ✅

### Fundaciones
- [x] `ARQUITECTURA.md` y `PLAN.md`
- [x] Proyecto Next.js (App Router) + TypeScript + Tailwind CSS v4
- [x] Design system "Apple Dark Mode" (tokens, cristal, tipografía de sistema, mono para código)
- [x] Shell: sidebar colapsable (escritorio) + tab bar estilo iOS (móvil)
- [x] PWA: `manifest.json`, iconos, service worker, metadatos `apple-mobile-web-app`
- [x] Capa de datos `lib/storage.ts` con Supabase + fallback automático IndexedDB
- [x] `supabase/schema.sql` (tablas, índices, RLS, bucket `pdfs` con políticas)
- [x] Login mínimo (enlace mágico) solo cuando Supabase está configurado
- [x] Servicio IA agnóstico `lib/ai.ts` + proveedor Gemini (`@google/genai`)
- [x] Placeholders elegantes: Briefing, Economía, Agenda

### Modo Estudio
- [x] Asignaturas: crear, renombrar, color, icono, eliminar
- [x] Apuntes por asignatura: crear, renombrar, eliminar, buscar
- [x] Editor Markdown + LaTeX con 3 vistas: Escribir · Dividida · Lectura/Enfoque
- [x] KaTeX en línea (`$…$`) y en bloque (`$$…$$`) en tiempo real
- [x] Barra de herramientas: encabezados, negrita, cursiva, listas, código, cita, tabla
- [x] Plantillas LaTeX: fracción, integral, sumatorio, matriz, límite (+ derivada, raíz, sistema)
- [x] Autoguardado con indicador discreto + exportar `.md`
- [x] PDFs: subir, listar, previsualizar, abrir en pestaña, eliminar
- [x] Asistente IA (panel derecho colapsable) con contexto de apunte y/o PDF
- [x] Acciones rápidas: Resumir · Explicar fórmula · 5 preguntas de examen · Mejorar LaTeX
- [x] Respuestas IA renderizadas con Markdown + KaTeX (streaming)
- [x] Asignatura de ejemplo "Cálculo" con apunte de demostración de LaTeX complejo
- [x] `npm run build` sin errores de TypeScript/CSS

---

## Fase 2 — Economía ✅

- [x] Modelo de datos: `accounts`, `portfolio_positions` y `transactions` en `supabase/schema.sql` + `lib/storage.ts` (Supabase + IndexedDB fallback + datos demo en `lib/finance-seed.ts`)
- [x] Patrimonio total (liquidez en cuentas + cartera de inversión en EUR) con Modo Privacidad y edición rápida de saldos
- [x] Registro rápido de gastos e ingresos (5 segundos) con filtro por mes/categoría, edición, borrado y exportación `.csv` integral (patrimonio total, cuentas, cartera de acciones/fondos y movimientos)
- [x] Resumen mensual: Ingresos, Gastos, Ahorro neto (€ y %) y gráfico por categorías (`recharts`)
- [x] Radar Macro en vivo (`/api/finance/quotes` con refresco automático cada 30 s, sparklines y fallback): IBEX 35, S&P 500, EUR/USD, Nasdaq 100, Vanguard All-World, Oro y Mercados Emergentes
- [x] Buscador y explorador de acciones/ETFs/fondos (`/api/finance/search` + `/api/finance/chart`) con gráfica en tiempo real e histórico (`1D`–`5A`), rango 52 semanas, drawdown y análisis IA por activo
- [x] Cartera personalizable (añadir/editar/eliminar posiciones con conversión automática a EUR, P&L total €/% y variación diaria), gráfico de inversiones por posición (distribución + comparativa % `1M`–`5A`) y gráficos encogibles en todo Economía (`chart-collapse.ts`) + donut patrimonial (`recharts`)
- [x] Analista IA financiero (`/api/ai/finance`) con acciones rápidas de diversificación, auditoría de gastos y resumen de mercados
- [x] Capacidades agentic transversales en Estudio y Economía: búsqueda web real con citas (`web_search`, `read_webpage`, `lookup_market_asset`), verificación numérica en Python (`code_execution`), selector de razonamiento (`Rápido` / `Profundo`) y edición híbrida de datos (altas/ediciones automáticas con *Deshacer*; borrados con confirmación en 1 clic)

## Fase 3 — Briefing diario ✅

- [x] Cabecera editorial contextual (saludo según hora y fecha en español) + franja compacta de Pulso Diario clicable: Pulso Económico (Patrimonio Total con Modo Privacidad + Nasdaq 100, IBEX 35 y Oro), Último Estudio (acceso en 1 clic al último apunte) y Agenda y Correo (listo para Fase 4)
- [x] `/api/briefing/news`: cosecha paralela (`Promise.allSettled`) de 15 fuentes RSS abiertas (Geopolítica, Política, Economía, Tecnología, Ciencia, Matemáticas y Filosofía), soporte opcional `x-cron-secret` / `CRON_SECRET`, curación editorial en español con `AIProvider` y fallback inteligente RSS cuando no hay IA o falla
- [x] Caché diaria por fecha (`YYYY-MM-DD`) en `daily_briefings` y preferencias personalizables en `briefing_preferences` (`supabase/schema.sql` + `lib/storage.ts` con Supabase e IndexedDB v3), botón "Regenerar briefing" y modal de ajustes de temas y feeds RSS propios
- [x] Interacción en cada pieza: enlace a fuente original, panel lateral colapsable **"Profundizar con IA"** (`/api/ai/briefing` con Markdown + KaTeX + lectura web/búsqueda) y **"Guardar en Estudio"** (crea un apunte directamente en la asignatura elegida)

## Fase 4 — Agenda y Correo ✅

- [x] Capa de IA multi-proveedor gratuita con fallback automático (`lib/ai.ts`): Google Gemini (`gemini-3.8-flash` / PDF nativo) → OpenRouter (`openrouter/free`) → Groq (`openai/gpt-oss-120b`) → Ollama local, más modal discreto de estado/ajustes en sidebar y barra móvil (`AIStatusControl`)
- [x] Conexión OAuth 2.0 con Google (`/api/google/auth`, `/callback`, `/status`, `/disconnect`) con cookies `httpOnly` cifradas AES-256-GCM, refresh token automático y Modo Demo elegante ("Conectar Google" + toggle "Ver datos de ejemplo")
- [x] Vista de Calendario estilo Apple Calendar Dark (`/api/google/calendar`): vistas Agenda (Lista), Semana y Mes, enlaces directos a Google Meet y modal "+ Nuevo evento" con formulario rápido + creación desde texto natural asistida por IA
- [x] Vista de Correo Inteligente (`/api/google/gmail`): filtros Prioritarios / Sin leer / Todos, búsqueda, lectura limpia en modo oscuro, acciones Marcar leído / Archivar / Abrir en Gmail, "Redactar respuesta con IA" y botón estrella **"Resumen ejecutivo de mi bandeja (IA)"** (🔴 / 🟡 / ⚪)
- [x] Panel lateral IA de Agenda y Correo (`/api/ai/workspace`) con acciones rápidas de huecos de estudio, correos urgentes y detección de exámenes/entregas + conexión en tiempo real con la 3ª tarjeta del Pulso Diario en Morning Briefing
- [x] Documentación actualizada: `.env.example`, `GOOGLE_OAUTH_SETUP.md`, `ARQUITECTURA.md` y `PLAN.md`

## Fase 5A — Flashcards estilo RemNote + Repetición Espaciada (FSRS) ✅

- [x] Segmented Control estilo Apple en la cabecera de Modo Estudio: **Apuntes y PDFs**, **Flashcards** (con badge de pendientes) y **Exámenes y PAU** (placeholder listo para Fase 5B)
- [x] Parser exacto de sintaxis RemNote (`lib/remnote-parser.ts`) con soporte completo de Markdown y LaTeX (`$...$` y `$$...$$`): básicas direccionales (`>>`, `<<`, `<>`), Concepto (`::`), Descriptor con contexto jerárquico (`;;`), Multi-línea (`>>>`, `<<<`, `<->`, `:::`) y Cloze con llaves LaTeX anidadas (`{{...}}`, `{{c1::...}}`)
- [x] Sincronización automática Apunte ↔ Flashcards al guardar (conservando historial FSRS por `source_hash` y archivando/eliminando borradas), indicador en vivo **"X flashcards"** en el editor, popover **"Sintaxis RemNote"** con inserción en 1 clic y creación de tarjetas manuales con etiquetas
- [x] Motor FSRS-5 en `lib/fsrs.ts` + Sesión de Repaso en Modo Enfoque total (`ReviewSession`) con progreso, contexto padre, renderizado KaTeX + Cloze `[ … ]`, atajos de teclado (`Espacio`/`Enter`, `1`–`4`), 4 botones con intervalos calculados, edición sobre la marcha y enlace al apunte original
- [x] Dashboard y explorador de Flashcards (`FlashcardsWorkspace`): pendientes hoy, nuevas, aprendidas, racha consecutiva, mazos por asignatura ("Todo pendiente" / "Solo esta asignatura") y filtros
- [x] Generación automática con IA (`/api/ai/flashcards` + `AIFlashcardsModal`) desde el editor de apuntes y desde el visor de PDFs, con previsualización, selección individual e inserción en apunte o guardado directo en el mazo
- [x] Persistencia en Supabase (`flashcards`, `flashcard_reviews`, `study_stats` con RLS en `supabase/schema.sql`) + IndexedDB local v4 (`lib/storage-local.ts` y `lib/storage-supabase.ts`)

## Fase 5B — Oclusión de Imágenes + Gestor de Exámenes (Clases y PAU) ✅

- [x] Flashcards de Oclusión de Imágenes (`ImageOcclusionModal` + `ImageOcclusionView`): subir/arrastrar/pegar (`Ctrl+V`) imagen, dibujar/mover/redimensionar/agrupar rectángulos numerados, modos *"Ocultar todas y preguntar una"* vs *"Ocultar solo la que se pregunta"*, animación de revelado en `ReviewSession` y almacenamiento en bucket `flashcard-images` / IndexedDB v5
- [x] Gestor de Exámenes (`ExamsWorkspace` + `ExamModal`): alta/edición para **Clase / Curso** y **PAU**, fecha/hora con cuenta atrás, alcance automático por asignaturas/apuntes/etiquetas y sincronización opcional con Google Calendar (`/api/google/calendar`)
- [x] Planificador Automático de Exámenes (`lib/exam-scheduler.ts`): diagnóstico en tiempo real (totales, nuevas, vencen tras el examen, baja estabilidad, `% de Preparación` proyectado con FSRS), meta diaria exacta, cola priorizada *"Estudiar cola del examen de hoy"* y **Centro PAU** unificado con desglose por materia y **Simulacro PAU Mixto**
- [x] Conexión con Morning Briefing (`BriefingWorkspace`): tarjeta de Estudio actualizada con tarjetas pendientes hoy, cuenta atrás del próximo examen y acceso en 1 clic a la sesión de repaso del día (`?tab=flashcards&autostart=1`)
- [x] Persistencia en Supabase (`exams`, columna `image_occlusion` y bucket `flashcard-images` con RLS en `supabase/schema.sql`) + IndexedDB v5 (`lib/storage.ts`, `lib/storage-local.ts`, `lib/storage-supabase.ts`) + `npm run build` sin errores
- [x] Carpetas e importación dentro de asignaturas (`study_folders` + `folder_id` en Supabase e IndexedDB v6, árbol colapsable en `SubjectSidebar`, drag & drop entre carpetas, menú "Mover a carpeta" para móvil, subida de PDF directa a carpeta, importación recursiva desde el ordenador de `.md`/`.txt`/`.pdf` en `lib/folder-import.ts` y aviso de resumen)
- [x] Pestaña dedicada `/flashcards` en el menú lateral (`AppShell`) y pulido integral del sistema de estudio: `ReviewSession` con Deshacer (`Z`/`⌘Z`), Posponer 1 día (`S`) y ritmo (`s/tarjeta`), `FlashcardsWorkspace` con Práctica libre por mazo, chips de etiquetas, repaso del filtro actual y exportación `.tsv`, `NoteEditor` con previsualización y repaso directo del apunte actual + tiempo de lectura + copiar Markdown, y botón rápido **"Débiles"** en `ExamsWorkspace`

## Fase 6A — Selector de Modelos Potentes, Vertex AI y Memoria Persistente ✅

- [x] Catálogo seleccionable de modelos Gemini 4 (`Carbon`, `Neon`, `Hydrogen`), Gemini 3.8/3.5, OpenRouter, Groq y Ollama (`ModelSelector`) con nivel de razonamiento (`low`/`medium`/`high`)
- [x] Soporte nativo de Google Cloud Vertex AI (`GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GOOGLE_CLOUD_CREDENTIALS_JSON`) y fallback automático entre proveedores
- [x] Memoria persistente `ai_memories` en Supabase (RLS) e IndexedDB v7 con inyección en `/api/ai/*`, detección silenciosa `[[MEMORY:...]]`, botón *"Recordar esto"* y gestor `AIMemoryModal`

## Fase 6B — Historial de Chats, Adjuntos Multimodales y Chat Global ✅

- [x] Tablas `ai_conversations` y `ai_messages` con RLS `auth.uid() = user_id` y bucket privado `ai-attachments` en `supabase/schema.sql`, más stores e IndexedDB v8 en `lib/storage.ts`, `lib/storage-local.ts` y `lib/storage-supabase.ts`
- [x] Persistencia automática por conversación y sincronización PC/móvil (`lib/use-persistent-chat.ts`) con título corto autogenerado tras el primer mensaje
- [x] Cabecera con **"+ Nuevo chat"** y desplegable **"Historial"** (`ChatHistoryBar` con abrir, renombrar y borrar) en Estudio, Economía, Briefing y Agenda
- [x] Compositor reutilizable (`ChatComposer` + `ChatMessageAttachments`) en todos los chats: clip (`📎`) para imágenes (`png`, `jpg`, `webp`) y archivos (`pdf`, `txt`, `md`, `csv`), pegado `Ctrl+V`, drag & drop y miniaturas con botón `X`
- [x] Compresión automática de imágenes en navegador + offload a Supabase Storage `ai-attachments` para archivos > 2,5 MB con descarga autenticada en servidor (`lib/ai-attachments.ts`, `lib/ai-attachments-server.ts`) y soporte nativo de imágenes en Gemini/Vertex
- [x] Modo **Chat Global (Copiloto)** en `/chat` y `/api/ai/chat` accesible desde barra lateral, barra móvil y `⌘K`, con memoria persistente, modelos elegidos, historial, adjuntos y toggles opcionales de contexto (Apuntes, Exámenes, Portfolio)
- [x] Protección de costes y anti-bucles (Capa 4 en `lib/ai.ts`): `AI_DAILY_MAX_REQUESTS` (`80`/día), `AI_RATE_LIMIT_PER_MIN` (`12`/min) con HTTP `429` en español antes de llamar a los proveedores, `maxOutputTokens` (`4096` rápido / `8192` profundo) y contador en **Estado IA**

## Transversal (continuo)
- [ ] Sincronización offline-first (cola local → Supabase)
- [x] Búsqueda global (⌘K)
- [x] Respaldo integral y portabilidad (`lib/backup.ts`: backup `.json` completo + compendio `.md` de apuntes desde `StorageBadge` y `⌘K`)
- [x] Optimización PAU y aprendizaje activo (IA socrática Activo/Directo, simulacro y corrección PAU Ciencias/Humanidades, borrador en blanco `B` y cuaderno de fallos en `ReviewSession`, energía diaria variable `Ligero`/`Normal`/`Intenso` y Modo Blindaje de Exámenes)
- [ ] Tests (unitarios de repositorios, e2e de flujos clave)
