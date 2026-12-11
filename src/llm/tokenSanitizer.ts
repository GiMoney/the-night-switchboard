/**
 * Real-time streaming sanitizer for LLM tokens sent to Twilio Conversation Relay TTS.
 *
 * Strips:
 * - <think>...</think> reasoning blocks and stray </think> / <think> tags (which
 *   otherwise trigger Twilio Conversation Relay error 64112 on ElevenLabs v4 TTS)
 * - Stray XML/HTML tags (<...>) that ElevenLabs v4 rejects as malformed SSML
 * - Markdown bold/italic asterisks (** or *)
 * - Excessive newlines collapsed to single spaces for smooth TTS phrasing
 *
 * Preserves ElevenLabs v4 inline audio direction tags in square brackets, e.g.
 * [whispering], [sighs], [gasp], [clears throat], [nervously].
 */

const ALLOWED_AUDIO_TAGS = new Set([
  "whispering",
  "panting",
  "sighs",
  "gasp",
  "clears throat",
  "nervously",
  "sarcastic",
  "laughs",
  "chuckles",
  "excited",
  "relieved",
  "urgent",
  "frantic",
  "quietly",
  "slowly",
  "briskly",
  "fast",
  "slow, low voice",
]);

export class StreamingTokenSanitizer {
  private inThinkBlock = false;
  private pending = "";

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
            // Keep trailing tail in case "</think>" is split across two stream chunks.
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

      // Find earliest special delimiter (< tag or [ audio tag).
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
        out += this.cleanPlain(this.pending);
        this.pending = "";
        break;
      }

      if (nextIdx > 0) {
        out += this.cleanPlain(this.pending.slice(0, nextIdx));
        this.pending = this.pending.slice(nextIdx);
      }

      if (kind === "<") {
        const gtIdx = this.pending.indexOf(">");
        if (gtIdx === -1) {
          // Wait for closing '>' unless final or abnormally long non-tag text.
          if (final || this.pending.length > 64) {
            out += this.cleanPlain(this.pending.replaceAll("<", ""));
            this.pending = "";
          }
          break;
        }
        const tag = this.pending.slice(0, gtIdx + 1);
        this.pending = this.pending.slice(gtIdx + 1);
        if (/^<think\b/i.test(tag)) {
          this.inThinkBlock = true;
        }
        // Drop all <...> tags (including stray </think> or accidental XML) for clean ElevenLabs v4 TTS.
        continue;
      }

      if (kind === "[") {
        const rbIdx = this.pending.indexOf("]");
        if (rbIdx === -1) {
          if (final || this.pending.length > 40) {
            out += this.cleanPlain(this.pending);
            this.pending = "";
          }
          break;
        }
        const rawTag = this.pending.slice(1, rbIdx).trim().toLowerCase();
        this.pending = this.pending.slice(rbIdx + 1);
        if (ALLOWED_AUDIO_TAGS.has(rawTag)) {
          out += `[${rawTag}]`;
        }
        // Drop non-standard or invented bracket tags like [vociferous] or [Earlier on Ext ...].
      }
    }

    return out;
  }

  private cleanPlain(text: string): string {
    return text.replace(/\*+/g, "").replace(/\r?\n+/g, " ");
  }
}

export function sanitizeSpokenText(text: string): string {
  const s = new StreamingTokenSanitizer();
  return (s.push(text) + s.flush()).replace(/\s{2,}/g, " ").trim();
}
