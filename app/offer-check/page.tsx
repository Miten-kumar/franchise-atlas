import type { Metadata } from "next";
import { OfferChecker } from "@/components/offer-checker";

export const metadata: Metadata = {
  title: "Franchise offer checker",
  description:
    "Paste a franchise brochure, message or agreement to see its costs, warning signs, missing details and the questions to ask before you pay.",
  alternates: { canonical: "/offer-check" },
};

export default function Page() {
  return (
    <div className="container page">
      <h1>Check a franchise offer</h1>
      <p className="page-intro">
        Paste what the brand sent you. See the costs, the warning signs, what is
        missing and what to ask before you pay.
      </p>
      <OfferChecker />
    </div>
  );
}
