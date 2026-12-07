import "server-only";

import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { extractBearerToken } from "./access-gate";

let adminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = (
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  )?.trim();

  if (!url || !key) return null;

  if (!adminClient) {
    adminClient = createClient(url, key, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }

  return adminClient;
}

export async function getAuthenticatedUser(
  req: Request,
): Promise<{ user: User | null; admin: SupabaseClient | null; error?: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    return {
      user: null,
      admin: null,
      error: "Supabase del servidor no configurado (falta SUPABASE_SECRET_KEY).",
    };
  }

  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return { user: null, admin, error: "Falta sesión de Supabase." };
  }

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) {
    return { user: null, admin, error: "Sesión de Supabase inválida o expirada." };
  }

  return { user: data.user, admin };
}
