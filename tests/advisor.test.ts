import { test } from "node:test";
import assert from "node:assert/strict";
import { bundledBrands, cases as evalCases, problems } from "../scripts/intelligence/advisor-eval";
import { shortlist } from "../lib/advisor/shortlist";
import { areaFromQuery, fitScore, parseArea } from "../lib/advisor/fit";
import { answerLanguage } from "../lib/advisor/explain";
import { evidencePack } from "../lib/advisor/evidence";
import { validateAnswer } from "../lib/advisor/answer";
import { templateAnswer } from "../lib/advisor/template";
import type { Brand } from "../lib/catalog";

function brand(overrides: Partial<Brand> = {}): Brand {
  return {
    slug: "test-brand",
    name: "Test Brand",
    category: "Food & Beverage",
    description: "A test brand.",
    website: "https://example.com",
    locations: [],
    territories: [],
    models: [
      {
        name: "Standard",
        minInvestment: 1_000_000,
        maxInvestment: 1_500_000,
        area: "200–400 sq ft",
        source: "https://example.com/franchise",
      },
    ],
    sources: [{ label: "Franchise page", url: "https://example.com/franchise", checked: "2026-01-01" }],
    status: "published",
    updated: "2026-01-01",
    reviewed: true,
    confirmation: null,
    revision: 1,
    ...overrides,
  };
}

test("parseArea reads a range, a single figure and unknown text", () => {
  assert.deepEqual(parseArea("200–400 sq ft"), { min: 200, max: 400 });
  assert.deepEqual(parseArea("At least 1,500 sq ft on the ground floor"), { min: 1500, max: 1500 });
  assert.equal(parseArea("Ground floor required."), undefined);
  assert.equal(parseArea(undefined), undefined);
});

test("fitScore rewards a budget within range and flags one over it", () => {
  const b = brand();
  const within = fitScore(b, { budget: 2_000_000 });
  const over = fitScore(b, { budget: 200_000 });
  assert.ok(within.scores.budget > over.scores.budget);
  assert.ok(within.reasons.some((r) => r.includes("within the stated budget")));
  assert.ok(over.cautions.some((c) => c.includes("above the stated budget")));
});

test("fitScore does not penalise an undocumented figure, only flags it", () => {
  const b = brand({ models: [{ name: "Standard", source: "https://example.com/franchise" }] });
  const fit = fitScore(b, { budget: 1_000_000 });
  assert.equal(fit.scores.budget, 50);
  assert.ok(fit.cautions.some((c) => c.includes("No documented investment")));
});

test("fitScore reads territory status for a requested city", () => {
  const open = brand({
    territories: [{ state: "Gujarat", city: "Ahmedabad", status: "open", source: "https://example.com/franchise" }],
  });
  const closed = brand({
    territories: [{ state: "Gujarat", city: "Ahmedabad", status: "closed", source: "https://example.com/franchise" }],
  });
  const fitOpen = fitScore(open, { city: "Ahmedabad", state: "Gujarat" });
  const fitClosed = fitScore(closed, { city: "Ahmedabad", state: "Gujarat" });
  assert.ok(fitOpen.scores.location > fitClosed.scores.location);
});

test("evidencePack only carries facts with a checked source, and lists the rest as missing", () => {
  const b = brand();
  const fit = fitScore(b, { budget: 2_000_000 });
  const pack = evidencePack(b, fit);
  const investment = pack.facts.find((f) => f.label === "Investment");
  assert.ok(investment);
  assert.equal(investment!.source, "https://example.com/franchise");
  assert.equal(investment!.checked, "2026-01-01");
  assert.ok(pack.missing.includes("franchise fee"));
});

test("evidencePack drops a figure whose source was never checked", () => {
  const b = brand({ sources: [] });
  const fit = fitScore(b, { budget: 2_000_000 });
  const pack = evidencePack(b, fit);
  assert.equal(pack.facts.find((f) => f.label === "Investment"), undefined);
  assert.ok(pack.missing.includes("setup investment"));
});

