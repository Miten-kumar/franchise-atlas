import { z } from "zod";
import { readErrorName, readOptions } from "@/lib/ai-read";
import { listBrands } from "@/lib/db";
import { buildReport, findBrand, redact, validateReading } from "@/lib/offer/check";
import { requestReading } from "@/lib/offer/read";
import { offerMaxLength, offerMinLength } from "@/lib/offer/terms";
import { acceptsPublicWrites, clientBucket, writeDb } from "@/lib/write-db";

export const maxDuration = 60;

const body = z.object({
  text: z.string().trim().min(offerMinLength).max(offerMaxLength),
  brand: z.string().trim().max(160).optional(),
});

/** The offer is private to the visitor: it is never stored, and never logged. */
export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") !== "same-origin")
    return new Response(null, { status: 403 });
  const parsed = body.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success)
    return Response.json(
      { error: `Paste between ${offerMinLength} and ${offerMaxLength.toLocaleString("en-IN")} characters of the offer.` },
      { status: 400 },
    );

  // Shares the advisor's allowance: both can call the same paid model.
  if (acceptsPublicWrites) {
    const { data, error } = await writeDb().rpc("admit_advisor_request", { p_client: await clientBucket() });
    if (error) return Response.json({ error: "The offer checker is unavailable right now." }, { status: 503 });
    if (!data) return Response.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429 });
  }

  const text = redact(parsed.data.text);
  const brand = parsed.data.brand ? findBrand(parsed.data.brand, await listBrands()) : undefined;

  let reading;
  const ai = readOptions();
  if (ai) {
    try {
      const checked = validateReading(text, await requestReading(text, ai));
      if (checked.dropped) console.warn("offer_reading_dropped", { count: checked.dropped });
      reading = checked;
    } catch (error) {
      console.error("offer_reading_failed", { error: readErrorName(error) });
    }
  }
  return Response.json(buildReport(text, reading, brand), {
    headers: { "cache-control": "no-store" },
  });
}
