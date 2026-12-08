import { NextResponse } from "next/server";
import { GoogleDriveApiError, listGoogleDriveFiles } from "@/lib/google-api";
import { getValidGoogleAccessToken } from "@/lib/google-auth";
import type { DriveFilterMode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseMode(raw: string | null): DriveFilterMode {
  if (raw === "photos" || raw === "docs" || raw === "drive" || raw === "shared") {
    return raw;
  }
  return "recent";
}

export async function GET(req: Request) {
  const session = await getValidGoogleAccessToken();
  if (!session) {
    return NextResponse.json(
      { error: "No hay sesión de Google conectada.", needsAuth: true },
      { status: 401 },
    );
  }

  const url = new URL(req.url);
  const mode = parseMode(url.searchParams.get("mode"));
  const folderId = url.searchParams.get("folderId") || undefined;
  const query = url.searchParams.get("q") || undefined;
  const pageToken = url.searchParams.get("pageToken") || undefined;
  const pageSizeRaw = Number(url.searchParams.get("pageSize"));
  const pageSize = Number.isFinite(pageSizeRaw) ? pageSizeRaw : 40;

  try {
    const data = await listGoogleDriveFiles(session.accessToken, {
      mode,
      folderId,
      query,
      pageToken,
      pageSize,
    });
    return NextResponse.json(data);
  } catch (err) {
    if (err instanceof GoogleDriveApiError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          needsAuth: err.code === "auth_required",
          needsDriveScope: err.code === "insufficient_scope",
          apiDisabled: err.code === "api_disabled",
        },
        { status: err.status },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error al listar archivos de Google Drive." },
      { status: 500 },
    );
  }
}
