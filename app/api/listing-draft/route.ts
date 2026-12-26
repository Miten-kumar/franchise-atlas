import { z } from "zod";
import { readErrorName, readOptions } from "@/lib/ai-read";
import { buildDraft } from "@/lib/listing/draft";
import { requestListingReading } from "@/lib/listing/read";
import { redact } from "@/lib/offer/check";
import { offerMaxLength, offerMinLength } from "@/lib/offer/terms";
import { acceptsPublicWrites, clientBucket, writeDb } from "@/lib/write-db";

export const maxDuration = 60;

const body = z.object({ text: z.string().trim().min(offerMinLength).max(offerMaxLength) });

/** Suggests form values only. The pasted text is never stored or logged. */
export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") !== "same-origin")
    return new Response(null, { status: 403 });
  const parsed = body.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success)
    return Response.json(
      { error: `Paste between ${offerMinLength} and ${offerMaxLength.toLocaleString("en-IN")} characters.` },
      { status: 400 },
    );

  // Shares the advisor's allowance: all three can call the same paid model.
  if (acceptsPublicWrites) {
    const { data, error } = await writeDb().rpc("admit_advisor_request", { p_client: await clientBucket() });
    if (error) return Response.json({ error: "This is unavailable right now. You can still fill in the form yourself." }, { status: 503 });
    if (!data) return Response.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429 });
  }

  const text = redact(parsed.data.text);
  const ai = readOptions();
  const reading = ai
    ? await requestListingReading(text, ai).catch((error) => {
        console.error("listing_reading_failed", { error: readErrorName(error) });
        return undefined;
      })
    : undefined;
  return Response.json(buildDraft(text, reading), { headers: { "cache-control": "no-store" } });
}
