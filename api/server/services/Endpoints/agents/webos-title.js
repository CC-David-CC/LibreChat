const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Build a sidebar label from the first request without another model turn. */
function webosTitle(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return undefined;
  }
  const cleaned = text
    .slice(0, 2048)
    .replace(/^[\s>*#-]+/u, '')
    .replace(/\p{Cc}|\p{Bidi_Control}/gu, ' ')
    .replace(/https?:\/\/\S+/gi, ' a link ')
    .replace(/\S+@\S+\.\S+/g, ' an email address ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (/^(?:hi|hello|hey|good (?:morning|afternoon|evening))[.! ]*$/i.test(cleaned)) {
    return 'Greeting';
  }
  const subject =
    cleaned
      .replace(/^(?:(?:hi|hello|hey)[,.!]\s*|(?:please|can you|could you|would you)\s+)+/i, '')
      .replace(
        /^(?:help me (?:to )?)?(?:write|create|draft|generate|make|prepare)\s+(?:(?:a|an|the|me)\s+)*/i,
        '',
      )
      .replace(/[.!?]$/, '')
      .trim() || cleaned;
  const letters = Array.from(graphemes.segment(subject), ({ segment }) => segment);
  if (letters.length === 0) {
    return undefined;
  }
  letters[0] = letters[0].toLocaleUpperCase();
  if (letters.length <= 64) {
    return letters.join('');
  }
  const prefix = letters.slice(0, 63).join('');
  const wordBoundary = prefix.lastIndexOf(' ');
  return (wordBoundary >= 40 ? prefix.slice(0, wordBoundary) : prefix.trimEnd()) + '…';
}

module.exports = webosTitle;
