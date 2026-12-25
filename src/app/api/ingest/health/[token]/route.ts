import { NextResponse } from "next/server";
import { aggregateDailyMetrics, extractPayload } from "@/lib/health-parse";
import { importWorkouts, saveDailyMetrics } from "@/lib/health-ingest";
import { findUserByLinkToken } from "@/lib/tokens";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB

async function readBoundedText(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return "";
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

// Receives the Health Auto Export app's REST push. The phone has no browser
// session, so the user's personal HEALTH link token in the URL is the credential.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const user = await findUserByLinkToken("HEALTH", token);
  if (!user) {
    console.warn("[ingest] rejected: unknown link");
    return NextResponse.json({ error: "Unknown link" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413, headers: { "Cache-Control": "no-store" } });
  }

  const rawBody = await readBoundedText(request, MAX_BODY_BYTES);
  if (rawBody === null) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413, headers: { "Cache-Control": "no-store" } });
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    parsedBody = null;
  }

  const payload = extractPayload(parsedBody);
  if (!payload) {
    return NextResponse.json(
      { error: "Expected Health Auto Export JSON with data.metrics or data.workouts" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const perDay = aggregateDailyMetrics(payload.metrics);
  await saveDailyMetrics(user.id, perDay);
  const { swimCount, gymCount, skipped } = await importWorkouts(user.id, payload.workouts);

  // Counts and workout type names only (never health values or user ids).
  console.log(
    "[ingest]",
    JSON.stringify({
      metrics: payload.metrics.length,
      workouts: payload.workouts.length,
      swim: swimCount,
      gym: gymCount,
      skippedTypes: [...new Set(skipped)].slice(0, 10),
    })
  );

  return NextResponse.json(
    {
      ok: true,
      daysUpdated: perDay.size,
      swimWorkouts: swimCount,
      gymWorkouts: gymCount,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
