# Handover: swarmgrid

State on 2026-12-10: local only, not pushed, no GitHub repo. Branch `main`.

## Done
- Solvers: PIBT, windowed prioritized planning (restarts + safe all-wait fallback), windowed CBS
  (node budget, falls back to prioritized planning).
- Order assignment (nearest-first greedy matching vs FIFO), station load balancing,
  deadlock monitor (stuck detection, wait-for cycles, detours).
- Per-step validator; 22 tests pass (`npm test`).
- Full benchmark on three MovingAI warehouse maps: `results/bench.json`, `results/RESULTS.md`,
  copied into the README by `bench/run.ts`.
- UI (`npm run dev`): canvas floor, interpolated motion, trails, click-to-inspect with planned
  route, robot/speed sliders, algorithm and assignment switches, drop-obstacle tool, live
  throughput chart. Checked in the browser pane at 1440×860 and 375×812.

## Decisions made without Naman (review these)
- TypeScript over Rust→WASM, justified by the measured 1.48 ms/step at 500 robots.
- Orders are one leg (pod → station). Throughput = deliveries per 1000 steps.
- Success = no robot goes more than 3 × (width + height) steps without reaching a goal. Every
  configuration scored 100%, so this bar is probably too loose; consider 1.5×.
- PRODUCT.md was written from the brief alone (no design interview).
- The README states that the deadlock monitor showed no throughput gain. That is what the
  ablation measured; I did not tune it to look better.

## Left to do
- Tighter success threshold, then re-run `npm run bench` (~10 min) so the README updates itself.
- Some robots still starve for a few hundred steps in one-wide aisles with counterflow (PIBT).
  Ideas: one-way aisle rules, or LaCAM on top of PIBT.
- Run planning in a Web Worker so prioritized planning at 1000 robots doesn't drop frames.
- Return pods to storage (two-leg orders) for a more realistic Kiva model.
- Before going public: re-run the benchmark on the machine you'll quote, and add a GIF.
