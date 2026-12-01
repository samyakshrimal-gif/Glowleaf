import type { Classification, Intent } from "../types";

/**
 * Deterministic reading of a creator reply. It is used two ways:
 *  1. as guard-rails merged over the Gemini output (opt-out / exclusivity / ad-usage flags are OR-ed in,
 *     fee amounts must be grounded in the text), and
 *  2. as a conservative fallback when Gemini is unavailable or returns malformed output.
 * It never invents an acceptance: acceptance needs an explicit yes-phrase and no conflicting signal.
 */

/** Removes quoted history ("> ..." lines, "On … wrote:" and forwarded headers) and signatures. */
export function stripQuotedText(body: string): string {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^>/.test(t)) continue;
    if (/^on\s.+wrote:?$/i.test(t)) break;
    if (/^-{2,}\s*original message\s*-{2,}$/i.test(t)) break;
    if (/^_{5,}$/.test(t)) break;
    if (/^from:\s.+/i.test(t) && out.length > 0) break;
    if (/^sent from my (iphone|android|phone|ipad)/i.test(t)) break;
    if (t === "--" || t === "-- ") break;
    out.push(line);
  }
  return out.join("\n").trim();
}

export interface Amount {
  value: number;
  raw: string;
  index: number;
  /** True when the number reads as money (currency marker, k/lakh suffix, or ≥ 1,000 without a non-money unit). */
  money: boolean;
}

const NON_MONEY_UNIT = /^\s*(\+?\s*)?(followers?|subscribers?|subs|views?|likes?|days?|weeks?|months?|years?|yrs?|hours?|hrs?|mins?|minutes?|reels?|stories|story|posts?|videos?|%|percent|k?\s*followers|people|audience|engagement|seconds?|secs?|x\b|times)/i;

