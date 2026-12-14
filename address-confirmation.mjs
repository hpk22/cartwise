const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const ignored = new Set(['home', 'work', 'other', 'saved', 'address', 'edit', 'delete', 'remove']);

// Match each address subtitle independently; never treat a shared "Home" label
// or the delivery ETA as evidence that the intended address was committed.
export function confirmsSavedAddress(selected, candidates, subtitles) {
  const score = (candidate, displayed) => {
    const words = new Set(normalize(candidate.details).split(' ').filter(word => word.length >= 3 && !ignored.has(word)));
    const shown = new Set(normalize(displayed).split(' '));
    return [...words].filter(word => shown.has(word)).length;
  };
  return subtitles.some(subtitle => {
    const selectedScore = score(selected, subtitle);
    return selectedScore >= 2 && candidates.every(candidate =>
      candidate.fingerprint === selected.fingerprint || score(candidate, subtitle) < selectedScore);
  });
}
