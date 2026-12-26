/** The fixed vocabulary of the offer checker. Every explanation and question a
 * visitor reads is written here, never by a model: a model may only point at a
 * line of the visitor's own text. Safe to import from client components. */

export const termFields = [
  "investment",
  "franchiseFee",
  "royalty",
  "marketingFee",
  "securityDeposit",
  "workingCapital",
  "area",
  "agreementTerm",
  "territory",
  "training",
  "exit",
] as const;
export type TermField = (typeof termFields)[number];

export const termInfo: Record<TermField, { label: string; question: string }> = {
  investment: {
    label: "Total investment",
    question: "What is the full cost to open, and what does it include: interiors, equipment, stock, deposits and GST?",
  },
  franchiseFee: {
    label: "Franchise fee",
    question: "How much is the franchise fee, is GST extra, and is it charged again at renewal?",
  },
  royalty: {
    label: "Royalty",
    question: "What royalty do I pay, how often, and is it charged on sales or on profit?",
  },
  marketingFee: {
    label: "Marketing fee",
    question: "Is there a separate marketing or advertising fee?",
  },
  securityDeposit: {
    label: "Security deposit",
    question: "Is there a security deposit, and when do I get it back?",
  },
  workingCapital: {
    label: "Working capital",
    question: "How much cash should I keep for rent, salaries and stock in the first months?",
  },
  area: {
    label: "Shop size",
    question: "What is the smallest shop size you accept?",
  },
  agreementTerm: {
    label: "Agreement length",
    question: "How many years does the agreement run, and what does renewal cost?",
  },
  territory: {
    label: "Territory",
    question: "Will you open or allow another outlet near mine? Please give the protected area in writing.",
  },
  training: {
    label: "Training and support",
    question: "What training and ongoing support do I get, and who pays for it?",
  },
  exit: {
    label: "Exit or resale",
    question: "How can I exit or sell the outlet, and what will it cost me?",
  },
};

export const warningKinds = [
  "guaranteedReturns",
  "nonRefundable",
  "personalPayment",
  "urgency",
  "lockIn",
  "penalty",
  "oneSidedTermination",
  "changeableTerms",
  "mandatoryPurchase",
  "nonCompete",
] as const;
export type WarningKind = (typeof warningKinds)[number];

export const warningInfo: Record<
  WarningKind,
  { label: string; why: string; question: string }
> = {
  guaranteedReturns: {
    label: "Promises fixed income or profit",
    why: "Business income is never certain. Treat a promised return as a claim to be proved.",
    question: "Is the promised return written in the agreement, who pays it if sales are low, and can I see accounts from existing outlets?",
  },
  nonRefundable: {
    label: "Money you may not get back",
    why: "You could lose this amount even if the outlet never opens.",
    question: "Which payments are non-refundable, and what happens to them if the location or loan is not approved?",
  },
  personalPayment: {
    label: "Payment to a personal account",
    why: "Franchise payments normally go to the company's own bank account, with an invoice.",
    question: "Can I pay the company's bank account and get a GST invoice?",
  },
  urgency: {
    label: "Pressure to decide quickly",
    why: "Pressure leaves less time to check the agreement and speak to other owners.",
    question: "Will you hold this offer in writing while I review the agreement?",
  },
  lockIn: {
    label: "Lock-in period",
    why: "You may have to keep running, or keep paying, until this period ends.",
    question: "What do I pay if I have to close before the lock-in ends?",
  },
  penalty: {
    label: "Penalty or damages",
    why: "This can add a cost that is not part of the advertised investment.",
    question: "When does each penalty apply, and is there a maximum amount?",
  },
  oneSidedTermination: {
    label: "The brand can end the agreement",
    why: "Check whether you get notice, time to fix a problem and the same right to leave.",
    question: "How much notice do I get, and do I have the same right to end the agreement?",
  },
  changeableTerms: {
    label: "Terms can change later",
    why: "Fees or rules could become more expensive after you sign.",
    question: "Which fees can change, by how much, and do I have to agree?",
  },
  mandatoryPurchase: {
    label: "You must buy from the brand",
    why: "Supply prices affect your profit, and you cannot shop around.",
    question: "Can I see the current supply price list, and how often do prices change?",
  },
  nonCompete: {
    label: "Limits on other business",
    why: "You may not be allowed to run a similar business, sometimes even after you exit.",
    question: "Which businesses are restricted, where, and for how long after I exit?",
  },
};

/** `value` is null when the text mentions a term but no figure could be read. */
export type OfferTerm = { field: TermField; value: string | null; excerpt: string };
export type OfferWarning = { kind: WarningKind; excerpt: string };
export type OfferComparison = {
  field: TermField;
  offer: string;
  documented: string;
  differs: boolean;
  source: string;
  checked: string;
};
export type OfferReport = {
  usedModel: boolean;
  terms: OfferTerm[];
  missing: TermField[];
  warnings: OfferWarning[];
  questions: string[];
  brand: { name: string; slug: string } | null;
  comparison: OfferComparison[];
};

export const offerMinLength = 40;
export const offerMaxLength = 20_000;
