// Text hygiene for everything a maker writes. A signal's words are shown on braek.ai, so they
// must read the same to every reader: no invisible or direction-changing characters, no
// look-alike letters (NFKC), one line, single spaces. An invisible character inside a word would
// also let a banned word ("guar<invisible>antee") past the claims rules, so they are refused here.

const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u; // controls, line and paragraph separators
const BIDI = /[؜‎‏‪-‮⁦-⁩]/;
// Format and private-use characters (zero-width, tags, invisible operators), unassigned code
// points, and the characters that render blank without being spaces: the combining grapheme
// joiner, Hangul fillers, the blank Braille pattern and the variation selectors.
const INVISIBLE = /[\p{Cf}\p{Co}\p{Cn}͏ᅟᅠㅤﾠ⠀︀-️\u{E0100}-\u{E01EF}]/u;

/** Problems with one piece of text, as short instructions. Empty when the text is fine. */
export function textProblems(value) {
  const problems = [];
  if (CONTROL.test(value)) problems.push('remove line breaks and control characters');
  if (BIDI.test(value)) problems.push('remove bidirectional control characters');
  else if (INVISIBLE.test(value)) problems.push('remove invisible characters (zero-width, format or private-use)');
  if (value.normalize('NFKC') !== value) problems.push('use plain characters (it changes under NFKC normalisation; for example "..." not "…", a normal space not a non-breaking one)');
  if (value !== value.trim()) problems.push('remove spaces at the start or end');
  if (/ {2,}/.test(value)) problems.push('use single spaces');
  return problems;
}