test("validateAnswer drops a pick for a brand not among the candidates", () => {
  const b = brand();
  const fit = fitScore(b, { budget: 2_000_000 });
  const pack = evidencePack(b, fit);
  const result = validateAnswer(
    {
      summary: "test",
      picks: [{ slug: "unknown-brand", reasons: [{ text: "Fits well.", cite: [] }], cautions: [] }],
      missing: [],
      followUp: null,
    },
    [pack],
  );
  assert.equal(result.picks.length, 0);
  assert.equal(result.droppedPicks, 1);
});

test("validateAnswer drops a reason citing a fact id the pack doesn't have", () => {
  const b = brand();
  const fit = fitScore(b, { budget: 2_000_000 });
  const pack = evidencePack(b, fit);
  const result = validateAnswer(
    {
      summary: "test",
      picks: [
        {
          slug: b.slug,
          reasons: [{ text: "Great fit.", cite: ["test-brand.m0.made-up-field"] }],
          cautions: [],
        },
      ],
      missing: [],
      followUp: null,
    },
    [pack],
  );
  assert.equal(result.picks.length, 0);
  assert.equal(result.droppedPicks, 1);
});

test("validateAnswer rejects a claimed figure that doesn't match its cited fact", () => {
  const b = brand();
  const fit = fitScore(b, { budget: 2_000_000 });
  const pack = evidencePack(b, fit);
  const investmentId = pack.facts.find((f) => f.label === "Investment")!.id;
  const result = validateAnswer(
    {
      summary: "test",
      picks: [
        {
          slug: b.slug,
          reasons: [{ text: "Investment is ₹99,00,000.", cite: [investmentId] }],
          cautions: [],
        },
      ],
      missing: [],
      followUp: null,
    },
    [pack],
  );
  assert.equal(result.picks.length, 0);
});

test("validateAnswer keeps a correctly cited reason", () => {
  const b = brand();
  const fit = fitScore(b, { budget: 2_000_000 });
  const pack = evidencePack(b, fit);
  const investment = pack.facts.find((f) => f.label === "Investment")!;
  const result = validateAnswer(
    {
      summary: "test",
      picks: [
        {
          slug: b.slug,
          reasons: [{ text: "Documented investment is " + investment.value + ".", cite: [investment.id] }],
          cautions: [],
        },
      ],
      missing: [],
      followUp: null,
    },
    [pack],
  );
  assert.equal(result.picks.length, 1);
  assert.equal(result.droppedPicks, 0);
});

test("templateAnswer builds a cited pick with no model call", () => {
  const b = brand();
  const fit = fitScore(b, { budget: 2_000_000 });
  const pack = evidencePack(b, fit);
  const answer = templateAnswer([pack]);
  assert.equal(answer.picks.length, 1);
  assert.ok(answer.picks[0].reasons.every((r) => r.cite.length > 0));
});

test("templateAnswer with no candidates says so plainly", () => {
  const answer = templateAnswer([]);
  assert.equal(answer.picks.length, 0);
  assert.match(answer.summary, /No published brand matched/);
});

function answerWith(summary: string, reason: string, query = "") {
  const b = brand();
  const pack = evidencePack(b, fitScore(b, { budget: 2_000_000 }));
  const cite = [pack.facts.find((f) => f.label === "Investment")!.id];
  return validateAnswer(
    { summary, picks: [{ slug: b.slug, reasons: [{ text: reason, cite }], cautions: [] }], missing: [], followUp: null },
    [pack],
    query,
    "fallback",
  );
}

test("validateAnswer compares whole amounts, not digits inside them", () => {
  assert.equal(answerWith("ok", "Needs ₹10–15 lakh.").picks.length, 1);
  assert.equal(answerWith("ok", "Needs ₹10,00,000 or more.").picks.length, 1);
  assert.equal(answerWith("ok", "Needs only ₹1 lakh.").picks.length, 0);
  assert.equal(answerWith("ok", "Needs ₹15 crore.").picks.length, 0);
});

test("validateAnswer replaces a summary with an unsupported figure", () => {
  const reason = "Needs ₹10 lakh.";
  assert.equal(answerWith("Starts at ₹4 lakh.", reason).summary, "fallback");
  assert.equal(answerWith("1 brand fits your ₹20 lakh budget.", reason, "I have 20 lakh").summary, "1 brand fits your ₹20 lakh budget.");
  assert.equal(answerWith("Test Brand starts at ₹10 lakh.", reason).summary, "Test Brand starts at ₹10 lakh.");
});

