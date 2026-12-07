# Personal OS

Aplicación web responsive y PWA con estética **Apple Dark Mode** que unifica tus herramientas personales en 4 modos mentales silenciosos:

1. **Briefing** (`/`) — Placeholder preparado para Fase 3.
2. **Estudio** (`/estudio`) — **Fase 1 completa**: asignaturas, apuntes Markdown + LaTeX (KaTeX) con 3 vistas y Modo Enfoque, gestión/previsualización de PDFs y Asistente IA integrado.
3. **Economía** (`/economia`) — Placeholder preparado para Fase 2.
4. **Agenda y Correo** (`/agenda`) — Placeholder preparado para Fase 4.

Documentación de diseño y hoja de ruta en [`ARQUITECTURA.md`](./ARQUITECTURA.md) y [`PLAN.md`](./PLAN.md).

---

## Arranque rápido

```bash
npm install
cp .env.example .env.local
```

Configura `APP_ACCESS_PASSWORD` en `.env.local` (bloqueo global en `proxy.ts`, fail-closed si falta) y arranca el servidor:

```bash
npm run dev
```

Abre [http://localhost:3000](http://localhost:3000) e inicia sesión en `/login`.
Sin configurar Supabase, la app funciona automáticamente con **IndexedDB local** e incluye una asignatura de ejemplo (*Cálculo*) con un apunte de demostración en LaTeX.

---

## Variables de entorno (`.env.local`)

Copia `.env.example` a `.env.local`:

```bash
cp .env.example .env.local
```

### 1. Activar el Asistente de Estudio con Gemini

```env
GEMINI_API_KEY=tu_clave_de_google_ai_studio
GEMINI_MODEL=gemini-3.8-flash
AI_PROVIDER=gemini
```

### 2. Activar sincronización en la nube con Supabase (opcional)

1. Crea un proyecto en Supabase y ejecuta el SQL de [`supabase/schema.sql`](./supabase/schema.sql) en el **SQL Editor**.
2. Añade tus credenciales públicas a `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://tu-proyecto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=tu_anon_key
```

---

## Verificación

```bash
npm run lint
npm run build
```
