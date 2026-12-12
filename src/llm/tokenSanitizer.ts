/**
 * Real-time streaming sanitizer & per-sentence ElevenLabs v4 vocal-direction carrier
 * for Twilio Conversation Relay TTS.
 *
 * Why per-sentence injection matters:
 * Per Twilio's ElevenLabs v4 documentation ("Repeat tempo tags in each sentence"),
 * streaming TTS fades/resets inline voice-direction adjectives at sentence boundaries.
 * Without re-applying the delivery tag on subsequent sentences, a character starts
 * breathless or sinister on sentence 1 and abruptly reverts to a flat narrator voice
 * on sentence 2.
 *
 * This sanitizer:
 * 1. Strips <think>...</think> blocks, stray XML/HTML tags, and markdown asterisks
 *    (preventing Twilio TTS Error 64112).
 * 2. Distinguishes one-shot reaction sounds ([gasp], [sighs], [laughs], [chuckles],
 *    [panting], [clears throat]) from sustained delivery/tone adjectives
 *    ([frantic, breathless], [urgent, fast], [slow, low voice], [whispering], etc.).
 * 3. Automatically carries the active delivery tag onto every new sentence right
 *    before the sentence's first spoken word—never emitting a trailing tag at EOF,
 *    never splitting on ellipses ("...") or abbreviations ("Dr.", "Sgt.").
 */

const ONE_SHOT_REACTION_TAGS = new Set([
  "gasp",
  "sighs",
  "laughs",
  "chuckles",
  "clears throat",
  "panting",
]);

const ALLOWED_DELIVERY_WORDS = new Set([
  "urgent",
  "breathless",
  "frantic",
  "rushed",
  "anxious",
  "nervously",
  "whispering",
  "quietly",
  "tense",
  "desperate",
  "fast",
  "briskly",
  "slow",
  "slowly",
  "low",
  "voice",
  "cold",
  "sinister",
  "sarcastic",
  "calm",
  "precise",
  "cool",
  "excited",
  "relieved",
  "warmly",
  "warm",
  "grim",
  "intense",
  "softly",
  "firmly",
]);

const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "sgt", "lt", "capt", "prof"]);

export interface SanitizerOptions {
  /**
   * Sustained ElevenLabs v4 vocal direction applied to sentence 1 (if none present)
   * and re-applied at the start of every subsequent sentence, e.g. "frantic, breathless"
   * or "slow, low voice".
   */
  defaultDeliveryTag?: string;
}

export function isOneShotReactionTag(rawTag: string): boolean {
  return ONE_SHOT_REACTION_TAGS.has(rawTag.trim().toLowerCase());
}

