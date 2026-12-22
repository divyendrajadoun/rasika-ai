import { brand } from "@/config/brand";
import { paidPacks } from "@/config/pricing";
import { siteUrl } from "@/lib/site";
import { Home } from "./home";
import "./home.css";

export function SimpleLanding() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: brand.name,
    description: brand.description,
    url: siteUrl,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Web",
    inLanguage: ["en", "hi"],
    offers: paidPacks.map((pack) => ({
      "@type": "Offer",
      name: brand.name + " · " + pack.name,
      price: pack.inr,
      priceCurrency: "INR",
    })),
  };
  return (
    <>
      <Home showHow={process.env.NEXT_PUBLIC_SHOW_HOW !== "0"} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
    </>
  );
}
