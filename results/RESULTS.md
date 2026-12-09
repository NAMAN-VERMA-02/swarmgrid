_Measured 2026-12-09 on 12th Gen Intel(R) Core(TM) i3-1215U · Node v24.13.0 · 1000 steps × 3 seed(s) per row · timing excludes the first 100 steps._

**Scaling on warehouse-10-20-10-2-1 (161×63)**

| Map | Algorithm | Robots | Throughput (deliveries / 1000 steps) | ms / step (mean) | ms / step (p95) | Success | All-wait steps | Deadlock cycles found |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| warehouse-10-20-10-2-1 | PIBT | 50 | 351.3 | 0.27 | 0.70 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | PIBT | 100 | 740.3 | 0.39 | 0.91 | 100% | 0.0% | 5 |
| warehouse-10-20-10-2-1 | PIBT | 200 | 1298.3 | 0.71 | 1.61 | 100% | 0.0% | 15 |
| warehouse-10-20-10-2-1 | PIBT | 300 | 1855.0 | 1.00 | 2.11 | 100% | 0.0% | 69 |
| warehouse-10-20-10-2-1 | PIBT | 400 | 2423.3 | 1.38 | 2.63 | 100% | 0.0% | 143 |
| warehouse-10-20-10-2-1 | PIBT | 500 | 2800.0 | 1.48 | 2.88 | 100% | 0.0% | 268 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 50 | 368.0 | 0.36 | 0.76 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 100 | 759.7 | 0.86 | 1.56 | 100% | 0.0% | 1 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 200 | 1400.3 | 2.11 | 3.94 | 100% | 0.0% | 3 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 300 | 2020.7 | 3.51 | 6.62 | 100% | 3.0% | 15 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 400 | 2251.3 | 5.59 | 9.97 | 100% | 19.3% | 46 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 500 | 1939.3 | 4.67 | 7.93 | 100% | 41.7% | 172 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 5 | 40.3 | 0.07 | 0.14 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 10 | 84.3 | 0.06 | 0.13 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 20 | 150.7 | 0.17 | 0.40 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 30 | 201.3 | 0.35 | 1.34 | 100% | 0.0% | 0 |

**Larger MovingAI warehouses**

| Map | Algorithm | Robots | Throughput (deliveries / 1000 steps) | ms / step (mean) | ms / step (p95) | Success | All-wait steps | Deadlock cycles found |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| warehouse-10-20-10-2-2 | PIBT | 500 | 3683.3 | 0.82 | 1.36 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-2 | PIBT | 1000 | 7070.0 | 2.84 | 4.88 | 100% | 0.0% | 1 |
| warehouse-10-20-10-2-2 | Prioritized (w=8) | 500 | 3895.7 | 3.84 | 5.77 | 100% | 0.0% | 0 |
| warehouse-10-20-10-2-2 | Prioritized (w=8) | 1000 | 7789.7 | 14.41 | 28.41 | 100% | 0.1% | 0 |
| warehouse-20-40-10-2-1 | PIBT | 500 | 1850.3 | 3.01 | 6.32 | 100% | 0.0% | 25 |
| warehouse-20-40-10-2-1 | PIBT | 1000 | 3275.7 | 5.60 | 10.83 | 100% | 0.0% | 226 |
| warehouse-20-40-10-2-1 | Prioritized (w=8) | 500 | 1980.3 | 3.43 | 6.76 | 100% | 0.3% | 4 |
| warehouse-20-40-10-2-1 | Prioritized (w=8) | 1000 | 2751.3 | 11.30 | 20.78 | 100% | 26.8% | 109 |

**Ablations at 300 robots on warehouse-10-20-10-2-1**

| Algorithm | Variant | Throughput | Longest gap (steps) | Success |
|---|---|---:|---:|---:|
| PIBT | nearest assignment + recovery (default) | 1855.0 | 453 | 100% |
| PIBT | FIFO assignment | 1227.7 | 495 | 100% |
| PIBT | no deadlock recovery | 1866.7 | 405 | 100% |
| Prioritized (w=8) | nearest assignment + recovery (default) | 2020.7 | 293 | 100% |
| Prioritized (w=8) | FIFO assignment | 1383.7 | 315 | 100% |
| Prioritized (w=8) | no deadlock recovery | 2021.0 | 271 | 100% |
