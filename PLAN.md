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

## Fase 2 — Economía ✅ (actual)

- [x] Modelo de datos: `accounts`, `portfolio_positions` y `transactions` en `supabase/schema.sql` + `lib/storage.ts` (Supabase + IndexedDB fallback + datos demo en `lib/finance-seed.ts`)
- [x] Patrimonio total (liquidez en cuentas + cartera de inversión en EUR) con Modo Privacidad y edición rápida de saldos
- [x] Registro rápido de gastos e ingresos (5 segundos) con filtro por mes/categoría, edición, borrado y exportación `.csv` integral (patrimonio total, cuentas, cartera de acciones/fondos y movimientos)
- [x] Resumen mensual: Ingresos, Gastos, Ahorro neto (€ y %) y gráfico por categorías (`recharts`)
- [x] Radar Macro en vivo (`/api/finance/quotes` con refresco automático cada 30 s, sparklines y fallback): IBEX 35, S&P 500, EUR/USD, Nasdaq 100, Vanguard All-World, Oro y Mercados Emergentes
- [x] Buscador y explorador de acciones/ETFs/fondos (`/api/finance/search` + `/api/finance/chart`) con gráfica en tiempo real e histórico (`1D`–`5A`), rango 52 semanas, drawdown y análisis IA por activo
- [x] Cartera personalizable (añadir/editar/eliminar posiciones con conversión automática a EUR, P&L total €/% y variación diaria) + donut patrimonial (`recharts`)
- [x] Analista IA financiero (`/api/ai/finance`) con acciones rápidas de diversificación, auditoría de gastos y resumen de mercados

## Fase 3 — Briefing diario

- [ ] `/api/ai/briefing`: 5 noticias del día (geopolítica, economía, tecnología, ciencia,
      matemáticas, filosofía) usando `AIProvider` + búsqueda/grounding
- [ ] Resumen del día en 3 líneas + "idea para pensar"
- [ ] Caché diaria (tabla `briefings`) y generación programada
- [ ] Vista de tarjetas con lectura en modo enfoque

## Fase 4 — Agenda y Correo

- [ ] OAuth Google (scopes Gmail readonly + Calendar) vía Supabase Auth
- [ ] Bandeja priorizada con resúmenes IA y respuestas sugeridas
- [ ] Vista de agenda (día / semana) + creación rápida de eventos
- [ ] Integración: bloques de estudio en el calendario desde el Modo Estudio

## Transversal (continuo)
- [ ] Sincronización offline-first (cola local → Supabase)
- [ ] Búsqueda global (⌘K)
- [ ] Tests (unitarios de repositorios, e2e de flujos clave)
