# Initial M5 Max calibration

On 12 December 2026, three paired repetitions of the same revision completed
for each workload on the 40-core GPU M5 Max with 128 GiB unified memory.
The run used Chromium 160.0.8195.19, macOS 27.2 and the Metal renderer.
All 30 captures passed workload validation. Each captured 300 warmed frames.
The local tag `perf-initial-calibration` identifies the measured snapshot.
Checkpoint `1e7483d` has the identical Git tree.

| Workload | Median run p95 interval | Median run p99 interval | Median run GPU time | Median paired p95 delta |
|---|---:|---:|---:|---:|
| Team office, High | 9.65 ms | 10.20 ms | 6.56 ms | +0.10 ms |
| Team office, Balanced | 9.85 ms | 10.20 ms | 3.70 ms | +0.10 ms |
| Stairs, High | 9.95 ms | 17.00 ms | 6.09 ms | −0.10 ms |
| Boardroom destruction, High | 9.70 ms | 10.25 ms | 6.57 ms | −0.20 ms |
| Team office, adaptive High | 9.70 ms | 10.15 ms | 6.49 ms | 0.00 ms |

The office High view used a median of 300 draw calls and 305,947 triangles.
The stair replay used around 1,158 calls and 1.15 million triangles. It also
had the largest p99 interval. No measured frame exceeded 50 ms. These values
describe the recorded solo workloads at 1080p on this machine. Additional
days of calibration are needed before choosing blocking CI thresholds.

[Compressed per-frame JSON](m5-max-calibration.json.gz) contains the original
samples, revision identities, GPU attribution and run metadata.
