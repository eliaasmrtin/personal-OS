import { NextResponse } from "next/server";
import { getGmailUnreadCount, listCalendarEvents, listGmailMessages } from "@/lib/google-api";
import { getValidGoogleAccessToken, isGoogleOAuthConfigured } from "@/lib/google-auth";
import type { EmailMessageItem, GoogleSummaryResponse } from "@/lib/types";
import { DEFAULT_APP_TIMEZONE, getZonedDayBounds, isValidIanaTimeZone } from "@/lib/utils";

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

export async function GET(req: Request) {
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

  const rawTz = new URL(req.url).searchParams.get("tz");
  const timeZone = isValidIanaTimeZone(rawTz) ? rawTz.trim() : DEFAULT_APP_TIMEZONE;
  const { timeMin, timeMax } = getZonedDayBounds(new Date(), timeZone);

  try {
    const [todayEvents, unreadCount, priorityEmails] = await Promise.all([
      listCalendarEvents(session.accessToken, {
        timeMin,
        timeMax,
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
