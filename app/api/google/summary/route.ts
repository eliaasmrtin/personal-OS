import { NextResponse } from "next/server";
import { getGmailUnreadCount, listCalendarEvents } from "@/lib/google-api";
import { getValidGoogleAccessToken, isGoogleOAuthConfigured } from "@/lib/google-auth";
import type { GoogleSummaryResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const oauthConfigured = isGoogleOAuthConfigured();
  const session = await getValidGoogleAccessToken();

  if (!session) {
    const body: GoogleSummaryResponse = {
      oauthConfigured,
      connected: false,
      email: null,
      todayEvents: [],
      unreadCount: 0,
    };
    return NextResponse.json(body);
  }

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

  try {
    const [todayEvents, unreadCount] = await Promise.all([
      listCalendarEvents(session.accessToken, {
        timeMin: startOfDay.toISOString(),
        timeMax: endOfDay.toISOString(),
        maxResults: 20,
      }).catch(() => []),
      getGmailUnreadCount(session.accessToken).catch(() => 0),
    ]);

    const body: GoogleSummaryResponse = {
      oauthConfigured,
      connected: true,
      email: session.email,
      todayEvents,
      unreadCount,
    };
    return NextResponse.json(body);
  } catch {
    const body: GoogleSummaryResponse = {
      oauthConfigured,
      connected: true,
      email: session.email,
      todayEvents: [],
      unreadCount: 0,
    };
    return NextResponse.json(body);
  }
}