/** Finds amounts like ₹12,000 / Rs 12000 / 12k / 1.2 lakh / INR 15,500. */
export function extractAmounts(text: string): Amount[] {
  const re = /(₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(k\b|thousand\b|lakhs?\b|lacs?\b|l\b)?/gi;
  const out: Amount[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const [raw, currency, digits, suffixRaw] = m;
    const before = text.slice(Math.max(0, m.index - 4), m.index);
    if (/inv-?$/i.test(before) || /[-/]$/.test(before.trim()) && /\d/.test(before)) continue; // invite IDs, dates
    let value = Number(digits.replace(/,/g, ""));
    if (!Number.isFinite(value)) continue;
    const suffix = suffixRaw?.toLowerCase();
    if (suffix === "k" || suffix === "thousand") value *= 1000;
    else if (suffix && /^(lakhs?|lacs?|l)$/.test(suffix)) value *= 100000;
    const after = text.slice(m.index + raw.length, m.index + raw.length + 24);
    const nonMoney = NON_MONEY_UNIT.test(after);
    const money = !nonMoney && (Boolean(currency) || Boolean(suffix) || value >= 1000);
    out.push({ value: Math.round(value * 100) / 100, raw: raw.trim(), index: m.index, money });
  }
  // Number words: "twenty thousand", "fifteen k", "one and a half lakh" is out of scope; "two lakh" is in.
  const wre = new RegExp(`\\b(${Object.keys(WORD_NUM).join("|")})(?:[ -](${UNITS.join("|")}))?\\s+(thousand|k|lakhs?|lacs?)\\b`, "gi");
  while ((m = wre.exec(text))) {
    const base = WORD_NUM[m[1].toLowerCase()] + (m[2] ? WORD_NUM[m[2].toLowerCase()] : 0);
    const mult = /^(thousand|k)$/i.test(m[3]) ? 1000 : 100000;
    out.push({ value: base * mult, raw: m[0], index: m.index, money: true });
  }
  return out;
}

const UNITS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

const RE = {
  optOut: /\b(unsubscribe|remove me|take me off|stop (emailing|contacting|messaging|sending)|do not (contact|email|message|reach)|don'?t (contact|email|message|reach out)|no (more|further) (emails?|messages|contact)|never (contact|email)|opt(ing)? out)\b/i,
  exclusivity: /\b(exclusiv\w*|non-?compete|no (other|competing|rival) (\w+ ){0,2}(brands?|products?|companies)|(not|won'?t|cannot|can'?t|don'?t|do not|never|shouldn'?t)( have to| need to| be able to)? (promote|feature|post (about|for)|work with|collaborate with) (any )?(other|competing|rival|similar) (\w+ ){0,2}(brands?|products?)|competitors?|competing (\w+ )?brands?|category lock|lock-?in period)\b/i,
  paidAds: /\b(paid (ads?|advert\w*|media|promotion|partnership ads?|usage)|usage rights?|ad rights?|advertising rights?|whitelist\w*|boost(ing|ed)? (the |my )?(post|reel|content|video)|(reuse|re-use|repurpose|use) (the |my )?(content|video|reel|post)s? (in|for) (your )?(ads?|advert\w*|campaigns?|marketing)|(in|for) (paid )?ads|licen[cs]\w* (fee|rights?)|spark ads?|dark posts?)\b/i,
  decline: /\b(not interested|no,? thank(s| you)|no thanks|i('ll| will)? (have to )?(pass|decline)|declin\w+|not (be )?able to|unable to|can'?t (take|do|commit|participate|make)|cannot (take|do|commit|participate|make)|won'?t be (able|doing)|not available|not for me|have to say no|does(n'?t| not) work|won'?t work|will not work|too low|not enough|can'?t accept|cannot accept|can'?t go (that|this|so) low|i('m| am) out|not this time|regret(fully)?)\b/i,
  accept: /\b(yes|yeah|yep|yup|sure|absolutely|definitely|deal|agreed|i agree|accept(ed)?|i('m| am) in|count me in|happy to (collaborate|do|work|go ahead|proceed|confirm|accept)|sounds (good|great|perfect)|works for me|that works|let'?s (do it|go ahead|proceed)|go ahead|confirm(ed)?|okay|ok|done|perfect|great,? (let'?s|i'?ll))\b/i,
  negatedAccept: /\b(not|n'?t|never)\s+(\w+\s+){0,2}(accept|agree|confirm|interested|okay|ok|fine|work)\b/i,
  conditional: /\b(but|however|provided( that)?|as long as|on (the )?condition|only if|if you|subject to|in exchange|in return|although|though|except)\b/i,
  question: /\?|\b(can you|could you|share (more )?details|more info|tell me more|what (is|are|would)|how (much|many|long)|let me (think|check|get back)|maybe|depends|not sure|will (let you know|revert|get back)|thinking about)\b/i,
  feeAsk: /\b(my (usual |standard |normal )?(rate|fee|charge|price)|i charge|i'd need|i would need|i need|can you (do|make it|pay|go)|how about|would you (do|consider|pay)|counter|quote|budget|rate is|fee is|charges? (are|is)|expect(ing)?|looking for|for (₹|rs|inr)|at (₹|rs|inr))\b/i,
  otherTerms: /\b(travel|accommodation|flight|hotel|advance payment|upfront|50% advance|gst extra|plus gst|\+ ?gst|product cost|free products?|gifting|hamper|raw footage|ownership|perpetual|in perpetuity|credit (period|terms)|net ?\d+ days?|cancellation fee|kill fee)\b/i,
};

function relevantSentences(text: string, patterns: RegExp[]): string {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const hits = sentences.filter((s) => patterns.some((p) => p.test(s)));
  const chosen = (hits.length ? hits : sentences).join(" ");
  return chosen.length > 600 ? `${chosen.slice(0, 597)}...` : chosen;
}

export function extractInviteCode(text: string): string | null {
  const m = /\[?\b(INV-[A-Za-z0-9_.-]+?)\]?(?=[\s\]:,.;]|$)/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}

export interface HeuristicReading {
  classification: Classification;
  amounts: Amount[];
}

/** @param currentOffer the fee currently on the table, used to read a bare "yes". */
export function heuristicClassify(rawReply: string, subject = "", currentOffer: number | null = null): HeuristicReading {
  const text = stripQuotedText(rawReply);
  const amounts = extractAmounts(text);
  const money = amounts.filter((a) => a.money);
  const optOut = RE.optOut.test(text);
  const exclusivity = RE.exclusivity.test(text);
  const paidAds = RE.paidAds.test(text);
  const otherTerms = RE.otherTerms.test(text);
  const declines = RE.decline.test(text);
  const accepts = RE.accept.test(text) && !RE.negatedAccept.test(text);
  const asksFee = RE.feeAsk.test(text);
  const questiony = RE.question.test(text);

  // The fee the creator is asking for: the highest money amount that differs from our offer,
  // otherwise the amount they restate.
  const distinct = money.filter((a) => currentOffer === null || a.value !== currentOffer);
  const requested = distinct.length ? Math.max(...distinct.map((a) => a.value)) : null;
  const restatesOffer = currentOffer !== null && money.some((a) => a.value === currentOffer);

  const conditions: string[] = [];
  if (exclusivity) conditions.push("Category exclusivity");
  if (paidAds) conditions.push("Paid advertising / content usage rights");
  if (otherTerms) conditions.push("Other commercial terms outside the brief");

  let intent: Intent = "UNCLEAR";
  let acceptance: Classification["acceptance_status"] = "UNCLEAR";
  let acceptedFee: number | null = null;
  let confidence = 0.4;
  let explanation = "No clear acceptance, decline or fee in the reply.";

  if (optOut) {
    intent = "OPT_OUT"; acceptance = "NOT_ACCEPTED"; confidence = 0.9; explanation = "Creator asked not to be contacted again.";
  } else if ((exclusivity ? 1 : 0) + (paidAds ? 1 : 0) + (otherTerms ? 1 : 0) + (requested !== null ? 1 : 0) >= 2) {
    intent = "MULTIPLE_CONDITIONS"; acceptance = "NOT_ACCEPTED"; confidence = 0.75; explanation = `Reply raises several issues: ${[...conditions, requested !== null ? `fee ${requested}` : ""].filter(Boolean).join(", ")}.`;
  } else if (exclusivity) {
    intent = "EXCLUSIVITY_REQUEST"; acceptance = "NOT_ACCEPTED"; confidence = 0.8; explanation = "Creator asked for exclusivity.";
  } else if (paidAds) {
    intent = "PAID_AD_USAGE_REQUEST"; acceptance = "NOT_ACCEPTED"; confidence = 0.8; explanation = "Creator raised paid ad usage rights.";
  } else if (requested !== null && (asksFee || !accepts || declines)) {
    intent = "COUNTEROFFER"; acceptance = "NOT_ACCEPTED"; confidence = 0.75; explanation = `Creator asked for a fee of ${requested}.`;
  } else if (declines && !accepts) {
    intent = "DECLINE"; acceptance = "NOT_ACCEPTED"; confidence = 0.8; explanation = "Creator declined.";
  } else if (accepts && !declines && RE.conditional.test(text) && requested === null) {
    // A conditional "yes, but …" is never read as acceptance without the AI: ask for clarification instead.
    intent = "UNCLEAR"; acceptance = "UNCLEAR"; confidence = 0.45; explanation = "Conditional acceptance; needs clarification.";
  } else if (accepts && !declines && !(questiony && !/\b(yes|deal|agreed|accept|confirm)/i.test(text))) {
    if (requested !== null) {
      intent = "ACCEPT"; acceptance = "ACCEPTED"; acceptedFee = requested; confidence = 0.65; explanation = `Creator said yes and named ${requested}.`;
    } else {
      intent = "ACCEPT"; acceptance = "ACCEPTED"; acceptedFee = restatesOffer ? currentOffer : null; confidence = 0.7; explanation = "Creator said yes to the offer on the table.";
    }
  } else if (otherTerms) {
    intent = "MULTIPLE_CONDITIONS"; acceptance = "NOT_ACCEPTED"; confidence = 0.6; explanation = "Creator raised commercial terms outside the brief.";
  }

  const quote = relevantSentences(text, [RE.exclusivity, RE.paidAds, RE.otherTerms, RE.optOut, RE.feeAsk, RE.decline, RE.accept].filter((p, i) => [exclusivity, paidAds, otherTerms, optOut, requested !== null, declines, accepts][i]));

  return {
    amounts,
    classification: {
      invite_id: extractInviteCode(subject) ?? extractInviteCode(rawReply),
      intent,
      acceptance_status: acceptance,
      requested_fee: intent === "ACCEPT" ? null : requested,
      explicitly_accepted_fee: acceptedFee,
      exclusivity_requested: exclusivity,
      paid_ad_usage_requested: paidAds,
      opt_out: optOut,
      additional_conditions: conditions,
      other_unapproved_terms: otherTerms,
      confidence,
      explanation,
      relevant_quote: quote,
      source: "heuristic",
      ai_error: null,
    },
  };
}
