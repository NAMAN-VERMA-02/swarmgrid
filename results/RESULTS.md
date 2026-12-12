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
