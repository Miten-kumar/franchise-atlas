/** Hindi and Gujarati wording for the offer checker's rules, including the
 * common Latin-letter spellings. `\b` does not work beside these scripts, so
 * the patterns lean on nearby words instead. Text must be passed through
 * `normalizeOffer` first: it fixes the digits and the dotted letters. */
import type { TermField, WarningKind } from "./terms";

/** Native digits become 0-9, so that amounts are read and phone or account
 * numbers are removed whichever way they were typed. */
export const normalizeOffer = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0xae6));

const nukta = "\u093c?";
const franchise = `(?:फ्र[ेै]ं?न?्?चा?[इई]ज${nukta}ी?|ફ્ર[ેૅ]?(?:ન્|ં)?ચા[ઇઈ]ઝી?|franchise)`;
const of = "(?:\\s*(?:की|का|के|ની|નો|નું|ના))?\\s*";
const fee = `(?:फ${nukta}ीस|शुल्क|ફી(?!ટ))`;
const agreement = "(?:करार|अनुबंध|एग्रीमेंट|समझौत|કરાર|એગ્રીમેન્ટ|agreement)";
const no = "(?:नहीं|नही|નહીં|નહિ|નહી|નથી)";

export const indicUnits = {
  lakh: "लाख|લાખ",
  crore: "करोड\u093c?|કરોડ",
  thousand: `हज${nukta}ार|હજાર`,
};
export const indicCurrency = "रु(?:प[यए]े?|\\.)?|રૂ(?:પિયા|\\.)?";
export const indicCurrencyAfter = "रुप[यए]े?|રૂપિયા";
export const indicRange = "से|થી";
export const indicYears = "साल|वर्ष|मही?ने|વર્ષ|મહિના";
export const indicArea = "(?:वर्ग|स्क्वायर|ચોરસ|સ્ક્વેર|ચો\\.?)\\s*(?:फ[ुी]ट|फ[ुू]ट|ફ[ૂુી]ટ)";

export const indicLabels: Record<TermField, RegExp> = {
  investment: /निवेश|लागत|इन्वेस्टमेंट|રોકાણ|ઇન્વેસ્ટમેન્ટ|\b(?:nivesh|rokan)\b/i,
  franchiseFee: new RegExp(`${franchise}${of}${fee}`, "i"),
  royalty: /रॉ?यल्टी|રોયલ્ટી|રૉયલ્ટી/,
  marketingFee: new RegExp(`(?:मार्केटिंग|विज्ञापन|માર્કેટિંગ|જાહેરાત)${of}(?:${fee}|खर्च|ખર્ચ|ચાર્જ|चार्ज)`),
  securityDeposit: /(?:सिक्योरिटी|सुरक्षा)\s*(?:डिपॉ?जि?ट|राशि|जमा)|(?:સિક્યોરિટી|સિક્યુરિટી|સુરક્ષા)\s*(?:ડિપોઝિટ|થાપણ)|અનામત રકમ/,
  workingCapital: /वर्किंग कैपिटल|कार्यशील पूंजी|વર્કિંગ કેપિટલ|કાર્યકારી મૂડી/,
  area: /जगह|क्षेत्रफल|વિસ્તારફળ|ક્ષેત્રફળ|જગ્યા/,
  agreementTerm: new RegExp(`${agreement}${of}(?:अवधि|समय|मुद्दत|મુદત|સમયગાળો|ગાળો)`, "i"),
  territory: /टेरिटरी|एक्सक्लूसिव|विशेष क्षेत्र|ટેરિટરી|એક્સક્લુઝિવ|વિશિષ્ટ વિસ્તાર/,
  training: /ट्रेनिंग|प्रशिक्षण|ટ્રેનિંગ|તાલીમ/,
  exit: new RegExp(`एग्जिट|એક્ઝિટ|બાયબેક|बायबैक|${agreement}[^.]{0,20}(?:रद्द|समाप्त|खत्म|રદ|સમાપ્ત)`, "i"),
};

const sure = `(?:ग[ाै]रं?न?्?टी|पक्क[ीाे]|निश्चित|फिक्स|ગ[ેૅ]ર[ંે]ં?ટી|બાંયધરી|નિશ્ચિત|પાક્ક[ીોા]|ફિક્સ|guaranteed|assured)`;
const gain =
  "(?:रिटर्न|मुनाफ|कमाई|आमदनी|इनकम|प्रॉफिट|लाभ(?!ार्थी)|आय(?![\u0900-\u097f])|વળતર|નફ[ોા]|કમાણી|આવક|રિટર્ન|ઇન્કમ|પ્રોફિટ|\\b(?:munafa|kamai|kamani|nafo|valtar|aavak)\\b)";
const company = "(?:कंपनी|कम्पनी|ब्रांड|કંપની|બ્રાન્ડ|company|brand)";
const terms = `(?:${fee}|शर्त|नियम|रॉ?यल्टी|कीमत|શરત|નિયમ|રોયલ્ટી|કિંમત|ભાવ)`;
const can = `(?:सकत[ीाे]|अधिकार|શકે(?!\\s*${no})|શકશે(?!\\s*${no})|અધિકાર|હક)`;
/** Any text that does not contain a "not". */
const plain = (max: number) => `(?:(?!${no})[^.]){0,${max}}`;

