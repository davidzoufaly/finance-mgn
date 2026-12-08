/** the trade colours of the value chart's marks, shared by everything that shows a buy or a sell */
/** buy: a bright copper; sell: a dark brown — far apart in lightness, so they don't mix up */
export const BUY = '#ffa86b';
export const SELL = '#8f5e3e';
export const MIXED = '#ffd60a';

/** a hollow dot like the chart's trade mark */
export const ring = (color: string) => (
  <span className="size-2 shrink-0 rounded-full border-[1.5px]" style={{ borderColor: color }} />
);
