_Measured 2026-12-09 on 12th Gen Intel(R) Core(TM) i3-1215U · Node v24.13.0 · 300 steps × 1 seed(s) per row._

**Scaling on warehouse-10-20-10-2-1 (161×63)**

| Map | Algorithm | Robots | Throughput (deliveries / 1000 steps) | ms / step (mean) | ms / step (p95) | Success | All-wait steps | Deadlock cycles found |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| warehouse-10-20-10-2-1 | PIBT | 100 | 800.0 | 1.04 | 1.13 | 100% | 0.0% | 7 |
| warehouse-10-20-10-2-1 | PIBT | 500 | 2863.3 | 6.87 | 28.45 | 100% | 0.0% | 84 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 100 | 776.7 | 2.11 | 5.24 | 100% | 0.0% | 1 |
| warehouse-10-20-10-2-1 | Prioritized (w=8) | 500 | 2073.3 | 15.15 | 50.26 | 100% | 38.7% | 48 |
| warehouse-10-20-10-2-1 | CBS (w=8) | 10 | 90.0 | 0.28 | 0.47 | 100% | 0.0% | 0 |

**Ablations at 300 robots on warehouse-10-20-10-2-1**

| Algorithm | Variant | Throughput | Longest gap (steps) | Success |
|---|---|---:|---:|---:|
| PIBT | FIFO assignment | 1103.3 | 300 | 100% |
| PIBT | no deadlock recovery | 1893.3 | 295 | 100% |
| Prioritized (w=8) | FIFO assignment | 1203.3 | 258 | 100% |
| Prioritized (w=8) | no deadlock recovery | 2160.0 | 190 | 100% |
