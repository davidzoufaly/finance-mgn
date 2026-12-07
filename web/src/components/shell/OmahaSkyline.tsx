/**
 * A faint line drawing of Omaha's skyline at the foot of every page — a nod to Warren Buffett,
 * whose Berkshire Hathaway sits in Kiewit Plaza there. Drawn by hand (no photos), purely decorative.
 */

const GROUND = 232;

/** [x, width, height] of a plain block */
type Block = [number, number, number];

// low downtown blocks between the landmarks
const BLOCKS: Block[] = [
  [20, 60, 38],
  [86, 44, 56],
  [136, 70, 30],
  [212, 38, 64],
  [345, 52, 48],
  [403, 36, 72],
  [445, 60, 44],
  [511, 40, 86],
  [712, 22, 58],
  [912, 46, 92],
  [964, 58, 62],
  [1028, 34, 78],
  [1068, 64, 40],
];

/** horizontal floor lines inside a building, every `gap` from the top */
function floors(x: number, w: number, top: number, gap: number) {
  const lines = [];
  for (let y = top + gap; y < GROUND - 4; y += gap) lines.push(`M${x + 5} ${y}H${x + w - 5}`);
  return lines.join('');
}

/** vertical mullions inside a building */
function mullions(x: number, w: number, top: number, n: number) {
  const lines = [];
  for (let i = 1; i < n; i++) {
    const lx = x + (w / n) * i;
    lines.push(`M${lx} ${top + 6}V${GROUND}`);
  }
  return lines.join('');
}

// the Bob Kerrey footbridge over the Missouri: one tall pylon, cables fanned to a gently curved deck
const PYLON_X = 1360;
const PYLON_TOP = 62;
const DECK_Y = (x: number) => 196 - 10 * Math.sin(((x - 1170) / (1570 - 1170)) * Math.PI);
const CABLES = [1190, 1220, 1250, 1280, 1310, 1410, 1440, 1470, 1500, 1530, 1555];

export function OmahaSkyline() {
  return (
    <div
      aria-hidden
      className="pointer-events-none mx-auto max-w-[1320px] px-4 text-foreground opacity-[0.09]"
      // fades in from nothing at the top, like a dark overlay over the drawing
      style={{
        maskImage: 'linear-gradient(to bottom, transparent, black 85%)',
        WebkitMaskImage: 'linear-gradient(to bottom, transparent, black 85%)',
      }}
    >
      <svg viewBox="0 0 1600 240" className="block h-auto w-full">
        <g fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" strokeLinecap="round">
          {BLOCKS.map(([x, w, h]) => (
            <path key={x} d={`M${x} ${GROUND}V${GROUND - h}H${x + w}V${GROUND}`} />
          ))}

          {/* Kiewit Plaza — Berkshire Hathaway's modest home */}
          <path d={`M256 ${GROUND}V${GROUND - 96}H338V${GROUND}`} />
          <path d={floors(256, 82, GROUND - 96, 8)} strokeWidth={0.6} />

          {/* Union Pacific Center: a wide glass block */}
          <path d={`M558 ${GROUND}V${GROUND - 124}H704V${GROUND}`} />
          <path d={mullions(558, 146, GROUND - 124, 8)} strokeWidth={0.6} />

          {/* Woodmen Tower: slender, striped */}
          <path d={`M742 ${GROUND}V${GROUND - 152}H796V${GROUND}`} />
          <path d={mullions(742, 54, GROUND - 152, 5)} strokeWidth={0.6} />

          {/* First National Bank Tower: the tallest, with its stepped crown */}
          <path
            d={`M828 ${GROUND}V${GROUND - 186}H840V${GROUND - 198}H850V${GROUND - 210}H880V${GROUND - 198}H890V${GROUND - 186}H902V${GROUND}`}
          />
          <path d={floors(828, 74, GROUND - 186, 7)} strokeWidth={0.5} />

          {/* the river */}
          <path d="M1140 236C1220 230 1290 240 1370 234S1520 230 1600 236" strokeWidth={0.8} />

          {/* the footbridge */}
          <path d={`M1170 ${GROUND}V${DECK_Y(1170)}`} />
          <path d={`M1570 ${GROUND}V${DECK_Y(1570)}`} />
          <path
            d={`M1150 ${DECK_Y(1170) + 2}${Array.from({ length: 41 }, (_, i) => {
              const x = 1170 + i * 10;
              return `L${x} ${DECK_Y(x).toFixed(1)}`;
            }).join('')}L1590 ${DECK_Y(1570) + 2}`}
          />
          <path d={`M${PYLON_X - 6} ${DECK_Y(PYLON_X) + 20}L${PYLON_X} ${PYLON_TOP}L${PYLON_X + 6} ${DECK_Y(PYLON_X) + 20}`} />
          <path
            d={CABLES.map((x) => `M${PYLON_X} ${PYLON_TOP + 8}L${x} ${DECK_Y(x).toFixed(1)}`).join('')}
            strokeWidth={0.6}
          />

          {/* the ground */}
          <path d={`M0 ${GROUND}H1140`} />
        </g>
      </svg>
    </div>
  );
}
