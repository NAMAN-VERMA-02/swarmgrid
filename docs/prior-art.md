# Prior art

swarmgrid re-implements known algorithms; none of the planners are new. What it adds is a
small, readable, browser-runnable version with a deadlock monitor and measured ablations.

| Work | What it is | How swarmgrid relates |
|---|---|---|
| Okumura et al., *Priority Inheritance with Backtracking for Iterative Multi-agent Path Finding*, AIJ 2022 (IJCAI 2019) | PIBT, the one-step planner | `src/core/pibt.ts` follows the paper's recursion; the C++ reference implementation (`Kei18/pibt2`) is much faster |
| Okumura, *LaCAM*, AAAI 2023 | PIBT inside a complete search | not implemented: the obvious next step for one-shot completeness |
| Li et al., *Lifelong MAPF in Large-Scale Warehouses* (RHCR), AAAI 2021 | windowed planning, replan every h steps | the windowed A* and the "ignore conflicts past the window" rule come from here; RHCR's C++ code is the serious baseline |
| Silver, *Cooperative Pathfinding*, AIIDE 2005 | prioritized planning with a reservation table (WHCA*) | `src/core/prioritized.ts` is this, with restarts |
| Sharon et al., *Conflict-Based Search*, AIJ 2015 | optimal two-level search | `src/core/cbs.ts` is a windowed version for small fleets |
| Stern et al., *MAPF: Definitions, Variants, and Benchmarks*, SoCS 2019 | the MovingAI MAPF benchmark | the three warehouse maps in `maps/` are from it, unmodified |
| League of Robot Runners (2023 competition) | lifelong MAPF with task assignment at scale | same problem framing; its maps and scoring are not used here |
| Ma et al., *Lifelong MAPF for Online Pickup and Delivery*, AAMAS 2017 | task assignment + MAPF | the pickup→station order model is a simplified version |

Numbers in this repo are not comparable to the papers above: different machine, language,
task model (one leg pickup→station) and step budget.
