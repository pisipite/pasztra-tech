type PlotFrameProps = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  columns?: readonly number[];
  rows?: readonly number[];
};

/** Rules are decorative; the owning chart supplies the positions of its ticks. */
export function AtlasPlotFrame({ left, right, top, bottom, columns = [], rows = [] }: PlotFrameProps) {
  return <g className="atlas-plot" aria-hidden="true">
    {columns.filter((x) => x > left && x < right).map((x) => <line key={x} className="atlas-plot__rule" x1={x} x2={x} y1={top} y2={bottom} />)}
    {rows.filter((y) => y > top && y < bottom).map((y) => <line key={y} className="atlas-plot__rule" x1={left} x2={right} y1={y} y2={y} />)}
    <rect className="atlas-plot__border" x={left} y={top} width={right - left} height={bottom - top} />
    <path className="atlas-plot__axes" d={`M${left} ${top}V${bottom}H${right}`} />
  </g>;
}

export function AtlasHatch({ id }: { id: string }) {
  return <defs><pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse">
    <path className="atlas-plot__hatch" d="M-1 1L1-1 M0 6L6 0 M5 7L7 5" />
  </pattern></defs>;
}

type AreaShape = { d: string } | { points: string };
type AreaProps = { shape: AreaShape; color: string; hatchId: string; tone?: "wash" | "solid" };

export function AtlasArea({ shape, color, hatchId, tone = "wash" }: AreaProps) {
  const Shape = "d" in shape ? "path" : "polygon";
  return <g className={`atlas-area atlas-area--${tone}`} aria-hidden="true">
    <Shape {...shape} className="atlas-area__ink" fill={color} />
    <Shape {...shape} className="atlas-area__texture" fill={`url(#${hatchId})`} />
  </g>;
}
