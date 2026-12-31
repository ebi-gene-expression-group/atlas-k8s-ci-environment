# SCXA k6 load script

[`scxa-experiments.js`](scxa-experiments.js) walks Single Cell Expression Atlas experiments and warms the nginx cache in front of them.

## What it does

1. Checks `/json/health` (`solr` and `db` must be `UP`).
2. Loads accessions from `/json/experiments` (largest `numberOfAssays` first), or from `ACCESSIONS`.
3. Loads species from `/json/suggestions/species` (`allSpecies`).
4. For each accession, hits four experiment URLs, then searches up to 20 marker genes from the heatmap response.

Per accession (`area: experiment`):

| URL | `name` tag |
| --- | --- |
| `/experiments/{accession}` | `experiment-page` |
| `/json/cell-plots/{accession}/expression/?plotMethod=UMAP&accessKey=&n_neighbors=15` | `cell-plot-expression` |
| `/json/cell-plots/{accession}/clusters/metadata/inferred%20cell%20type%20-%20ontology%20labels?plotMethod=UMAP&accessKey=&n_neighbors=15` | `cell-plot-metadata` |
| `/json/experiments/{accession}/marker-genes-heatmap/cell-types?cellGroupType=inferred+cell+type+-+ontology+labels` | `marker-genes-heatmap` |

Per top marker gene (`area: search`), using the 20 distinct `geneName` values with the highest `value` in the heatmap array:

| URL | `name` tag |
| --- | --- |
| `/json/search?symbol={gene}` | `json-search` |
| `/json/search?symbol={gene}&species={species}` once per species | `json-search-species` |
| `/search?q={gene}` | `search-page` |

Custom counters track `X-Cache-Status`: `cache_hits`, `cache_misses`, `cache_other`.

## Run

From the repo root, with [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) installed (`brew install k6`):

```bash
k6 run scripts/k6/scxa-experiments.js
```

Small smoke run:

```bash
LIMIT=2 VUS=1 k6 run scripts/k6/scxa-experiments.js
```

Live web dashboard (default `http://127.0.0.1:5665`):

```bash
K6_WEB_DASHBOARD=true k6 run scripts/k6/scxa-experiments.js
```

End-of-run summary split by URL name / tags:

```bash
k6 run --summary-mode=full scripts/k6/scxa-experiments.js
```

Trend metrics (`http_req_duration` and friends) include `avg`, `min`, `med`, `p(50)`, `p(75)`, `p(90)`, `p(95)`, and `max`. `med` and `p(50)` are the same percentile.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `https://www.ebi.ac.uk/gxa/sc` | Host and context path, no trailing slash. Use `https://wwwdev.ebi.ac.uk/gxa/sc` for wwwdev. |
| `VUS` | `4` | Concurrent virtual users; each has one request in flight. |
| `LIMIT` | `0` | Stop after N experiments (`0` = all). |
| `SHUFFLE` | unset | `1` = random order after `LIMIT`. |
| `THINK` | `0` | Seconds to sleep between a user's requests. |
| `TIMEOUT` | `180s` | Per-request timeout. |
| `MAX_DURATION` | `4h` | Scenario time limit. |
| `ACCESSIONS` | unset | Comma-separated accessions; skips the catalogue. |
| `USER_AGENT` | `k6-scxa-experiments` | Shared by every VU (not part of the cache key). |
| `SUMMARY_TREND_STATS` | `avg,min,med,p(50),p(75),p(90),p(95),max` | Trend stats printed for duration metrics. `med` and `p(50)` are the same percentile. |

## Tags

Each hit sets:

- `name` — endpoint role (tables above)
- `area` — `experiment` or `search`

Setup calls (`health`, `experiments-list`, `species`) only set `name`.

Filter or split by `area` in the web dashboard, or inspect tagged metrics with `--summary-mode=full`.

## Notes

- Progress percentage is finished VU iterations, not experiments. With one long iteration per VU it stays near 0% until a VU finishes its share.
- Concurrent VUs can miss the same URL twice when both start before the first response is cached. The SCXA nginx chart does not enable `proxy_cache_lock`.
- JSON search can take tens of seconds per gene; with 20 genes and ~20 species that dominates the run.