export function isValidDeliveryTag(rawTag: string): boolean {
  const cleaned = rawTag.trim().toLowerCase();
  if (!cleaned || cleaned.length > 36) return false;
  if (cleaned === "neutral" || ONE_SHOT_REACTION_TAGS.has(cleaned)) return false;
  const words = cleaned.split(/[\s,]+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  return words.every((w) => ALLOWED_DELIVERY_WORDS.has(w));
}

export class StreamingTokenSanitizer {
  private inThinkBlock = false;
  private pending = "";
  private activeDeliveryTag: string | null;
  private needDeliveryTag: boolean;
  private sawSentenceEnd = false;
  private lastNonSpaceChar = "";
  private currentWord = "";

  constructor(options: SanitizerOptions = {}) {
    const initial = options.defaultDeliveryTag?.trim().toLowerCase() || "";
    this.activeDeliveryTag = initial && isValidDeliveryTag(initial) ? initial : null;
    this.needDeliveryTag = Boolean(this.activeDeliveryTag);
  }

  push(chunk: string): string {
    if (!chunk) return "";
    this.pending += chunk;
    return this.drain(false);
  }

  flush(): string {
    return this.drain(true);
  }

  private drain(final: boolean): string {
    let out = "";

    while (this.pending.length > 0) {
      if (this.inThinkBlock) {
        const closeIdx = this.pending.toLowerCase().indexOf("</think>");
        if (closeIdx === -1) {
          if (final) {
            this.pending = "";
            this.inThinkBlock = false;
          } else if (this.pending.length > 16) {
            this.pending = this.pending.slice(-16);
          }
          break;
        }
        this.pending = this.pending.slice(closeIdx + "</think>".length);
        this.inThinkBlock = false;
        continue;
      }

      const ltIdx = this.pending.indexOf("<");
      const lbIdx = this.pending.indexOf("[");

      let nextIdx = -1;
      let kind: "<" | "[" | null = null;
      if (ltIdx !== -1 && (lbIdx === -1 || ltIdx < lbIdx)) {
        nextIdx = ltIdx;
        kind = "<";
      } else if (lbIdx !== -1) {
        nextIdx = lbIdx;
        kind = "[";
      }

      if (nextIdx === -1) {
        out += this.processPlain(this.pending);
        this.pending = "";
        break;
      }

      if (nextIdx > 0) {
        out += this.processPlain(this.pending.slice(0, nextIdx));
        this.pending = this.pending.slice(nextIdx);
      }

      if (kind === "<") {
        const gtIdx = this.pending.indexOf(">");
        if (gtIdx === -1) {
          if (final || this.pending.length > 64) {
            out += this.processPlain(this.pending.replaceAll("<", ""));
            this.pending = "";
          }
          break;
        }
        const tag = this.pending.slice(0, gtIdx + 1);
        this.pending = this.pending.slice(gtIdx + 1);
        if (/^<think\b/i.test(tag)) {
          this.inThinkBlock = true;
        }
        continue;
      }

      if (kind === "[") {
        const rbIdx = this.pending.indexOf("]");
        if (rbIdx === -1) {
          if (final || this.pending.length > 44) {
            out += this.processPlain(this.pending);
            this.pending = "";
          }
          break;
        }
        const rawTag = this.pending.slice(1, rbIdx).trim().toLowerCase();
        this.pending = this.pending.slice(rbIdx + 1);

        if (isOneShotReactionTag(rawTag)) {
          out += `[${rawTag}]`;
          this.sawSentenceEnd = false;
          this.currentWord = "";
        } else if (isValidDeliveryTag(rawTag)) {
          // Adopt explicit delivery tag for this sentence and carry it forward.
          this.activeDeliveryTag = rawTag;
          this.needDeliveryTag = false;
          this.sawSentenceEnd = false;
          this.currentWord = "";
          out += `[${rawTag}]`;
        }
      }
    }

    return out;
  }

  private processPlain(raw: string): string {
    const cleaned = raw.replace(/\*+/g, "").replace(/\r?\n+/g, " ");
    if (!this.activeDeliveryTag) {
      return cleaned;
    }

    let out = "";
    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      const isSpace = /\s/.test(ch);

      if (this.sawSentenceEnd && isSpace) {
        this.needDeliveryTag = true;
        this.sawSentenceEnd = false;
        this.currentWord = "";
        out += ch;
        continue;
      }

      if (this.sawSentenceEnd && ch === "." && this.lastNonSpaceChar === ".") {
        // Ellipsis "..." is a mid-thought pause, not a full sentence break.
        this.sawSentenceEnd = false;
        out += ch;
        this.lastNonSpaceChar = ch;
        continue;
      }

      if (this.sawSentenceEnd && (ch === "!" || ch === "?" || ch === '"' || ch === "'")) {
        out += ch;
        this.lastNonSpaceChar = ch;
        continue;
      }

      if (this.sawSentenceEnd && !isSpace) {
        // Decimal ("4.5") or domain without whitespace — cancel sentence break.
        this.sawSentenceEnd = false;
      }

      if (this.needDeliveryTag && !isSpace) {
        if (/[A-Za-z0-9"'“‘]/.test(ch)) {
          if (out.length > 0 && !/\s$/.test(out)) {
            out += " ";
          }
          out += `[${this.activeDeliveryTag}] `;
          this.needDeliveryTag = false;
        }
      }

      out += ch;

      if (isSpace) {
        this.currentWord = "";
      } else {
        if (/[A-Za-z]/.test(ch)) {
          this.currentWord += ch;
        } else if (ch === "!" || ch === "?") {
          this.sawSentenceEnd = true;
          this.currentWord = "";
        } else if (ch === ".") {
          if (
            this.lastNonSpaceChar !== "." &&
            !ABBREVIATIONS.has(this.currentWord.toLowerCase())
          ) {
            this.sawSentenceEnd = true;
          } else {
            this.sawSentenceEnd = false;
          }
          this.currentWord = "";
        } else {
          this.currentWord = "";
        }
        this.lastNonSpaceChar = ch;
      }
    }

    return out;
  }
}

export function sanitizeSpokenText(text: string, defaultDeliveryTag?: string): string {
  const s = new StreamingTokenSanitizer({ defaultDeliveryTag });
  return (s.push(text) + s.flush()).replace(/\s{2,}/g, " ").trim();
}

/**
 * Strips repeated ElevenLabs delivery-direction tags (like "[frantic, breathless]")
 * before storing/rendering clean subtitles on screen or passing history back to the LLM,
 * while keeping brief dramatic reaction beats like [gasp] or [laughs].
 */
export function formatTextForTranscript(text: string): string {
  return text
    .replace(/\[([^\]]+)\]/g, (full, inner: string) =>
      isOneShotReactionTag(inner) ? full : "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}
