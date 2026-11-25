/**
 * Scam check: deterministic rules that run on the raw text, on this device, instantly and
 * offline. Tuned for the fraud people in Nigeria and West Africa actually receive: fake
 * bank and "CBN/EFCC" notices asking for a BVN, PIN or OTP; advance-fee and "next of kin"
 * letters; payment into personal accounts; gift cards and crypto.
 *
 * The AI explanation is told what the rules found and may add warning signs, but it
 * can never lower the level the rules set.
 */

export type ScamLevel = 'none' | 'low' | 'medium' | 'high';

export interface ScamSign {
  id: string;
  /** Plain-language explanation shown to the user. */
  label: string;
  /** The words in the letter that triggered it (shown locally only). */
  evidence: string;
  weight: number;
}

export interface ScamResult {
  level: ScamLevel;
  score: number;
  signs: ScamSign[];
}

const FREE_MAIL = /\b[\w.+-]+@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|aol|proton|protonmail|icloud|mail)\.[a-z.]+\b/i;
const OFFICIAL_BODY =
  /\b(Central Bank|CBN|EFCC|ICPC|FIRS|NIMC|NCC|Nigeria Police|Police|Ministry|Federal Government|Court|Customs|Immigration|NHIA|Embassy|United Nations|IMF|World Bank|Bank)\b/i;
const GOV_BODY = /\b(CBN|Central Bank of Nigeria|EFCC|ICPC|FIRS|NIMC|Federal Government|Nigeria Police|Customs Service|Immigration Service)\b/i;

interface Rule {
  id: string;
  weight: number;
  test: (text: string) => { evidence: string; label?: string } | null;
  label: string;
}

const match = (re: RegExp) => (text: string) => {
  const m = text.match(re);
  return m ? { evidence: m[0] } : null;
};

const SECRET = String.raw`(BVN|PIN|OTP|password|pass ?code|CVV|card details|card number|ATM card|token code|security code|one[- ]time (password|code))`;
const ASK = String.raw`(send|provide|share|submit|confirm|update|verify|validate|revalidate|reply|enter|forward|disclose|link)`;

const RULES: Rule[] = [
  {
    id: 'secrets',
    weight: 3,
    label:
      'Asks for your BVN, PIN, OTP, password or card details. Real banks and government offices never ask for these in a letter, SMS or email.',
    // Same line, up to ~90 characters apart (emails contain dots, so don't stop at ".").
    test: match(new RegExp(String.raw`\b${ASK}\b[^\n]{0,90}?\b${SECRET}\b|\b${SECRET}\b[^\n]{0,60}?\b${ASK}\b`, 'i')),
  },
  {
    id: 'advance-fee',
    weight: 2,
    label: 'Asks you to pay a fee before you receive money or a service. This is the classic advance-fee ("419") trick.',
    test: match(
      /\b(processing|clearance|release|transfer|registration|activation|handling|courier|delivery|insurance|legal|stamp duty|tax clearance|verification|revalidation)\s+(fee|charge|levy|payment)s?\b/i,
    ),
  },
  {
    id: 'windfall',
    weight: 2,
    label: 'Promises a prize, inheritance or compensation you weren’t expecting.',
    test: match(
      /\b(you have (been selected|won)|lottery|jackpot|promo winner|inheritance|next of kin|unclaimed (funds?|estate|consignment)|compensation fund|beneficiary of)\b/i,
    ),
  },
  {
    id: 'threat',
    weight: 1,
    label: 'Pressures you with a very short deadline or a threat.',
    test: match(
      /\b(within (24|48|72) hours|in the next (24|48|72) hours|immediately|urgent(ly)?|final (warning|notice)|last chance|will be (blocked|suspended|deactivated|frozen|closed)|be arrested|arrest warrant|blacklist\w*)\b/i,
    ),
  },
  {
    id: 'free-mail',
    weight: 3,
    label: 'Claims to be an official body or a bank but uses a free email address. Official bodies use their own domains.',
    test: (text) => {
      const mail = text.match(FREE_MAIL);
      const body = text.match(OFFICIAL_BODY);
      return mail && body ? { evidence: `${body[0]} … ${mail[0]}` } : null;
    },
  },
  {
    id: 'gov-domain',
    weight: 2,
    label: 'Claims to be a Nigerian government body, but its links or email don’t end in .gov.ng.',
    test: (text) => {
      const body = text.match(GOV_BODY);
      if (!body) return null;
      const domains = [...text.matchAll(/(?:https?:\/\/|www\.|@)([a-z0-9.-]+\.[a-z]{2,})/gi)].map((m) => m[1].toLowerCase());
      const bad = domains.find((d) => !d.endsWith('.gov.ng') && !FREE_MAIL.test(`x@${d}`));
      return bad ? { evidence: `${body[0]} … ${bad}` } : null;
    },
  },
  {
    id: 'personal-account',
    weight: 2,
    label: 'Asks you to pay into a person’s account rather than an organisation’s.',
    test: (text) => {
      const pay = /\b(pay|paid|transfer|send|deposit|remit)\b[\s\S]{0,100}?\baccount\b/i.test(text);
      const m = text.match(
        /[Aa]ccount [Nn]ame\s*[:-][ \t]*([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){1,2})\b(?![ \t]+(?:Ltd|Limited|Plc|Bank|Hospital|Services|Nig))/,
      );
      return pay && m ? { evidence: m[0] } : null;
    },
  },
  {
    id: 'gift-crypto',
    weight: 3,
    label: 'Asks for payment in gift cards or cryptocurrency, which can’t be traced or refunded.',
    test: match(/\b(gift ?cards?|itunes|steam (card|wallet)|google play card|bitcoin|btc|usdt|crypto(currency)?|wallet address|binance)\b/i),
  },
  {
    id: 'secrecy',
    weight: 2,
    label: 'Tells you to keep it secret or not to tell your bank or family.',
    test: match(/\b(keep (this|it) (confidential|secret|private)|do not (tell|inform|discuss)|don'?t tell (anyone|your bank))\b/i),
  },
  {
    id: 'chat-only',
    weight: 1,
    label: 'Asks you to continue on WhatsApp or Telegram instead of official channels.',
    test: match(/\b(contact|reach|chat|message|call)\b[^.\n]{0,40}\b(whatsapp|telegram)\b/i),
  },
  {
    id: 'short-link',
    weight: 1,
    label: 'Uses a shortened or chat link that hides where it really goes.',
    test: match(/\b(bit\.ly|tinyurl\.com|cutt\.ly|rb\.gy|is\.gd|wa\.me|t\.me)\/\S+/i),
  },
];

export function checkScam(text: string): ScamResult {
  const signs: ScamSign[] = [];
  for (const r of RULES) {
    const hit = r.test(text);
    if (hit) signs.push({ id: r.id, label: hit.label ?? r.label, evidence: hit.evidence.trim(), weight: r.weight });
  }
  const score = signs.reduce((n, s) => n + s.weight, 0);
  const level: ScamLevel =
    score === 0 ? 'none' : signs.some((s) => s.weight >= 3) || score >= 4 ? 'high' : score >= 2 ? 'medium' : 'low';
  return { level, score, signs };
}

/** What to do, for medium and high risk. */
export const SCAM_ADVICE =
  'Don’t pay anything and don’t share any code. Contact the organisation using a phone number or website you find yourself (its official website, or the back of your bank card), not the details in this message. You can report fraud to your bank and to the EFCC (efcc.gov.ng).';
