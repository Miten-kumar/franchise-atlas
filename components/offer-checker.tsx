"use client";
import { useState } from "react";
import Link from "next/link";
import { ExternalLink, FileSearch, TriangleAlert } from "lucide-react";
import {
  offerMaxLength,
  offerMinLength,
  termInfo,
  warningInfo,
  type OfferReport,
} from "@/lib/offer/terms";

const example = `Dear Sir, thank you for your interest in our cafe franchise.
Total investment is Rs. 12 to 15 lakh. Franchise fee Rs. 3,00,000 (non-refundable).
Royalty is 6% of monthly sales. Space required: 250-400 sq ft.
We offer guaranteed returns of Rs. 60,000 per month.
There is a lock-in period of 3 years. All raw material must be purchased from the company.
Only 2 slots left in your city, so please pay today to book.`;

export function OfferChecker() {
  const [text, setText] = useState("");
  const [brand, setBrand] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ report: OfferReport; brand: string } | null>(null);

  async function check() {
    setPending(true);
    setError(null);
    setResult(null);
    const asked = brand.trim();
    try {
      const response = await fetch("/api/offer-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: text.trim(), brand: asked || undefined }),
      });
      const data = await response.json();
      if (response.ok) setResult({ report: data, brand: asked });
      else setError(data.error || "The offer couldn't be checked just now.");
    } catch {
      setError("The offer couldn't be checked just now.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="stack">
      <form
        className="advisor-ask panel"
        onSubmit={(e) => {
          e.preventDefault();
          void check();
        }}
      >
        <label className="field" htmlFor="offer-text">
          Offer text
          <textarea
            id="offer-text"
            rows={10}
            required
            minLength={offerMinLength}
            maxLength={offerMaxLength}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-describedby="offer-privacy"
            placeholder="Paste the brochure, WhatsApp message, email or agreement here. English, Hindi and Gujarati all work."
          />
        </label>
        <label className="field" htmlFor="offer-brand">
          Brand name (optional)
          <input
            id="offer-brand"
            maxLength={160}
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            placeholder="We compare the offer with our own data if we have it"
          />
        </label>
        <p className="subtle" id="offer-privacy">
          We don&apos;t save your text. We remove phone numbers, emails and ID or
          account numbers that we recognise, then may send the rest to OpenAI to
          read it. Please remove names and anything else private.
        </p>
        <div className="offer-actions">
          <button className="btn" disabled={pending || text.trim().length < offerMinLength}>
            {pending ? "Checking…" : "Check this offer"}
          </button>
          <button type="button" className="chip" disabled={pending} onClick={() => setText(example)}>
            <FileSearch size={14} aria-hidden="true" /> Try an example
          </button>
        </div>
      </form>

      <div aria-live="polite">
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {result && <Report {...result} />}
      </div>
    </div>
  );
}

function Report({ report, brand }: { report: OfferReport; brand: string }) {
  return (
    <div className="stack offer-report">
      <p className="subtle">
        <span className="advisor-source-badge">
          {report.usedModel ? "Read by AI, quotes checked" : "Basic check, no AI used"}
        </span>{" "}
        Every point below shows the line it came from.
      </p>

      <section className="panel">
        <h2>Warning signs</h2>
        {report.warnings.length ? (
          <ul className="offer-list">
            {report.warnings.map((w) => (
              <li key={w.kind}>
                <strong className="offer-warning">
                  <TriangleAlert size={16} aria-hidden="true" /> {warningInfo[w.kind].label}
                </strong>
                <p>{warningInfo[w.kind].why}</p>
                <blockquote>{w.excerpt}</blockquote>
              </li>
            ))}
          </ul>
        ) : (
          <p>We found none of the warning signs we look for. That does not mean the offer is safe.</p>
        )}
      </section>

      {report.terms.length > 0 && (
        <section className="panel">
          <h2>What the offer says</h2>
          <ul className="offer-list">
            {report.terms.map((t, i) => (
              <li key={i}>
                <strong>
                  {termInfo[t.field].label}: {t.value ?? "mentioned, read the line below"}
                </strong>
                <blockquote>{t.excerpt}</blockquote>
              </li>
            ))}
          </ul>
        </section>
      )}

      {brand && (
        <section className="panel">
          <h2>Compared with our data</h2>
          {report.brand ? (
            <>
              <p>
                Our profile:{" "}
                <Link className="inline-link" href={"/brands/" + report.brand.slug}>
                  {report.brand.name}
                </Link>
              </p>
              {report.comparison.length ? (
                <ul className="offer-list">
                  {report.comparison.map((c, i) => (
                    <li key={i}>
                      <strong>
                        {termInfo[c.field].label}: {c.differs ? "different" : "in line"}
                      </strong>
                      <p>
                        The offer says {c.offer}. Our source says {c.documented}, checked{" "}
                        {c.checked}.{" "}
                        <a className="cite-chip" href={c.source} target="_blank" rel="noreferrer noopener">
                          <ExternalLink size={11} aria-hidden="true" /> source
                        </a>
                      </p>
                      {c.differs && <p>It may be for another outlet format. Ask the brand why.</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>We have no matching cost figures to compare for this brand.</p>
              )}
            </>
          ) : (
            <p>We don&apos;t have a published profile under the name “{brand}”.</p>
          )}
        </section>
      )}

      {report.missing.length > 0 && (
        <section className="panel">
          <h2>Not found in this text</h2>
          <p>{report.missing.map((field) => termInfo[field].label).join(", ")}.</p>
        </section>
      )}

      {report.questions.length > 0 && (
        <section className="panel">
          <h2>Ask before you pay</h2>
          <ol className="offer-questions">
            {report.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ol>
        </section>
      )}

      <p className="subtle advisor-disclaimer">
        This check can miss things. It is not legal or financial advice. Ask a
        lawyer to read the agreement before you sign.
      </p>
    </div>
  );
}
