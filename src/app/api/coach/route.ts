import Anthropic from "@anthropic-ai/sdk";
import { auth } from "@/auth";
import { buildCoachContext } from "@/lib/coach-context";
import { coachErrorMessage, getCoachKey } from "@/lib/coach-key";
import { buildCoachSystemPrompt } from "@/lib/coach-prompt";
import {
  costMicros,
  dailyBudgetCents,
  isOverDailyBudget,
  recordCoachUsage,
} from "@/lib/coach-budget";

export const runtime = "nodejs";

// Prevents one user from firing concurrent host-key requests to race past the
// daily spend check before usage is recorded at the end of a stream.
const activeHostRequests = new Set<string>();

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 2000) {
    return new Response("Missing or invalid question", { status: 400 });
  }

  const userId = session.user.id;
  const coachKey = await getCoachKey(userId);
  if (!coachKey) {
    return new Response("Add your Claude key in Settings to use the coach.", { status: 400 });
  }
  if (!coachKey.ownKey) {
    if (activeHostRequests.has(userId)) {
      return new Response("Please wait for your current Coach answer to finish.", { status: 429 });
    }
    activeHostRequests.add(userId);
    try {
      if (await isOverDailyBudget(userId)) {
        activeHostRequests.delete(userId);
        return new Response(
          `Daily Coach limit reached (${dailyBudgetCents()} cents). Try again tomorrow.`,
          { status: 429 }
        );
      }
    } catch (err) {
      activeHostRequests.delete(userId);
      throw err;
    }
  }

  let context: string;
  try {
    context = await buildCoachContext(userId);
  } catch (err) {
    if (!coachKey.ownKey) activeHostRequests.delete(userId);
    throw err;
  }

  const client = new Anthropic({ apiKey: coachKey.apiKey });
  const claudeStream = client.messages.stream({
    model: "claude-haiku-5-5",
    max_tokens: 4096,
    thinking: { type: "adaptive" },
    system: buildCoachSystemPrompt(context),
    messages: [{ role: "user", content: question }],
  });

  let usageRecorded = false;
  const releaseHostSlot = () => {
    if (!coachKey.ownKey) activeHostRequests.delete(userId);
  };

  const encoder = new TextEncoder();
  const responseStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      claudeStream.on("text", (delta) => {
        controller.enqueue(encoder.encode(delta));
      });
      let failed = false;
      claudeStream.on("error", (err) => {
        console.error("Coach stream error:", err instanceof Error ? err.message : "unknown");
        failed = true;
        releaseHostSlot();
        controller.enqueue(encoder.encode(`\n\n${coachErrorMessage(err, coachKey.ownKey)}`));
        controller.close();
      });
      claudeStream.on("end", async () => {
        if (failed) return;
        if (coachKey.ownKey) {
          controller.close();
          return;
        }
        try {
          const final = await claudeStream.finalMessage();
          usageRecorded = true;
          await recordCoachUsage(
            userId,
            costMicros(final.usage.input_tokens, final.usage.output_tokens)
          );
        } catch (err) {
          console.error("Failed to record Coach usage:", err instanceof Error ? err.message : "unknown");
        } finally {
          releaseHostSlot();
        }
        controller.close();
      });
    },
    cancel() {
      claudeStream.abort();
      releaseHostSlot();
      if (!coachKey.ownKey && !usageRecorded) {
        usageRecorded = true;
        const approxInputTokens = Math.ceil((context.length + question.length) / 4);
        void recordCoachUsage(userId, costMicros(approxInputTokens, 0)).catch((err) => {
          console.error("Failed to record cancelled Coach usage:", err instanceof Error ? err.message : "unknown");
        });
      }
    },
  });

  return new Response(responseStream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
