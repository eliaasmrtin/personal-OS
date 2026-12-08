# Configuración de Google OAuth 2.0 (Calendar + Gmail + Drive) en Modo Prueba

Esta guía te permite conectar **tu propia cuenta de Gmail, Google Calendar y Google Drive** en **Personal OS** gratis, en ~3 minutos y **sin pasar por el proceso de verificación pública de Google** (usando el estado **Prueba / Testing** con tu cuenta como usuario de prueba).

---

## 1. Crear proyecto en Google Cloud Console

1. Entra en [Google Cloud Console](https://console.cloud.google.com/).
2. Arriba a la izquierda, abre el selector de proyectos y pulsa **Proyecto nuevo** (p. ej. `Personal OS`).
3. Selecciona el proyecto recién creado.

---

## 2. Habilitar las APIs de Calendar, Gmail y Drive

En el menú izquierdo (**APIs y servicios → Biblioteca**), busca y pulsa **Habilitar** en estas tres APIs:

1. **Google Calendar API**
2. **Gmail API**
3. **Google Drive API**

---

## 3. Configurar la Pantalla de consentimiento OAuth (Modo Prueba)

1. Ve a **Google Auth Platform → Público** (o *APIs y servicios → Pantalla de consentimiento de OAuth*).
2. Tipo de usuario: selecciona **Externo** y pulsa **Crear**.
3. Rellena los campos obligatorios:
   - **Nombre de la aplicación**: `Personal OS`
   - **Correo de asistencia**: tu propio Gmail
   - **Correo del desarrollador**: tu propio Gmail
4. Ve a **Acceso a datos → Añadir o quitar permisos (Scopes)** y añade exactamente estos 4 permisos:
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/drive.readonly`
5. Ve a **Público** y asegúrate de que el estado de publicación sea **Prueba (Testing)** (viene así por defecto, **no** pulses "Publicar aplicación").
6. En **Usuarios de prueba (Test users)**, pulsa **+ Añadir usuarios** y escribe **tu propia dirección de Gmail** (la cuenta que vas a conectar).

---

## 4. Crear credenciales de ID de cliente de OAuth

1. Ve a **Clientes → + Crear cliente** (o *Credenciales → Crear credenciales → ID de cliente de OAuth*).
2. Tipo de aplicación: **Aplicación web**.
3. Nombre: `Personal OS Web`.
4. En **URIs de redirección autorizados**, añade:
   - Desarrollo local:
     `http://localhost:3000/api/google/callback`
   - *(Opcional si despliegas en Vercel/dominio propio)*:
     `https://tu-dominio.vercel.app/api/google/callback`
5. Pulsa **Crear** y copia el **ID de cliente** y el **Secreto de cliente**.

---

## 5. Añadir variables en `.env.local`

Copia los valores en tu archivo `.env.local` (junto al resto de tus claves):

```env
GOOGLE_CLIENT_ID=tu-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-tu-secreto
GOOGLE_REDIRECT_URI=http://localhost:3000/api/google/callback
GOOGLE_TOKEN_SECRET=una-frase-larga-aleatoria-para-cifrar-cookies
```

Reinicia el servidor (`npm run dev`), entra en **Agenda y Correo** y pulsa **Conectar Google**.

> **Nota sobre la pantalla de advertencia de Google:** Al estar en modo Prueba, Google mostrará un aviso de *"Google no ha verificado esta aplicación"*. Es completamente normal para uso personal: pulsa **Continuar** (o *Configuración avanzada → Ir a Personal OS*) y acepta los permisos.
