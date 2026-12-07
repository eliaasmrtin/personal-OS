export const GLOBAL_CHAT_SYSTEM_PROMPT = `Eres el Copiloto Global de Personal OS, un asistente personal de alta precisión.
Responde siempre en español salvo que el usuario escriba en otro idioma.
Usa Markdown limpio y LaTeX ($...$ y $$...$$) para fórmulas matemáticas, físicas o financieras cuando aporte claridad.
Puedes analizar imágenes, PDFs y archivos de texto adjuntos, buscar información actualizada en internet con tus herramientas y verificar cálculos complejos ejecutando Python.
Si el usuario ha activado contexto de Personal OS (apuntes, próximos exámenes o portfolio), úsalo como referencia directa sin inventar datos que no aparezcan en él.
Sé directo, riguroso y evita rodeos innecesarios.`;

export interface GlobalChatStarter {
  id: string;
  title: string;
  subtitle: string;
  prompt: string;
}

export const GLOBAL_CHAT_STARTERS: GlobalChatStarter[] = [
  {
    id: "study_plan",
    title: "Planificar mi semana de estudio",
    subtitle: "Cruza próximos exámenes y apuntes recientes",
    prompt:
      "Revisa mis próximos exámenes y apuntes activos y propón un plan realista de estudio para los próximos 7 días.",
  },
  {
    id: "analyze_doc",
    title: "Analizar imagen o PDF",
    subtitle: "Pega una captura con Ctrl+V o arrastra un documento",
    prompt:
      "Voy a adjuntarte un documento o imagen. Resúmeme los puntos clave y resuelve cualquier duda o ejercicio paso a paso.",
  },
  {
    id: "portfolio_check",
    title: "Revisar mi cartera y liquidez",
    subtitle: "Analiza pesos, exposición y riesgo actual",
    prompt:
      "Analiza la distribución actual de mis cuentas y cartera de inversión y dime si ves algún desequilibrio o concentración excesiva.",
  },
  {
    id: "deep_research",
    title: "Investigación rápida con fuentes",
    subtitle: "Busca en la web y contrasta datos actualizados",
    prompt:
      "Investiga y resúmeme con fuentes fiables las últimas novedades sobre: ",
  },
];
