// Text hygiene for everything a maker writes. A signal's words are shown on braek.ai, so they
// must read the same to every reader: no invisible or direction-changing characters, no
// look-alike letters (NFKC), one line, single spaces.

const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
const BIDI = /[؜‎‏‪-‮⁦-⁩]/;
const ZERO_WIDTH = /[­᠎​-‍⁠﻿]/;

/** Problems with one piece of text, as short instructions. Empty when the text is fine. */
export function textProblems(value) {
  const problems = [];
  if (CONTROL.test(value)) problems.push('remove line breaks and control characters');
  if (BIDI.test(value)) problems.push('remove bidirectional control characters');
  if (ZERO_WIDTH.test(value)) problems.push('remove zero-width characters');
  if (value.normalize('NFKC') !== value) problems.push('use plain characters (it changes under NFKC normalisation; for example "..." not "…", a normal space not a non-breaking one)');
  if (value !== value.trim()) problems.push('remove spaces at the start or end');
  if (/ {2,}/.test(value)) problems.push('use single spaces');
  return problems;
}
