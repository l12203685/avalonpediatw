聽者的 τ = 0.0965（只看公開乾淨機率的模型，全部真人）

| 組 | 模型 | 決策點 | 欄位 = 係數 ± 標準誤 | 對數概似 | 擬合度（1 − LL/LL0） |
|---|---|---|---|---|---|
| h_strong | risk | 1319 | pDirty -8.46 ± 0.26 | -4622 | 0.170 |
| h_strong | risk+map | 1319 | pDirty -8.61 ± 0.31；mapClean -0.07 ± 0.08 | -4621 | 0.170 |
| h_strong | risk2 | 1319 | pDirty -3.48 ± 0.50；eReds -3.13 ± 0.29 | -4559 | 0.181 |
| h_strong | full | 1319 | pDirty +1.23 ± 0.57；eReds -2.78 ± 0.29；eig +1.84 ± 0.35；eigVotes -8.78 ± 1.35；signal -0.53 ± 0.03；robust -0.34 ± 0.14；leak +0.55 ± 0.16 | -4392 | 0.211 |
| h_strong | full+copy | 1319 | pDirty +1.30 ± 0.57；eReds -2.80 ± 0.29；eig +1.80 ± 0.35；eigVotes -8.62 ± 1.35；signal -0.52 ± 0.03；robust -0.36 ± 0.14；leak +0.55 ± 0.16；copy +0.54 ± 0.18 | -4387 | 0.212 |
| h_all | risk | 15875 | pDirty -8.10 ± 0.07 | -56193 | 0.164 |
| h_all | risk+map | 15875 | pDirty -8.13 ± 0.08；mapClean -0.01 ± 0.02 | -56193 | 0.164 |
| h_all | risk2 | 15875 | pDirty -3.18 ± 0.14；eReds -3.07 ± 0.08 | -55393 | 0.176 |
| h_all | full | 15875 | pDirty +1.08 ± 0.16；eReds -2.78 ± 0.08；eig +1.76 ± 0.09；eigVotes -6.71 ± 0.37；signal -0.46 ± 0.01；robust -0.26 ± 0.04；leak +0.29 ± 0.04 | -53685 | 0.202 |
| h_all | full+copy | 15875 | pDirty +1.13 ± 0.16；eReds -2.80 ± 0.08；eig +1.71 ± 0.09；eigVotes -6.53 ± 0.37；signal -0.45 ± 0.01；robust -0.30 ± 0.04；leak +0.29 ± 0.04；copy +0.69 ± 0.05 | -53601 | 0.203 |
| h_allA | risk | 7647 | pDirty -7.70 ± 0.10 | -27353 | 0.156 |
| h_allA | risk+map | 7647 | pDirty -7.78 ± 0.12；mapClean -0.04 ± 0.03 | -27353 | 0.156 |
| h_allA | risk2 | 7647 | pDirty -2.74 ± 0.20；eReds -3.10 ± 0.11 | -26955 | 0.169 |
| h_allA | full | 7647 | pDirty +1.24 ± 0.23；eReds -2.85 ± 0.12；eig +1.55 ± 0.13；eigVotes -6.40 ± 0.52；signal -0.44 ± 0.01；robust -0.27 ± 0.06；leak +0.32 ± 0.06 | -26204 | 0.192 |
| h_allA | full+copy | 7647 | pDirty +1.28 ± 0.23；eReds -2.86 ± 0.12；eig +1.51 ± 0.13；eigVotes -6.26 ± 0.52；signal -0.43 ± 0.01；robust -0.30 ± 0.06；leak +0.32 ± 0.06；copy +0.65 ± 0.08 | -26172 | 0.193 |
| h_allB | risk | 7774 | pDirty -8.57 ± 0.11 | -27194 | 0.173 |
| h_allB | risk+map | 7774 | pDirty -8.55 ± 0.13；mapClean +0.01 ± 0.03 | -27194 | 0.173 |
| h_allB | risk2 | 7774 | pDirty -3.71 ± 0.20；eReds -3.03 ± 0.11 | -26822 | 0.184 |
| h_allB | full | 7774 | pDirty +0.95 ± 0.23；eReds -2.72 ± 0.12；eig +1.98 ± 0.14；eigVotes -7.12 ± 0.53；signal -0.49 ± 0.01；robust -0.26 ± 0.06；leak +0.31 ± 0.06 | -25903 | 0.212 |
| h_allB | full+copy | 7774 | pDirty +1.01 ± 0.23；eReds -2.74 ± 0.12；eig +1.92 ± 0.14；eigVotes -6.91 ± 0.53；signal -0.48 ± 0.01；robust -0.29 ± 0.06；leak +0.31 ± 0.06；copy +0.69 ± 0.07 | -25860 | 0.213 |
| h_strong_merlin | risk | 238 | pDirty -5.97 ± 0.34 | -713 | 0.290 |
| h_strong_merlin | risk+map | 238 | pDirty -5.68 ± 0.41；mapClean +0.23 ± 0.19 | -712 | 0.291 |
| h_strong_merlin | risk2 | 238 | pDirty -1.43 ± 0.86；eReds -3.21 ± 0.62 | -696 | 0.308 |
| h_strong_merlin | full | 238 | pDirty -0.19 ± 0.94；eReds -2.79 ± 0.72；eig -1.03 ± 0.70；eigVotes +0.13 ± 2.36；signal -0.39 ± 0.06；robust -0.03 ± 0.20；leak +0.44 ± 0.24 | -666 | 0.337 |
| h_strong_merlin | full+copy | 238 | pDirty -0.16 ± 0.94；eReds -2.81 ± 0.72；eig -1.01 ± 0.70；eigVotes +0.11 ± 2.36；signal -0.38 ± 0.06；robust -0.05 ± 0.20；leak +0.44 ± 0.24；copy +0.75 ± 0.49 | -665 | 0.338 |
| h_all_merlin | risk | 2680 | pDirty -5.64 ± 0.10 | -8305 | 0.270 |
| h_all_merlin | risk+map | 2680 | pDirty -5.27 ± 0.12；mapClean +0.30 ± 0.06 | -8290 | 0.271 |
| h_all_merlin | risk2 | 2680 | pDirty -2.26 ± 0.22；eReds -2.26 ± 0.14 | -8165 | 0.282 |
| h_all_merlin | full | 2680 | pDirty -1.27 ± 0.24；eReds -1.54 ± 0.18；eig -1.42 ± 0.19；eigVotes +1.75 ± 0.65；signal -0.47 ± 0.02；robust +0.11 ± 0.06；leak +0.56 ± 0.07 | -7590 | 0.332 |
| h_all_merlin | full+copy | 2680 | pDirty -1.23 ± 0.24；eReds -1.55 ± 0.18；eig -1.35 ± 0.19；eigVotes +1.63 ± 0.65；signal -0.46 ± 0.02；robust +0.08 ± 0.06；leak +0.54 ± 0.07；copy +0.75 ± 0.13 | -7576 | 0.334 |
| h_all_loyal | risk | 10564 | pDirty -9.08 ± 0.09 | -38284 | 0.144 |
| h_all_loyal | risk+map | 10564 | pDirty -9.84 ± 0.12；mapClean -0.31 ± 0.03 | -38223 | 0.146 |
| h_all_loyal | risk2 | 10564 | pDirty -3.91 ± 0.19；eReds -3.05 ± 0.11 | -37858 | 0.154 |
| h_all_loyal | full | 10564 | pDirty +10.26 ± 0.36；eReds -3.97 ± 0.12；eig +3.75 ± 0.13；eigVotes -12.65 ± 0.55；signal -0.91 ± 0.02；robust -0.81 ± 0.06 | -36495 | 0.184 |
| h_all_loyal | full+copy | 10564 | pDirty +10.24 ± 0.36；eReds -3.99 ± 0.12；eig +3.65 ± 0.13；eigVotes -12.33 ± 0.55；signal -0.90 ± 0.02；robust -0.84 ± 0.06；copy +0.60 ± 0.06 | -36453 | 0.185 |
| h_all_percival | risk | 2631 | pDirty -9.50 ± 0.19 | -9283 | 0.166 |
| h_all_percival | risk+map | 2631 | pDirty -8.86 ± 0.21；mapClean +0.32 ± 0.05 | -9263 | 0.167 |
| h_all_percival | risk2 | 2631 | pDirty -4.76 ± 0.33；eReds -3.20 ± 0.19 | -9136 | 0.179 |
| h_all_percival | full | 2631 | pDirty +0.68 ± 0.41；eReds -3.75 ± 0.22；eig +4.19 ± 0.25；eigVotes -12.18 ± 1.05；signal -0.32 ± 0.02；robust -0.36 ± 0.11 | -8872 | 0.202 |
| h_all_percival | full+copy | 2631 | pDirty +0.72 ± 0.41；eReds -3.76 ± 0.22；eig +4.12 ± 0.25；eigVotes -11.96 ± 1.04；signal -0.31 ± 0.02；robust -0.39 ± 0.11；copy +0.64 ± 0.12 | -8860 | 0.204 |

- 前半擬合 → 後半每個決策點的對數概似（risk）：-3.5027
- 前半擬合 → 後半每個決策點的對數概似（risk+map）：-3.5029
- 前半擬合 → 後半每個決策點的對數概似（risk2）：-3.4546
- 前半擬合 → 後半每個決策點的對數概似（full）：-3.3373
- 引擎權重（weights_strong；風險的單位 = 多一個紅）：w = -0.800、κ = 1.800、α = 1.191、αv = -5.695、β = -0.3431、ρ = 0.218、γ = -0.354
- 引擎權重（weights_all；風險的單位 = 多一個紅）：w = -0.632、κ = 1.632、α = 1.034、αv = -3.934、β = -0.2712、ρ = 0.155、γ = -0.171
