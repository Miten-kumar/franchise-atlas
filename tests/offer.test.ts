import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport, findBrand, parseRupees, redact, validateReading } from "../lib/offer/check";
import type { Brand } from "../lib/catalog";

const offer = `Total investment is Rs. 12 to 15 lakh. Franchise fee Rs. 3,00,000 (non-refundable).
Royalty is 6% of monthly sales. Space required: 250-400 sq ft.
We offer guaranteed returns of Rs. 60,000 per month.
There is a lock-in period of 3 years. All raw material must be purchased from the company.
Only 2 slots left in your city, so please pay today to book.`;

const source = "https://example.com/franchise";
const brand = {
  slug: "test-cafe",
  name: "Test Café",
  category: "Food & Beverage",
  description: "A test brand.",
  website: "https://example.com",
  locations: [],
  territories: [],
  models: [{ name: "Standard", minInvestment: 500_000, maxInvestment: 800_000, fee: 300_000, source }],
  sources: [{ label: "Franchise page", url: source, checked: "2026-01-01" }],
  status: "published",
  updated: "2026-01-01",
  reviewed: true,
  confirmation: null,
  revision: 1,
} as Brand;

const value = (report: ReturnType<typeof buildReport>, field: string) =>
  report.terms.find((t) => t.field === field)?.value;

test("parseRupees reads Indian amounts and ranges, and refuses non-money", () => {
  assert.deepEqual(parseRupees("Rs. 12 to 15 lakh"), { min: 1_200_000, max: 1_500_000 });
  assert.deepEqual(parseRupees("₹3,00,000"), { min: 300_000, max: 300_000 });
  assert.deepEqual(parseRupees("₹50,000 to 1 lakh"), { min: 50_000, max: 100_000 });
  assert.deepEqual(parseRupees("1.5 crore"), { min: 15_000_000, max: 15_000_000 });
  assert.equal(parseRupees("6%"), undefined);
  assert.equal(parseRupees("3 years"), undefined);
});

test("the rules read a typical offer without a model", () => {
  const report = buildReport(offer, undefined, undefined);
  assert.equal(report.usedModel, false);
  assert.equal(value(report, "investment"), "Rs. 12 to 15 lakh");
  assert.equal(value(report, "franchiseFee"), "Rs. 3,00,000");
  assert.equal(value(report, "royalty"), "6%");
  assert.equal(value(report, "area"), "250-400 sq ft");
  assert.deepEqual(
    report.warnings.map((w) => w.kind),
    ["guaranteedReturns", "nonRefundable", "urgency", "lockIn", "mandatoryPurchase"],
  );
  assert.ok(report.missing.includes("securityDeposit"));
  assert.ok(!report.missing.includes("royalty"));
});

test("a figure is not given to the wrong term", () => {
  const report = buildReport("Franchise fee and security deposit of Rs. 2 lakh are payable at signing.", undefined, undefined);
  assert.equal(value(report, "franchiseFee"), null);
  assert.equal(value(report, "securityDeposit"), "Rs. 2 lakh");
});

test("a denied guarantee is not a warning", () => {
  const report = buildReport("We do not offer guaranteed returns or fixed income to any partner.", undefined, undefined);
  assert.ok(!report.warnings.some((w) => w.kind === "guaranteedReturns"));
});

test("personal details are removed and amounts are kept", () => {
  const clean = redact("Call +91 98765 43210 or a@b.co.in, UPI ravi@okaxis, PAN ABCDE1234F, a/c 123456789012. Fee Rs. 7500000 or ₹12,00,000.");
  for (const secret of ["98765", "a@b", "ravi@", "ABCDE1234F", "123456789012"])
    assert.ok(!clean.includes(secret), secret);
  assert.ok(clean.includes("Rs. 7500000"));
  assert.ok(clean.includes("₹12,00,000"));
});

test("validateReading drops lines and values that are not in the offer", () => {
  const result = validateReading(offer, {
    terms: [
      { field: "royalty", value: "6%", excerpt: "Royalty is 6% of monthly sales" },
      { field: "royalty", value: "8%", excerpt: "Royalty is 6% of monthly sales" },
      { field: "securityDeposit", value: "Rs. 1 lakh", excerpt: "Security deposit Rs. 1 lakh" },
    ],
    warnings: [
      { kind: "penalty", excerpt: "A penalty of Rs. 5 lakh applies" },
      { kind: "lockIn", excerpt: "There is a lock-in period of 3 years" },
    ],
  });
  assert.deepEqual(result.terms.map((t) => t.value), ["6%"]);
  assert.deepEqual(result.warnings.map((w) => w.kind), ["lockIn"]);
  assert.equal(result.dropped, 3);
});

test("the rules fill in what a model left out", () => {
  const report = buildReport(offer, { terms: [], warnings: [] }, undefined);
  assert.equal(report.usedModel, true);
  assert.equal(value(report, "royalty"), "6%");
  assert.ok(report.warnings.some((w) => w.kind === "guaranteedReturns"));
});

