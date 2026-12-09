/** Throughput line chart: amber line over a soft fill, three labelled gridlines. */
export function drawChart(canvas: HTMLCanvasElement, points: number[]): void {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW === 0) return;
  if (canvas.width !== Math.round(cssW * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const labelW = 38;
  const top = 6;
  const bottom = cssH - 4;
  const max = niceCeiling(Math.max(100, ...points));

  ctx.font = '11px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  for (let k = 0; k <= 2; k++) {
    const value = (max * k) / 2;
    const y = bottom - ((bottom - top) * k) / 2;
    ctx.strokeStyle = '#2a3643';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(labelW, Math.round(y) + 0.5);
    ctx.lineTo(cssW, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.fillStyle = '#9aa8b6';
    ctx.fillText(Intl.NumberFormat('en-US', { notation: 'compact' }).format(value), 0, y);
  }

  if (points.length < 2) {
    ctx.fillStyle = '#9aa8b6';
    ctx.fillText('Collecting…', labelW + 8, (top + bottom) / 2);
    return;
  }
  const x = (i: number) => labelW + 4 + ((cssW - labelW - 4) * i) / (points.length - 1);
  const y = (v: number) => bottom - ((bottom - top) * v) / max;

  ctx.beginPath(); // fill area under the line
  points.forEach((v, i) => (i === 0 ? ctx.moveTo(x(i), y(v)) : ctx.lineTo(x(i), y(v))));
  const line = new Path2D();
  points.forEach((v, i) => (i === 0 ? line.moveTo(x(i), y(v)) : line.lineTo(x(i), y(v))));
  ctx.lineTo(x(points.length - 1), bottom);
  ctx.lineTo(x(0), bottom);
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  fill.addColorStop(0, 'rgba(245, 165, 36, 0.28)');
  fill.addColorStop(1, 'rgba(245, 165, 36, 0)');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = '#f5a524';
  ctx.lineWidth = 1.8;
  ctx.stroke(line);
}

function niceCeiling(v: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(v));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= v) return step * magnitude;
  return 10 * magnitude;
}
