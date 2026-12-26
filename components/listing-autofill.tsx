"use client";
import { useRef, useState } from "react";
import { Loader2, WandSparkles } from "lucide-react";
import type { DraftField, ListingDraft, Suggestion } from "@/lib/listing/draft";
import { offerMaxLength, offerMinLength } from "@/lib/offer/terms";

const labels: Record<DraftField, string> = {
  brand: "Brand name",
  category: "Category",
  website: "Brand website",
  originCity: "Origin city",
  originState: "Origin state",
  outletsCount: "Outlets in India",
  minInvestment: "Minimum investment",
  maxInvestment: "Maximum investment",
  franchiseFee: "Franchise fee",
  area: "Area required",
};

/** Fills empty fields of the listing form from pasted text. `onFill` returns
 * false for a field that already holds something, which is left as it is. */
export function ListingAutofill({ onFill }: { onFill: (s: Suggestion) => boolean }) {
  const text = useRef<HTMLTextAreaElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ filled: Suggestion[]; kept: Suggestion[] } | null>(null);

  async function read() {
    const value = text.current?.value.trim() ?? "";
    setResult(null);
    if (value.length < offerMinLength) {
      setError(`Paste at least ${offerMinLength} characters.`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/listing-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: value }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "The text couldn’t be read just now.");
        return;
      }
      const filled: Suggestion[] = [];
      const kept: Suggestion[] = [];
      for (const s of (data as ListingDraft).suggestions) (onFill(s) ? filled : kept).push(s);
      setResult({ filled, kept });
    } catch {
      setError("The text couldn’t be read just now.");
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="lf-section lf-autofill">
      <summary>
        <WandSparkles size={18} aria-hidden="true" /> Fill from a brochure
        <span className="lf-opt">Optional</span>
      </summary>
      <div className="stack">
        <label className="lf-label" htmlFor="listing-text">
          <span>Paste your brochure or franchise details</span>
        </label>
        <textarea
          id="listing-text"
          ref={text}
          className="lf-input"
          rows={6}
          maxLength={offerMaxLength}
          aria-describedby="listing-text-help"
        />
        <p className="lf-help" id="listing-text-help">
          English, Hindi or Gujarati. We don’t store this text. We remove phone
          numbers and emails that we recognise, and may send the rest to OpenAI
          to read. Only empty fields are filled, and you check everything before
          you submit.
        </p>
        <div>
          <button type="button" className="btn secondary" disabled={pending} onClick={() => void read()}>
            {pending ? (
              <>
                <Loader2 size={17} className="lf-spin" aria-hidden="true" /> Reading…
              </>
            ) : (
              "Fill the form"
            )}
          </button>
        </div>
        <div aria-live="polite">
          {error && <p className="notice error">{error}</p>}
          {result && !result.filled.length && (
            <p className="notice">
              {result.kept.length
                ? "Nothing was changed, because those fields are already filled."
                : "We couldn’t find listing details in that text. Please fill in the form below."}
            </p>
          )}
          {result && result.filled.length > 0 && (
            <>
              <p>
                <strong>Please check these before you submit:</strong>
              </p>
              <ul className="lf-found">
                {result.filled.map((s) => (
                  <li key={s.field}>
                    <a href={"#" + s.field}>{labels[s.field]}</a>
                    <q>{s.excerpt}</q>
                  </li>
                ))}
              </ul>
              {result.kept.length > 0 && (
                <p className="lf-help">
                  Left as you had them: {result.kept.map((s) => labels[s.field].toLowerCase()).join(", ")}.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </details>
  );
}
