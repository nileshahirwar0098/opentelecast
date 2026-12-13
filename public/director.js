// Each viewer's own editor: picks the camera on air from the cameras' motion scores.
// min and max: shortest and longest shot in seconds. margin: how much busier another camera must be to cut to it.
export const STYLES = {
  action: { min: 3, max: 20, margin: 1.5 },
  fast: { min: 1.5, max: 5, margin: 1.1 },
  calm: { min: 8, max: 45, margin: 2.5 },
};

// cams: [{ id, score }], the cameras in this viewer's edit. current: the id on air. held: seconds since the last cut.
// Returns the id that should be on air. Styles not listed above (manual, grid) never cut on their own.
export function pick(style, cams, current, held) {
  const sorted = [...cams].sort((a, b) => b.score - a.score);
  const cur = cams.find((c) => c.id === current);
  if (!cur) return sorted[0]?.id ?? null; // nothing on air, or that camera left: take the busiest
  const s = STYLES[style];
  if (!s || held < s.min) return current;
  const next = sorted.find((c) => c.id !== current);
  const busier = next && next.score > cur.score * s.margin + 0.005; // the floor keeps sensor noise from cutting
  return next && (busier || held > s.max) ? next.id : current;
}

// Steady sideways cameras make better TV, so a camera that reports shaking (no tripod) or films upright needs more
// movement to win. steady is null when the phone has no motion sensor: no penalty then.
// ponytail: 0.25 and 0.5 are first guesses; tune them on a real match.
export const weigh = (motion, { steady, upright } = {}) => motion * (steady === false ? 0.25 : 1) * (upright ? 0.5 : 1);
