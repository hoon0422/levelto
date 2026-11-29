# Wheelchair walking-time ratio: sources

`src/lib/scoring/index.ts` estimates walking time at `WALKING_SPEED_MPS x WHEELCHAIR_SPEED_RATIO`
(1.36 x 0.76 = 1.04 m/s), so a wheelchair trip takes about 1.3x as long as walking. Credit these on
the sources page.

- Wheelchair: self-selected level speed of 1.04 m/s (SD 0.30) in 170 experienced manual wheelchair
  users. https://pmc.ncbi.nlm.nih.gov/articles/PMC4631660
- Walking: adults without mobility impairments walk at 74 to 89 m/min (1.23 to 1.48 m/s), midpoint
  1.36 m/s. https://pmc.ncbi.nlm.nih.gov/articles/PMC12685214
- Context, not used in the number: everyday wheelchair bout speeds average 0.43 to 0.48 m/s
  (https://scispace.com/pdf/manual-wheelchair-use-bouts-of-mobility-in-everyday-life-25b5n592c5.pdf),
  so real trips can be slower; the displayed range (0.85x to 1.3x, ADR 0001) covers part of that.

The ratio is derived from two different studies, not a single head-to-head measurement.
