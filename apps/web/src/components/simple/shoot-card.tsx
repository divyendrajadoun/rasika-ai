import Link from "next/link";
import { ChevronRight, Clapperboard } from "lucide-react";
import { T } from "./lang";

/** The way into AI Studio Shoot (/simple/shoot), beside "No video? Type a topic". */
export function ShootCard({ className = "" }: { className?: string }) {
  return (
    <Link href="/simple/shoot" className={`sm-alt-card sm-shoot-card ${className}`}>
      <span className="sm-shoot-icon" aria-hidden>
        <Clapperboard className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="sm-shoot-tag">AI Studio Shoot</span>
        <b className="block">
          <T
            en="Shot on your phone? We'll reshoot it in a studio."
            hi="फ़ोन पर रिकॉर्ड किया? हम इसे स्टूडियो में दोबारा शूट करेंगे।"
          />
        </b>
        <span className="sm-shoot-line">
          <T
            en="New places, studio light, camera angles. Your voice and words stay yours."
            hi="नई जगहें, स्टूडियो लाइट, कैमरा एंगल। आपकी आवाज़ और आपके शब्द आपके ही रहेंगे।"
          />
        </span>
      </span>
      <ChevronRight className="size-5 flex-none" aria-hidden />
    </Link>
  );
}