export const indicWarnings: Record<WarningKind, RegExp> = {
  guaranteedReturns: new RegExp(
    `${sure}[^.]{0,40}${gain}|${gain}[^.]{0,25}${sure}|(?:बिना|शून्य)\\s*(?:किसी\\s*)?(?:जोखिम|रिस्क)|कोई (?:जोखिम|रिस्क) नहीं|(?:જોખમ|રિસ્ક) (?:વગર|વિના)|કોઈ (?:જોખમ|રિસ્ક) નથી`,
    "i",
  ),
  nonRefundable: new RegExp(
    `नॉन[- ]?रिफं?न?्?डेबल|નોન[- ]?રિફં?ન?્?ડેબલ|ज${nukta}ब्त|જપ્ત|(?:वापस|वापसी|रिफंड|પરત|પાછ[ીાોું]|રિફંડ)[^.]{0,20}${no}|\\b(?:pach[aiou]|wapas|vapas|parat|refund)\\b[^.]{0,20}\\b(?:nahi|nahin|nathi|nai)\\b`,
    "i",
  ),
  personalPayment:
    /^(?=.*(?:पैसे|पैसा|भुगतान|पेमेंट|ट्रांसफर|जमा|પૈસા|ચૂકવ|ચુકવ|પેમેન્ટ|ટ્રાન્સફર|જમા)).*(?:पर्सनल|निजी|व्यक्तिगत|मेरे|सेविंग|પર્સનલ|અંગત|વ્યક્તિગત|મારા|સેવિંગ)[^.]{0,20}(?:खाते|खाता|अकाउंट|यूपीआई|गूगल पे|फोनपे|पेटीएम|नंबर|ખાતા|એકાઉન્ટ|યુપીઆઈ|ગૂગલ પે|ફોનપે|પેટીએમ|નંબર|UPI|account)/i,
  urgency:
    /सीमित (?:समय|सीट|अवसर|ऑफर|स्लॉट)|जल्दी कर|(?:आखिरी|अंतिम) (?:मौका|अवसर)|(?:सिर्फ|केवल) (?:आज|\d+ (?:सीट|स्लॉट|शहर))|आज ही[^.]{0,20}(?:बुक|भुगतान|पेमेंट|पैसे|जमा)|મર્યાદિત (?:સમય|સીટ|ઓફર|સ્લોટ)|(?:જલ્દી|ઝડપ|ઉતાવળ) કરો|છેલ્લી તક|(?:ફક્ત|માત્ર) (?:આજે|\d+ (?:સીટ|સ્લોટ|શહેર))|આજે જ[^.]{0,20}(?:બુક|પેમેન્ટ|ચૂકવ|ચુકવ|પૈસા|ભરો)/,
  lockIn: /ल[ॉो]क[- ]?इन|લ[ોૉ]ક[- ]?ઇન/,
  penalty: /जुर्मान|पेन[ाै]?ल्टी|हर्जान|દંડ|પેન[ાે]?લ્ટી/,
  oneSidedTermination: new RegExp(
    `${company}[^.]{0,80}${agreement}[^.]{0,30}(?:समाप्त|रद्द|खत्म|રદ|સમાપ્ત|પૂરો|ખતમ)${plain(25)}${can}`,
    "i",
  ),
  changeableTerms: new RegExp(
    `${terms}[^.]{0,60}(?:बदल|बढ\u093c?ा|संशोधन|परिवर्तन|બદલ|વધાર|ફેરફાર)${plain(25)}${can}`,
  ),
  mandatoryPurchase: new RegExp(
    `(?:से ही|પાસેથી\\s*જ)[^.]{0,40}(?:ख${nukta}रीद|लेन|ખરીદ|લેવ)|(?:से|પાસેથી|માંથી)[^.]{0,30}(?:ख${nukta}रीद|ખરીદ)${plain(20)}(?:होग|पड\u093c?ेग|अनिवार्य|ज${nukta}रूरी|પડશે|ફરજિયાત|જરૂરી)(?!\\s*${no})`,
  ),
  nonCompete: new RegExp(
    `(?:समान|इसी तरह|ऐसा ही|मिलता|प्रतिस्पर्ध|સમાન|સરખો|હરીફ|આવો જ|એવો જ|સ્પર્ધ)[^.]{0,30}(?:व्यवसाय|व्यापार|बिज${nukta}नेस|कारोबार|ધંધો|બિઝનેસ|વ્યવસાય)[^.]{0,40}${no}`,
  ),
};

/** "We do not guarantee a return": the "not" comes after the promise. A comma
 * or a word for risk in between means the "not" belongs to something else. */
export const indicDenial = new RegExp(
  `(?:${sure}|${gain})(?:(?!जोखिम|रिस्क|જોખમ|રિસ્ક)[^.,;]){0,45}${no}`,
  "i",
);
