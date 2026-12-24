# swarmgrid

**[Try to make them crash](https://naman-verma-02.github.io/swarmgrid/).** You drive one red robot into a crowd of
130 warehouse robots (100 on a phone). You have 30 seconds, crates to drop in their way, and no chance.

![The game: the red robot has left a red line across the floor, crosses mark where it drove at somebody, and three robots say "nope", "excuse me" and "whoa"](docs/screenshot.jpg)

Under the game is **lifelong multi-agent path finding**: hundreds of robots fetch shelf pods and carry them to
picking stations, Kiva-style. As soon as a robot finishes an order it gets a new one, so the planner never "solves"
the problem, it keeps it flowing.

- **PIBT** is the real-time default: 500 robots in **3.4 ms per step** (mean, p95 7.6 ms).
  It never collides, but above ~300 robots on the tightest map it starves some robots
  (see [Results](#results)).
- **Windowed prioritized planning** is the baseline, and **windowed CBS** handles small fleets.
- An **order-assignment layer** decides which robot takes which pod, and a **deadlock monitor**
  finds wait-for cycles and breaks them with detours.
- Every step is checked: a vertex or edge conflict throws. Benchmarks ran 1000 steps × 3 seeds
  per row on the MovingAI warehouse maps with zero conflicts.

## The game

Everything runs in your browser; there is no server.

- **How they get away:** the planner sees your move in the same step as everybody else's. It knows where you are going
  as you go there, which a real robot facing a real person would not. It plans you first; the robot in your way gets
  your right of way, moves before you, and pushes the next one along if it has to (PIBT's priority inheritance). If
  nobody can make room, your own robot is held back.
- **The 0 on the floor is a real count.** Every step goes through the same check as the benchmarks: two robots in one
  square, or two swapping places, throws, and the game counts that as a crash and paints the new number. The tests
  play six rounds on both floors with crates falling and have not seen one.
- **They do not touch on the screen either.** When a robot drives into a square another one is just leaving round the
  corner, their middles come within 0.707 squares. So the robots are round and 0.70 wide.
- The words are paint on the floor, and the crowd rolls on the next ones as it drives. Your own route stays as a red
  line, with a cross for every try (at most one a second per robot).
- Mouse, finger, arrow keys or W A S D; click, tap or Space drops a crate; P pauses. The next round has 40 more
  robots, up to 310.
- The game hands out orders first come, first served, because that sends robots right across the middle.
  Nearest-first delivers more (see [Results](#results)) but leaves the middle empty.
- **Without WebGL the same game runs on a 2D canvas**, with pictures of the same robots. If the browser takes 3D away
  in the middle of a round, the round goes on in 2D and returns to 3D when it can. With reduced motion switched on,
  the camera stands still and nothing hops.

## The full simulation

[Open it](https://naman-verma-02.github.io/swarmgrid/lab.html) to compare the three planners on the MovingAI maps, with up to 800 robots.

It has a **3D view** (three.js: one instanced mesh per object type, so 800 robots and ~8k rack cells are a handful of draw calls; orbit, zoom, click a robot and *Follow* it) and the original **2D view** for reading the whole map at once.

- **Clock in:** the page opens as your shift. The camera starts at a picker's eye height while robots bring pods to your station, then cranes up to show the whole floor. Warehouse sound (hum, motor whir that follows how many robots move, a chime per delivery) and calm background music (slow pad chords with sparse music-box notes in a long reverb, toggled by *Music*) are all generated with Web Audio, no audio files.
- **Points of view:** Overview, Picker (stand at a station), Robot (chase camera on one robot), Inspector (walk the catwalk), Visitor (start on the road, pass the loading docks, fly over the roof and in).
- **Look:** screen-space ambient occlusion (N8AO), bloom on the status lights, ACES tone mapping, soft daylight lighting, light film grain, and frosted-glass panels over the scene. Robots are cream with a face screen; their eyes show status (peach driving, mint carrying, lilac detouring) and blink, and their mouths follow a battery level (smile above 60 %, flat, sad below 30 %). With the **Battery** toggle on, that level is simulated: each move drains it more than a wait, a robot below 25 % drops an order it has not lifted (a carried pod is delivered first), drives to a free charging bay on the north edge, charges to full with its eyes pulsing green, and rejoins the order pool. One robot per bay. With the toggle off (the default, and what the benchmarks use) the battery is decoration on a 90 s cycle per robot. A coloured ring on top of each robot (or on its pod's roof) repeats the eye colour so status reads from the far overview. Intel, Mali and Adreno GPUs (detected from the WebGL renderer string) start with AO and bloom off; on any other GPU that falls under about 30 fps the page drops AO, then bloom, then shadows. The three.js code is a separate chunk, loaded after the page and the 2D view are up.

- **Secrets:** five hidden things to click in the 3D world, each with a bit of lore about "The Hive".
- The building shell, road, trucks and catwalk are scenery. The charging bays are the simulation's own bay cells; robots only use them with the Battery toggle on. The 3D view only draws what the planner decides.

## Run it

```bash
npm install
npm run dev        # the game at http://localhost:5173, the full simulation at /lab.html
npm test           # 42 tests, including dense conflict checks for all three solvers
npm run bench      # full benchmark (~10 min); rewrites results/ and the table below
node bench/run.ts --quick   # 1-minute smoke run
```

Needs Node 23.6 or newer (it runs the TypeScript directly, no build step).

**In the full simulation:** drag the robot slider, switch PIBT / Prioritized / CBS, click a robot to follow it
and see its planned route, or pick "Drop a wall" and click aisle cells to wall them off. Robots
reroute on the next step; orders that became unreachable are cancelled. Space pauses, Esc deselects.

## How it works

![swarmgrid pipeline drawn as a 3D night city: TaskManager → Deadlock → Planner → Validator → Sim state → Canvas UI](docs/pipeline.svg)


```mermaid
flowchart LR
    T[TaskManager<br/>order pool, nearest/FIFO assignment,<br/>station load balancing] -->|task goals| D[DeadlockMonitor<br/>stuck detection, wait-for cycles,<br/>detour goals]
    D -->|effective goals| P{Planner}
    P --> PIBT[PIBT<br/>one step, priority inheritance]
    P --> PP[Prioritized<br/>space-time A*, w=8, restarts]
    P --> CBS[CBS<br/>windowed, node budget, PP fallback]
    PIBT & PP & CBS -->|next positions| V[assertValidStep<br/>no vertex / edge conflicts]
    V --> S[(Simulation state)]
    S --> T
    S --> UI[Browser UI<br/>three.js 3D + 2D canvas]
```

Each timestep runs one loop:

1. **Orders** (`src/core/tasks.ts`). Robots at their pickup lift the pod; robots at their station
   deliver it. A pool of open orders (one per robot) is refilled with random pods (each pod in at
   most one order), each sent to the least-loaded picking station. Idle robots are matched to
   orders by **global greedy matching**: all (robot, order) pairs sorted by Manhattan distance,
   closest free pair first. FIFO assignment is kept as the baseline.
2. **Deadlock monitor** (`src/core/deadlock.ts`). A robot is *stuck* when its best distance to
   goal has not improved for 16 steps. Stuck robots form a wait-for graph (each points at whoever
   occupies its best next cell); cycles are deadlocks. Robots in a cycle, or stuck for 32+ steps,
   get a short random detour goal, then resume their order. Detours do not reset a robot's priority.
3. **Planning** (`src/core/pibt.ts`, `prioritized.ts`, `cbs.ts`). All planners share one interface:
   positions + goals in, next positions out. Heuristics come from a BFS distance map per goal cell,
   cached (LRU, capped at 64 MB) so `h(cell)` is one array read.
   - **PIBT**: robots choose their next cell in priority order (priority = steps since last goal).
     If the best cell is occupied by a lower-priority robot, that robot inherits the priority and
     must move first, recursively; if it cannot, the asker backtracks to its next option.
   - **Prioritized**: robots plan one by one with windowed space-time A* (8 steps) against a
     reservation table. A boxed-in robot is promoted to the front and planning restarts (up to 3
     times); if that still fails, everyone waits one step, which is always safe.
   - **CBS**: optimal within the window; branches on the earliest conflict. After 300 high-level
     nodes it hands the step to prioritized planning.
4. **Validation** (`src/core/validate.ts`). The step is rejected with an exception on any vertex
   conflict, swap, teleport or move into a wall. Tests and benchmarks run through this same check.

### Why TypeScript, not Rust→WASM

I wanted 500 robots in real time, and picked the language by measuring instead of guessing.
PIBT steps 500 robots in **3.4 ms** (mean, p95 7.6 ms) on a laptop i3-1215U, and 1000 robots
on the 170×84 map in 4.2 ms: about a quarter of a 16 ms frame. (Timings vary about 2× between
runs on this laptop; an earlier run measured 1.5 ms for the 500-robot case.) WASM would mainly speed up the
prioritized baseline, and it would cost a second toolchain plus a JS↔WASM copy of all positions
every step. One language also means the same code runs in the tests, the benchmark and the browser.

### Edge cases handled

- Dropping a wall can disconnect a pod or a robot. Unreachable orders are cancelled, not planned
  forever; walls on robots and on picking stations are refused with a reason.
- Malformed `.map` files throw with the bad row or header named.
- Prioritized planning's "everyone waits" fallback guarantees a valid step even when planning fails.
- PIBT needs a biconnected graph for its guarantee, and a dead-end pocket isn't one. The tests
  check PIBT only on its real guarantee (every robot reaches its goal at some point) and use the
  windowed planners for the pocket case.

## Results

All numbers below are written by `bench/run.ts` (raw per-run data in `results/bench.json`).
Throughput = completed deliveries per 1000 steps. Success = every robot reached a pickup or a
station at least once every 1.5 × (width + height) steps; a local deadlock or starvation fails it.
"All-wait steps" = share of steps where the planner gave up and held everyone still.

<!-- results:start -->
_Measured 2026-12-12 on 12th Gen Intel(R) Core(TM) i3-1215U · Node v24.13.0 · 1000 steps × 3 seed(s) per row · timing excludes the first 100 steps._

**Scaling on warehouse-10-20-10-2-1 (161×63)**

| Map | Algorithm | Robots | Throughput (deliveries / 1000 steps) | ms / step (mean) | ms / step (p95) | Success | All-wait steps | Deadlock cycles found |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| warehouse-10-20-10-2-1 | PIBT | 50 | 351.3 | 0.45 | 1.11 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | PIBT | 100 | 740.3 | 0.42 | 1.01 | 100% | 0.0% | 5 |
| warehouse-10-20-10-2-1 | PIBT | 200 | 1298.3 | 1.12 | 2.26 | 67% | 0.0% | 15 |
| warehouse-10-20-10-2-1 | PIBT | 300 | 1855.0 | 1.63 | 3.38 | 0% | 0.0% | 69 |
| warehouse-10-20-10-2-1 | PIBT | 400 | 2423.3 | 2.43 | 4.57 | 0% | 0.0% | 143 |
| warehouse-10-20-10-2-1 | PIBT | 500 | 2800.0 | 3.38 | 7.61 | 0% | 0.0% | 268 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 50 | 368.0 | 0.98 | 2.46 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 100 | 759.7 | 1.61 | 3.39 | 100% | 0.0% | 1 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 200 | 1400.3 | 3.03 | 6.31 | 100% | 0.0% | 3 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 300 | 2020.7 | 2.96 | 5.66 | 100% | 3.0% | 15 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 400 | 2251.3 | 5.29 | 10.64 | 0% | 19.3% | 46 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 500 | 1939.3 | 6.01 | 10.32 | 0% | 41.7% | 172 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 5 | 40.3 | 0.17 | 0.31 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 10 | 84.3 | 0.12 | 0.24 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 20 | 150.7 | 0.35 | 0.81 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 30 | 201.3 | 0.65 | 2.42 | 100% | 0.0% | 0 |

**Larger MovingAI warehouses**

| Map | Algorithm | Robots | Throughput (deliveries / 1000 steps) | ms / step (mean) | ms / step (p95) | Success | All-wait steps | Deadlock cycles found |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| warehouse-10-20-10-2-2 | PIBT | 500 | 3683.3 | 1.47 | 2.53 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-2 | PIBT | 1000 | 7070.0 | 4.21 | 6.92 | 100% | 0.0% | 1 |
| warehouse-10-20-10-2-2 | Prioritized (w=8) | 500 | 3895.7 | 4.54 | 7.61 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-2 | Prioritized (w=8) | 1000 | 7789.7 | 11.43 | 19.47 | 100% | 0.1% | 0 |
| warehouse-20-40-10-2-1 | PIBT | 500 | 1850.3 | 1.77 | 3.59 | 100% | 0.0% | 25 |
| warehouse-20-40-10-2-1 | PIBT | 1000 | 3275.7 | 5.09 | 10.17 | 100% | 0.0% | 226 |
| warehouse-20-40-10-2-1 | Prioritized (w=8) | 500 | 1980.3 | 4.96 | 8.90 | 100% | 0.3% | 4 |
| warehouse-20-40-10-2-1 | Prioritized (w=8) | 1000 | 2751.3 | 31.03 | 85.34 | 33% | 26.8% | 109 |

**Ablations at 300 robots on warehouse-10-20-10-2-1**

| Algorithm | Variant | Throughput | Longest gap (steps) | Success |
|---|---|---:|---:|---:|
| PIBT | nearest assignment + recovery (default) | 1855.0 | 453 | 0% |
| PIBT | FIFO assignment | 1227.7 | 495 | 0% |
| PIBT | no deadlock recovery | 1866.7 | 405 | 0% |
| Prioritized (w=8) | nearest assignment + recovery (default) | 2020.7 | 293 | 100% |
| Prioritized (w=8) | FIFO assignment | 1383.7 | 315 | 100% |
| Prioritized (w=8) | no deadlock recovery | 2021.0 | 271 | 100% |
<!-- results:end -->

### What the numbers say

- **PIBT keeps throughput rising, but starves robots when the floor is tight.** On the 161×63 map
  PIBT's throughput climbs all the way to 500 robots (2800 deliveries per 1000 steps), yet from
  300 robots up it fails the success bar in every seed: some robot goes longer than
  1.5 × (width + height) = 336 steps without reaching a pickup or station (453 steps at 300).
  These are robots shoved back out of one-wide aisles by oncoming traffic. PIBT only promises
  that each robot reaches its goal *eventually*, and here "eventually" is too long.
- **Prioritized planning is fairer up to 300 robots, then collapses.** It is slightly ahead on
  throughput up to 300 robots (2021 vs 1855) and passes the bar there. At 400 robots it gives up
  on 19% of steps and at 500 on 42%, where both its throughput (1939 vs 2800) and its success
  fall. On the roomier 170×84 map it stays ahead even at 1000 robots, at 11.4 ms per step against
  PIBT's 4.2 ms. On the 20-40 map at 1000 robots it gives up on 27% of steps, fails 2 of 3 seeds
  and hits 85 ms p95, which is past real time.
- **Assignment matters as much as the planner.** Nearest-first matching instead of FIFO raises
  throughput by 51% for PIBT (1855 vs 1228) and 46% for prioritized planning.
- **The deadlock monitor does not raise throughput here.** With and without it, results are within
  noise (1855 vs 1867, and 2021 vs 2021). PIBT's priority inheritance already resolves most jams,
  and in prioritized planning, restarts with promotion do the same. The cycles it reports are
  mostly queues at busy stations that clear on their own. I kept it because it makes jams visible in the
  UI (detouring robots turn violet), but I'm not claiming a gain the data doesn't show.
- **The success bar now means something.** Under the old 3 × bar every row passed. At 1.5 × the
  PIBT starvation above shows up, and the obvious next step is a fix for it, such as LaCAM
  on top of PIBT, or an aging term that guarantees a robot's turn after N steps.
- CBS is exact but only practical for small fleets; its numbers are for scale, not comparison.

Prior work and how this repo relates to it: [docs/prior-art.md](docs/prior-art.md).

## Project layout

```
src/core/   grid, distance cache, PIBT, prioritized, CBS, tasks, deadlock monitor, validator, sim
bench/      benchmark script (writes results/ and the README table)
test/       node:test suites
web/game/   the game (index.html): rules.ts (no screen code), paint.ts (words on the floor), motion.ts, view3d.ts + models.ts, view2d.ts
            sprites.webp is photographed from models.ts by bake.html; run it again after changing a model
web/        the full simulation (lab.html): main.ts (controls), render3d.ts (three.js floor, split into world3d, robots3d, camera3d, post3d), render.ts (2D canvas), chart.ts
maps/       MovingAI warehouse maps (Stern et al., SoCS 2019), unmodified
```

## Limits

- Orders have one leg (pickup → station); pods are not returned to storage.
- Assignment uses Manhattan distance, not true path distance, to keep matching cheap.
- Planning runs on the browser's main thread; past ~1000 robots on the largest map, prioritized
  planning will drop frames. A Web Worker is the fix.
- Benchmarks are from one laptop CPU; absolute ms will differ on other machines.

Maps: MovingAI MAPF benchmark, https://movingai.com/benchmarks/mapf/index.html, from R. Stern et al.,
"Multi-Agent Pathfinding: Definitions, Variants, and Benchmarks," SoCS 2019.

## License

[MIT](LICENSE). The maps in `maps/` come from the MovingAI benchmark, see [maps/README.md](maps/README.md).
