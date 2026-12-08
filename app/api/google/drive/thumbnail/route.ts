import { NextResponse } from "next/server";
import {
  fetchGoogleDriveThumbnail,
  GoogleDriveApiError,
  isValidDriveFileId,
} from "@/lib/google-api";
import { getValidGoogleAccessToken } from "@/lib/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await getValidGoogleAccessToken();
  if (!session) {
    return NextResponse.json({ error: "No hay sesión de Google." }, { status: 401 });
  }

  const url = new URL(req.url);
  const fileId = (url.searchParams.get("fileId") || "").trim();
  if (!isValidDriveFileId(fileId)) {
    return NextResponse.json({ error: "Identificador inválido." }, { status: 400 });
  }

  const rawSz = Number(url.searchParams.get("sz"));
  const sz = Number.isFinite(rawSz) ? rawSz : 400;

  try {
    const thumb = await fetchGoogleDriveThumbnail(session.accessToken, fileId, sz);
    if (!thumb) {
      return NextResponse.json({ error: "Sin miniatura disponible." }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(thumb.buffer), {
      status: 200,
      headers: {
        "Content-Type": thumb.contentType,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    if (err instanceof GoogleDriveApiError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "No se pudo cargar la miniatura." }, { status: 500 });
  }
}
