import { NextResponse } from "next/server";
import { getGmailUnreadCount, listCalendarEvents, listGmailMessages } from "@/lib/google-api";
import { getValidGoogleAccessToken, isGoogleOAuthConfigured } from "@/lib/google-auth";
import type { EmailMessageItem, GoogleSummaryResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sortHighlightedEmails(emails: EmailMessageItem[]): EmailMessageItem[] {
  return [...emails]
    .sort((a, b) => {
      if (a.starred !== b.starred) return a.starred ? -1 : 1;
      if (a.unread !== b.unread) return a.unread ? -1 : 1;
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    })
    .slice(0, 6);
}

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
      highlightedEmails: [],
    };
    return NextResponse.json(body);
  }

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

  try {
    const [todayEvents, unreadCount, priorityEmails] = await Promise.all([
      listCalendarEvents(session.accessToken, {
        timeMin: startOfDay.toISOString(),
        timeMax: endOfDay.toISOString(),
        maxResults: 20,
      }).catch(() => []),
      getGmailUnreadCount(session.accessToken).catch(() => 0),
      listGmailMessages(session.accessToken, {
        filter: "priority",
        maxResults: 8,
      }).catch(() => []),
    ]);

    const body: GoogleSummaryResponse = {
      oauthConfigured,
      connected: true,
      email: session.email,
      todayEvents,
      unreadCount,
      highlightedEmails: sortHighlightedEmails(priorityEmails),
    };
    return NextResponse.json(body);
  } catch {
    const body: GoogleSummaryResponse = {
      oauthConfigured,
      connected: true,
      email: session.email,
      todayEvents: [],
      unreadCount: 0,
      highlightedEmails: [],
    };
    return NextResponse.json(body);
  }
}
