import { ArrowRight, Plus } from "lucide-react";
import { brand } from "@/config/brand";
import { formatPrice, packs, perReel } from "@/config/pricing";
import { Logo } from "./logo";
import { useCopy } from "./language";

export function Plans() {
  const t = useCopy();
  return (
    <section id="pricing" className="rs-paper">
      <div className="rs-width rs-section">
        <span className="rs-label">{t("Pricing", "कीमत")}</span>
        <h2>{t("Your first reel is free.", "पहली रील मुफ़्त है।")}</h2>
        <p>
          {t(
            "After that, buy credits when you need them. No subscription. Credits never expire.",
            "फिर जब ज़रूरत हो क्रेडिट खरीदें। कोई सदस्यता नहीं। क्रेडिट कभी एक्सपायर नहीं होते।",
          )}
        </p>
        <div className="rs-plans">
          {packs.map((p) => (
            <article key={p.id} data-pick={!!p.highlight}>
              <h3>
                {p.inr
                  ? p.reels + t(p.reels === 1 ? " credit" : " credits", " क्रेडिट")
                  : t("First reel", "पहली रील")}
              </h3>
              <strong>{formatPrice(p.inr)}</strong>
              <p>
                {p.inr
                  ? formatPrice(perReel(p)) + t(" per credit", " प्रति क्रेडिट")
                  : t("Up to 60 seconds", "60 सेकंड तक")}
              </p>
              <a
                className="rs-btn rs-black"
                href={p.inr ? "/dashboard/credits?pack=" + p.id : "/dashboard/new"}
              >
                {p.inr ? t("Buy credits", "क्रेडिट खरीदें") : t("Start free", "मुफ़्त शुरू करें")}
                <ArrowRight />
              </a>
            </article>
          ))}
        </div>
        <p className="rs-note">
          {t(
            "One standard reel costs 1 credit up to 90 seconds or 2 credits up to 3 minutes. Some animations cost extra. Pay by UPI. Credits appear after payment confirmation.",
            "सामान्य रील के लिए 90 सेकंड तक 1 क्रेडिट और 3 मिनट तक 2 क्रेडिट लगते हैं। कुछ एनिमेशन का अलग शुल्क है। UPI से भुगतान की पुष्टि के बाद क्रेडिट मिलेंगे।",
          )}
        </p>
      </div>
    </section>
  );
}

export function Questions() {
  const t = useCopy();
  const questions = [
    [
      t("How should I film my video?", "वीडियो कैसे बनाएँ?"),
      t(
        "Hold your phone upright, face a window and speak clearly. Start with a single take under a minute for your free reel.",
        "फ़ोन सीधा रखें, खिड़की की ओर देखकर साफ़ बोलें। मुफ़्त रील के लिए एक मिनट से छोटी क्लिप से शुरू करें।",
      ),
    ],
    [
      t("Can I speak Hindi or Hinglish?", "क्या मैं हिन्दी या हिंग्लिश बोल सकता हूँ?"),
      t(
        "Yes. Speak Hindi, English or Hinglish. You can check the captions and fix names or spellings before downloading.",
        "हाँ। हिन्दी, अंग्रेज़ी या हिंग्लिश में बोलें। डाउनलोड करने से पहले कैप्शन में नाम या वर्तनी सुधार सकते हैं।",
      ),
    ],
    [
      t("How long does it take?", "कितना समय लगता है?"),
      t(
        "It depends on the video length, effects and queue. Follow the progress in Projects while Rasika works.",
        "समय वीडियो की लंबाई, इफ़ेक्ट और कतार पर निर्भर है। प्रोजेक्ट में काम की प्रगति देखें।",
      ),
    ],
    [
      t("Can I leave out the music or logo?", "क्या मैं संगीत या लोगो हटा सकता हूँ?"),
      t(
        "Yes. Leave background music off or skip adding your logo. Both are optional.",
        "हाँ। बैकग्राउंड संगीत बंद रखें या लोगो न जोड़ें। दोनों वैकल्पिक हैं।",
      ),
    ],
    [
      t("Can I make changes before posting?", "क्या पोस्ट करने से पहले बदलाव कर सकते हैं?"),
      t(
        "Open the project to fix a word, trim a section or change the look. Review the new version before downloading the MP4.",
        "प्रोजेक्ट में शब्द सुधारें, हिस्सा काटें या स्टाइल बदलें। MP4 डाउनलोड करने से पहले नया रूप देख लें।",
      ),
    ],
    [
      t("What if my reel fails?", "अगर रील नहीं बनी तो?"),
      t(
        "Choose Retry to run it again at no charge. If the reel still can’t be made, contact us for a credit refund at ",
        "बिना अलग शुल्क के फिर कोशिश करने के लिए Retry चुनें। रील फिर भी न बने तो क्रेडिट वापस पाने के लिए यहाँ लिखें ",
      ),
      brand.email,
    ],
  ];
  return (
    <section className="rs-width rs-section rs-faq" id="faq">
      <div>
        <span className="rs-label">{t("FAQ", "सवाल")}</span>
        <h2>{t("Good to know.", "ज़रूरी बातें।")}</h2>
      </div>
      <div>
        {questions.map(([q, a, email]) => (
          <details key={q}>
            <summary>
              {q}
              <Plus />
            </summary>
            <p>
              {a}
              {email && <a href={"mailto:" + email}>{email}</a>}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Footer() {
  const t = useCopy();
  return (
    <>
      <div className="rs-last" id="start">
        <h2>{t("Your turn.", "अब आपकी बारी।")}</h2>
        <a className="rs-btn rs-black" href="/dashboard/new">
          {t("Make my free reel", "मुफ़्त रील बनाएँ")}
          <ArrowRight />
        </a>
      </div>
      <footer className="rs-width rs-footer">
        <Logo />
        <a href={"mailto:" + brand.email}>{t("Contact", "संपर्क")}</a>
        <a href={brand.social.instagram}>Instagram</a>
        <a href={brand.social.x}>X</a>
        <a href="/terms">{t("Terms", "शर्तें")}</a>
        <a href="/privacy">{t("Privacy", "गोपनीयता")}</a>
        <span>
          © {new Date().getFullYear()} {brand.name}
        </span>
      </footer>
    </>
  );
}
