import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDraft, type ListingReading } from "../lib/listing/draft";

const text = `Chai Junction was founded in Surat, Gujarat in 2016 and serves tea and snacks.
We have 42 outlets today and plan 200 by 2028. Visit www.chaijunction.example for photos.
Total investment is Rs. 8 to 12 lakh. Franchise fee ₹2,00,000. Space: 150-300 sq ft.`;
const values = (reading?: ListingReading, from = text) =>
  Object.fromEntries(buildDraft(from, reading).suggestions.map((s) => [s.field, s.value]));

test("figures and the web address are read without a model", () => {
  assert.deepEqual(values(), {
    website: "https://www.chaijunction.example",
    minInvestment: "800000",
    maxInvestment: "1200000",
    franchiseFee: "200000",
    area: "150-300 sq ft",
  });
});

test("a model's quoted values are used and every excerpt is in the text", () => {
  const reading: ListingReading = {
    values: [
      { field: "brand", value: "Chai Junction", excerpt: "Chai Junction was founded in Surat" },
      { field: "originCity", value: "Surat", excerpt: "founded in Surat, Gujarat" },
      { field: "originState", value: "Gujarat", excerpt: "founded in Surat, Gujarat" },
      { field: "outletsCount", value: "42", excerpt: "We have 42 outlets today" },
    ],
    category: { name: "Food & Beverage", excerpt: "serves tea and snacks" },
  };
  const found = values(reading);
  assert.equal(found.brand, "Chai Junction");
  assert.equal(found.category, "Food & Beverage");
  assert.equal(found.outletsCount, "42");
  assert.equal(found.minInvestment, "800000");
  for (const s of buildDraft(text, reading).suggestions) assert.ok(text.includes(s.excerpt), s.excerpt);
});

test("values that are not in the text are dropped", () => {
  const found = values({
    values: [
      { field: "outletsCount", value: "500", excerpt: "We have 42 outlets today" },
      { field: "originCity", value: "Mumbai", excerpt: "head office in Mumbai" },
      { field: "franchiseFee", value: "₹5 lakh", excerpt: "Franchise fee ₹5 lakh" },
    ],
    category: { name: "Retail", excerpt: "a retail chain" },
  });
  assert.equal(found.outletsCount, undefined);
  assert.equal(found.originCity, undefined);
  assert.equal(found.category, undefined);
  assert.equal(found.franchiseFee, "200000");
});

test("one amount fills only the end of the range it states", () => {
  assert.deepEqual(values(undefined, "Investment starts from ₹10 lakh for a small kiosk."), { minInvestment: "1000000" });
  assert.deepEqual(values(undefined, "Investment up to ₹10 lakh for a small kiosk."), { maxInvestment: "1000000" });
  assert.deepEqual(values(undefined, "રોકાણ ₹૧૦ લાખ સુધી થાય છે."), { maxInvestment: "1000000" });
});

test("social pages and unsafe links are not taken as the brand's website", () => {
  assert.deepEqual(values(undefined, "Follow https://www.instagram.com/chaijunction and https://wa.me/123 for more."), {});
  const link = "javascript:alert(1)";
  assert.deepEqual(
    values({ values: [{ field: "website", value: link, excerpt: "site " + link }], category: null }, "Our site " + link + " is here."),
    {},
  );
});