test("validateAnswer drops talk of its own workings and offers the page cannot keep", () => {
  const b = brand();
  const pack = evidencePack(b, fitScore(b, { budget: 2_000_000 }));
  const check = (summary: string, missing: string[], followUp: string | null) =>
    validateAnswer({ summary, picks: [], missing, followUp }, [pack], "", "fallback");
  assert.equal(check("The supplied pack shows one match.", [], null).summary, "fallback");
  assert.deepEqual(check("ok", ["royalty", "Not in the evidence packs"], null).missing, ["royalty"]);
  assert.equal(check("ok", [], "Would you like me to make a checklist?").followUp, null);
  assert.equal(check("ok", [], "Tell me more.").followUp, null);
  assert.equal(check("ok", [], "Which city are you looking in?").followUp, "Which city are you looking in?");
});

test("areaFromQuery reads the shop size and not the budget", () => {
  assert.equal(areaFromQuery("I have ₹15 lakh, 300 sq ft, Ahmedabad"), 300);
  assert.equal(areaFromQuery("I have ₹15 lakh in Ahmedabad"), undefined);
});

test("the advisor reads every sentence of the quality test correctly", () => {
  const brands = bundledBrands();
  // Published names that share an ordinary word with many sentences. Loose
  // matching once read "salon franchise in Mumbai" as the brand Mumbai Kulfi.
  const names = [
    ...brands.map((b) => b.name),
    ...["Mumbai Kulfi", "Sunrise Preschool", "Retail Star", "Cherry Institute", "Pizza Burst", "eSeva Kerala"],
    ...["Manohar Chai", "Monsoon Salon", "Acharya Coaching", "Sahas Ki Dukaan", "Shake Square"],
  ];
  for (const item of evalCases) assert.deepEqual(problems(item, brands, names).found, [], item.q);
});

test("a named brand is the only one shown, and its alternatives leave it out", () => {
  const brands = bundledBrands();
  const names = brands.map((b) => b.name);
  assert.deepEqual(shortlist("Lenskart franchise cost", brands, names).packs.map((p) => p.name), ["Lenskart"]);
  const others = shortlist("franchises similar to Chai Sutta Bar", brands, names).packs;
  assert.ok(others.length && others.every((p) => p.name !== "Chai Sutta Bar"));
});

test("a shop size is not read as a budget", () => {
  const { profile } = shortlist("1,000 to 1,500 sq ft in Indore for food", bundledBrands(), []);
  assert.equal(profile.budget, undefined);
  assert.equal(profile.areaSqft, 1500);
});

test("a visitor's own budget may be compared with a cited figure, never passed off as one", () => {
  const b = brand();
  const pack = evidencePack(b, fitScore(b, { budget: 7_700_000 }));
  const fact = pack.facts.find((f) => f.label === "Investment")!;
  const kept = (text: string) =>
    validateAnswer(
      { summary: "test", picks: [{ slug: b.slug, reasons: [{ text, cite: [fact.id] }], cautions: [] }], missing: [], followUp: null },
      [pack],
      "food franchise under 77 lakh",
    ).picks.length;
  assert.equal(kept(`The investment is ${fact.value}, inside your ₹77 lakh budget.`), 1);
  assert.equal(kept("The investment is ₹77 lakh."), 0);
  assert.equal(kept("Your investment here is ₹77 lakh."), 0);
  assert.equal(kept(`The investment is ${fact.value}, inside your ₹88 lakh budget.`), 0);
});

test("the answer language follows the sentence", () => {
  const start: Record<string, string> = { en: "English", gu: "Gujarati, in Gujarati", hi: "Hindi, in Devanagari", "gu-latin": "Gujarati, in Latin", "hi-latin": "Hindi, in Latin" };
  for (const item of evalCases) assert.ok(answerLanguage(item.q).startsWith(start[item.lang]), item.q + " → " + answerLanguage(item.q));
  assert.equal(answerLanguage("tell me about Tumbledry"), "English");
});
