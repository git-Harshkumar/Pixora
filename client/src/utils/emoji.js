import emojiRegex from 'emoji-regex'

const regex = emojiRegex()
// Count complete Unicode emoji sequences, not code points. Whitespace can
// separate emoji, but text, punctuation and stray sequence parts cannot.
export const emojiOnlyCount = (text = '') => {
  let end = 0
  let count = 0
  for (const match of text.matchAll(regex)) {
    if (text.slice(end, match.index).trim() || /^\p{Emoji_Modifier}$/u.test(match[0])) return 0
    end = match.index + match[0].length
    count += 1
  }
  return text.slice(end).trim() ? 0 : count
}