test("an offer is compared with documented figures and their source", () => {
  const found = findBrand("test cafe", [brand]);
  assert.equal(found?.slug, "test-cafe");
  const { comparison } = buildReport(offer, undefined, found);
  const investment = comparison.find((c) => c.field === "investment")!;
  assert.equal(investment.differs, true);
  assert.equal(investment.documented, "₹5 lakh – ₹8 lakh");
  assert.equal(investment.source, source);
  assert.equal(comparison.find((c) => c.field === "franchiseFee")!.differs, false);
});

test("a documented figure without a checked source is not compared", () => {
  assert.deepEqual(buildReport(offer, undefined, { ...brand, sources: [] }).comparison, []);
});

const hindi = `कुल निवेश 10 से 15 लाख रुपये है। फ्रेंचाइज़ी फीस रु. ३,००,००० है जो वापस नहीं होगी।
रॉयल्टी 6% है। जगह 250 से 400 वर्ग फुट चाहिए। करार की अवधि 5 साल है।
हर महीने 60,000 रुपये की गारंटीड कमाई। सारा कच्चा माल कंपनी से ही खरीदना होगा।
कंपनी कभी भी करार रद्द कर सकती है। सिर्फ 2 सीट बाकी हैं।`;
const gujarati = `કુલ રોકાણ ૧૦ થી ૧૫ લાખ રૂપિયા છે. ફ્રેન્ચાઇઝી ફી રૂ. 3,00,000 છે જે પરત મળશે નહીં.
રોયલ્ટી 6% છે. જગ્યા 250 થી 400 ચોરસ ફૂટ જોઈએ. કરારની મુદત 5 વર્ષ છે.
દર મહિને 60,000 રૂપિયાની ગેરંટી સાથે કમાણી. બધો કાચો માલ કંપની પાસેથી જ ખરીદવો પડશે.
કંપની ગમે ત્યારે કરાર રદ કરી શકે છે. ફક્ત 2 સીટ બાકી છે.`;

for (const [language, text] of [["Hindi", hindi], ["Gujarati", gujarati]] as const)
  test(`the rules read a ${language} offer without a model`, () => {
    const report = buildReport(text, undefined, undefined);
    assert.deepEqual(parseRupees(value(report, "investment")!), { min: 1_000_000, max: 1_500_000 });
    assert.deepEqual(parseRupees(value(report, "franchiseFee")!), { min: 300_000, max: 300_000 });
    assert.equal(value(report, "royalty"), "6%");
    assert.match(value(report, "area")!, /^250 .* 400 /);
    assert.match(value(report, "agreementTerm")!, /^5 /);
    assert.deepEqual(
      report.warnings.map((w) => w.kind),
      ["guaranteedReturns", "nonRefundable", "urgency", "oneSidedTermination", "mandatoryPurchase"],
    );
    assert.ok(report.missing.includes("securityDeposit"));
  });

test("mixed-language offers are read", () => {
  const report = buildReport(
    "Total investment 12 લાખ છે. Franchise fee ₹2 lakh, paisa pacha nahi male. Royalty 5% दर महीने. Guaranteed kamani 50,000.",
    undefined,
    undefined,
  );
  assert.deepEqual(parseRupees(value(report, "investment")!), { min: 1_200_000, max: 1_200_000 });
  assert.equal(value(report, "franchiseFee"), "₹2 lakh");
  assert.equal(value(report, "royalty"), "5%");
  assert.deepEqual(report.warnings.map((w) => w.kind), ["guaranteedReturns", "nonRefundable"]);
});

test("Hindi and Gujarati lines that promise nothing are not warnings", () => {
  for (const line of [
    "हम किसी को गारंटीड रिटर्न नहीं देते हैं।",
    "અમે કોઈ નિશ્ચિત આવકની ગેરંટી આપતા નથી.",
    "ज्यादा जानकारी के लिए मेरे नंबर पर कॉल करें।",
    "કંપની કરાર રદ કરી શકે નહીં.",
    "कंपनी करार रद्द नहीं कर सकती।",
    "कच्चा माल कंपनी से खरीदना अनिवार्य नहीं है।",
    "દર મહિને તાલીમ આપવામાં આવે છે.",
  ])
    assert.deepEqual(buildReport(line, undefined, undefined).warnings, [], line);
});

test("a promise next to a no-risk claim is still a warning", () => {
  for (const line of ["गारंटीड मुनाफा, कोई जोखिम नहीं।", "ગેરંટી સાથે નફો, કોઈ જોખમ નથી."])
    assert.equal(buildReport(line, undefined, undefined).warnings[0]?.kind, "guaranteedReturns", line);
});

test("phone and account numbers in native digits are removed", () => {
  const clean = redact("ફોન ૯૮૭૬૫ ૪૩૨૧૦, खाता १२३४५६७८९०१२. ફી રૂ. ૩,૦૦,૦૦૦.");
  assert.ok(clean.includes("[phone removed]"));
  assert.ok(!/98765|123456789012|૯૮૭૬૫|१२३४/.test(clean));
  assert.ok(clean.includes("3,00,000"));
  assert.ok(!/\d{4}/.test(redact("Call 98765 43210, or No.9876543211, a/c 123456789012, today.")));
});
