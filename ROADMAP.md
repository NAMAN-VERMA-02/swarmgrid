# Roadmap and known limits

## Known limits
- Success = no robot goes more than 1.5 × (width + height) steps without reaching a goal
  (tightened from 3 ×, where every configuration scored 100%). The README table is still from the
  3 × run until the benchmark is re-run.
- The battery model is optional and off in the benchmarks. With it on, robots queue for bays when
  many run low together, and time spent charging counts toward the starvation gap.
- The deadlock monitor showed no throughput gain in the ablation (see README).
- Some robots still starve for a few hundred steps in one-wide aisles with counterflow (PIBT).
- Orders are one leg (pod → station); pods are not returned to storage.

## Next
- Re-run `npm run bench` (~10 min) on the 1.5 × threshold so the README table updates itself.
- Benchmark rows with the battery on, once the charging rates are tuned.
- One-way aisle rules, or LaCAM on top of PIBT, for the counterflow starvation.
- Run planning in a Web Worker so prioritized planning at 1000 robots doesn't drop frames.
- Two-leg orders (return pods to storage) for a more realistic Kiva model.
- Record `docs/demo.gif`; the README already has the commented-out spot and alt text for it.
- Move planning to a Web Worker before raising the 3D robot cap past 800.
