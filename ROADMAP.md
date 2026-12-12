# Roadmap and known limits

## Known limits
- Success = no robot goes more than 3 × (width + height) steps without reaching a goal. Every
  configuration scores 100%, so this bar is too loose; 1.5× is the next thing to try.
- The deadlock monitor showed no throughput gain in the ablation (see README).
- Some robots still starve for a few hundred steps in one-wide aisles with counterflow (PIBT).
- Orders are one leg (pod → station); pods are not returned to storage.

## Next
- Tighter success threshold, then re-run `npm run bench` (~10 min) so the README updates itself.
- One-way aisle rules, or LaCAM on top of PIBT, for the counterflow starvation.
- Run planning in a Web Worker so prioritized planning at 1000 robots doesn't drop frames.
- Two-leg orders (return pods to storage) for a more realistic Kiva model.
- Add a GIF of the 3D view to the README.
- Move planning to a Web Worker before raising the 3D robot cap past 800.
