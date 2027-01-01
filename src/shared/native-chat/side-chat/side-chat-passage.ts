export const SIDE_CHAT_PASSAGE_MAX_TEXT_LENGTH = 4_000
export const SIDE_CHAT_PASSAGE_CONTEXT_LENGTH = 64
const SIDE_CHAT_PASSAGE_MAX_ID_LENGTH = 256

/** A selected passage of a parent reply that a side chat was asked about. */
export type SideChatPassage = {
  itemId: string
  text: string
  start: number
  end: number
  prefix: string
  suffix: string
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ')
}

function splitsSurrogatePair(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1)
  const after = text.charCodeAt(offset)
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
}

export function createSideChatPassage(
  itemId: string,
  text: string,
  rawStart: number,
  rawEnd: number
): SideChatPassage | null {
  if (!itemId || itemId.length > SIDE_CHAT_PASSAGE_MAX_ID_LENGTH) {
    return null
  }
  const quote = text.slice(rawStart, rawEnd)
  if (quote.trim().length === 0 || quote.length > SIDE_CHAT_PASSAGE_MAX_TEXT_LENGTH) {
    return null
  }
  const normalized = normalizeWhitespace(text)
  let start = normalizeWhitespace(text.slice(0, rawStart)).length
  if (rawStart > 0 && /\s/.test(text[rawStart - 1]!) && /\s/.test(text[rawStart]!)) {
    start -= 1
  }
  const end = normalizeWhitespace(text.slice(0, rawEnd)).length
  if (end <= start) {
    return null
  }
  let prefixStart = Math.max(0, start - SIDE_CHAT_PASSAGE_CONTEXT_LENGTH)
  let suffixEnd = Math.min(normalized.length, end + SIDE_CHAT_PASSAGE_CONTEXT_LENGTH)
  if (splitsSurrogatePair(normalized, prefixStart)) {
    prefixStart += 1
  }
  if (splitsSurrogatePair(normalized, suffixEnd)) {
    suffixEnd -= 1
  }
  return {
    itemId,
    text: quote,
    start,
    end,
    prefix: normalized.slice(prefixStart, start),
    suffix: normalized.slice(end, suffixEnd)
  }
}

/** Offsets use normalized UTF-16 units. Saved offsets may drift, so they cannot break context ties. */
export function findSideChatPassage(
  text: string,
  passage: Pick<SideChatPassage, 'text' | 'start' | 'end' | 'prefix' | 'suffix'>
): { start: number; end: number } | null {
  const normalized = normalizeWhitespace(text)
  const quote = normalizeWhitespace(passage.text)
  if (quote.trim().length === 0) {
    return null
  }
  const prefix = normalizeWhitespace(passage.prefix)
  const suffix = normalizeWhitespace(passage.suffix)
  const matchesContext = (start: number, end: number): boolean =>
    normalized.slice(Math.max(0, start - prefix.length), start) === prefix &&
    normalized.slice(end, end + suffix.length) === suffix

  let match =
    Number.isSafeInteger(passage.start) &&
    Number.isSafeInteger(passage.end) &&
    passage.start >= 0 &&
    passage.end - passage.start === quote.length &&
    normalized.slice(passage.start, passage.end) === quote &&
    matchesContext(passage.start, passage.end)
      ? { start: passage.start, end: passage.end }
      : null
  let onlyQuote: { start: number; end: number } | null = null
  let quoteCount = 0

  for (
    let start = normalized.indexOf(quote);
    start !== -1;
    start = normalized.indexOf(quote, start + 1)
  ) {
    const end = start + quote.length
    quoteCount += 1
    onlyQuote = { start, end }
    if (!matchesContext(start, end)) {
      continue
    }
    if (match !== null && match.start !== start) {
      return null
    }
    match = { start, end }
  }

  return match ?? (quoteCount === 1 ? onlyQuote : null)
}

export function sideChatPassagesEqual(
  a: SideChatPassage | undefined,
  b: SideChatPassage | undefined
): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.itemId === b.itemId &&
      a.text === b.text &&
      a.start === b.start &&
      a.end === b.end &&
      a.prefix === b.prefix &&
      a.suffix === b.suffix)
  )
}

/** Strict runtime reader for untrusted or remote frames; returns undefined when malformed. */
export function readSideChatPassage(value: unknown): SideChatPassage | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('itemId' in value) ||
    !('text' in value) ||
    !('start' in value) ||
    !('end' in value) ||
    !('prefix' in value) ||
    !('suffix' in value)
  ) {
    return undefined
  }
  const { itemId, text, start, end, prefix, suffix } = value
  if (
    typeof itemId !== 'string' ||
    itemId.length === 0 ||
    itemId.length > SIDE_CHAT_PASSAGE_MAX_ID_LENGTH ||
    typeof text !== 'string' ||
    text.trim().length === 0 ||
    text.length > SIDE_CHAT_PASSAGE_MAX_TEXT_LENGTH ||
    typeof start !== 'number' ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    typeof end !== 'number' ||
    !Number.isSafeInteger(end) ||
    end <= start ||
    typeof prefix !== 'string' ||
    prefix.length > SIDE_CHAT_PASSAGE_CONTEXT_LENGTH ||
    typeof suffix !== 'string' ||
    suffix.length > SIDE_CHAT_PASSAGE_CONTEXT_LENGTH
  ) {
    return undefined
  }
  return { itemId, text, start, end, prefix, suffix }
}
