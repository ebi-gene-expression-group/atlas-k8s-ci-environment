// Hit every Single Cell Expression Atlas experiment once:
// the HTML page, the UMAP expression plot, the ontology-label cluster plot,
// and the cell-type marker-gene heatmap. From that heatmap, search the 20
// geneName values with the highest value: JSON search, JSON search per species,
// and the HTML search page.
//
//   k6 run scripts/k6/scxa-experiments.js
//
//   BASE_URL=https://wwwdev.ebi.ac.uk/gxa/sc k6 run scripts/k6/scxa-experiments.js
//   LIMIT=5 VUS=2 k6 run scripts/k6/scxa-experiments.js
//   ACCESSIONS=E-MTAB-9954,E-ANND-1 k6 run scripts/k6/scxa-experiments.js
//
// BASE_URL   catalogue host, no trailing slash (default: public www)
// VUS        concurrent virtual users; each user has one request in flight
// LIMIT      stop after N experiments (0 = all). Largest numberOfAssays first.
// SHUFFLE    1 = random order after LIMIT
// THINK      seconds to sleep between a user's requests
// TIMEOUT    per-request timeout (default 180s)
// ACCESSIONS comma-separated accessions; skips the catalogue when set
// SUMMARY_TREND_STATS comma-separated trend stats for the end summary

import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'https://www.ebi.ac.uk/gxa/sc').replace(/\/$/, '');
const VUS = Math.max(1, Number(__ENV.VUS || 4));
const LIMIT = Number(__ENV.LIMIT || 0);
const THINK = Number(__ENV.THINK || 0);
const SHUFFLE = __ENV.SHUFFLE === '1';
const TIMEOUT = __ENV.TIMEOUT || '180s';
const USER_AGENT = __ENV.USER_AGENT || 'k6-scxa-experiments';
const SUMMARY_TREND_STATS = (__ENV.SUMMARY_TREND_STATS
  || 'avg,med,p(50),p(90),p(95),max')
  .split(',')
  .map((stat) => stat.trim())
  .filter(Boolean);
const PLOT_QUERY = 'plotMethod=UMAP&accessKey=&n_neighbors=15';
const ONTOLOGY_LABELS = 'inferred%20cell%20type%20-%20ontology%20labels';
const MARKER_GENE_QUERY = 'cellGroupType=inferred+cell+type+-+ontology+labels';
const TOP_GENES = 40;

const cacheHits = new Counter('cache_hits');
const cacheMisses = new Counter('cache_misses');
const cacheOther = new Counter('cache_other');

export const options = {
  scenarios: {
    experiments: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: __ENV.MAX_DURATION || '4h',
    },
  },
  thresholds: {
    checks: ['rate>0.95'],
    http_req_failed: ['rate<0.05'],
  },
  summaryTrendStats: SUMMARY_TREND_STATS,
  userAgent: USER_AGENT,
};

function headers() {
  return { 'User-Agent': USER_AGENT };
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const swap = items[i];
    items[i] = items[j];
    items[j] = swap;
  }
  return items;
}

export function setup() {
  const health = http.get(`${BASE_URL}/json/health`, {
    headers: headers(),
    timeout: '30s',
    tags: { name: 'health' },
  });
  const ready = health.status === 200 && health.json('solr') === 'UP' && health.json('db') === 'UP';
  if (!ready) {
    throw new Error(`health not ready (${health.status}): ${health.body}`);
  }

  let accessions = [];
  if (__ENV.ACCESSIONS) {
    accessions = __ENV.ACCESSIONS.split(',').map((accession) => accession.trim()).filter(Boolean);
  } else {
    const list = http.get(`${BASE_URL}/json/experiments`, {
      headers: headers(),
      timeout: TIMEOUT,
      tags: { name: 'experiments-list' },
    });
    if (list.status !== 200) {
      throw new Error(`experiment list failed (${list.status}): ${String(list.body).slice(0, 200)}`);
    }
    const experiments = list.json('experiments') || [];
    experiments.sort((a, b) => (b.numberOfAssays || 0) - (a.numberOfAssays || 0));
    accessions = experiments.map((experiment) => experiment.experimentAccession);
  }

  if (LIMIT > 0) {
    accessions = accessions.slice(0, LIMIT);
  }
  if (__ENV.SHUFFLE === '1') {
    shuffle(accessions);
  }
  if (accessions.length === 0) {
    throw new Error(`no experiment accessions from ${BASE_URL}/json/experiments`);
  }

  const speciesResponse = http.get(`${BASE_URL}/json/suggestions/species`, {
    headers: headers(),
    timeout: '30s',
    tags: { name: 'species' },
  });
  if (speciesResponse.status !== 200) {
    throw new Error(`species list failed (${speciesResponse.status}): ${String(speciesResponse.body).slice(0, 200)}`);
  }
  const species = speciesResponse.json('allSpecies') || speciesResponse.json('topSpecies') || [];
  if (!Array.isArray(species) || species.length === 0) {
    throw new Error(`no species in ${BASE_URL}/json/suggestions/species`);
  }

  console.log(
    `Hitting ${accessions.length} experiment(s) on ${BASE_URL} with ${VUS} VU(s); `
    + `up to ${TOP_GENES} marker genes each, searched across ${species.length} species`,
  );
  return { accessions, species };
}

function plusEncode(value) {
  return encodeURIComponent(value).replace(/%20/g, '+');
}

function topGeneNames(body) {
  let rows;
  try {
    rows = JSON.parse(body);
  } catch (error) {
    return [];
  }
  if (!Array.isArray(rows)) return [];

  const best = new Map();
  rows.forEach((row) => {
    const name = row && row.geneName;
    const value = Number(row && row.value);
    if (!name || !Number.isFinite(value)) return;
    const previous = best.get(name);
    if (previous === undefined || value > previous) best.set(name, value);
  });

  return Array.from(best.entries())
    .sort((left, right) => right[1] - left[1])
    .slice(0, TOP_GENES)
    .map(([name]) => name);
}

function searchUrls(gene, species) {
  const symbol = plusEncode(gene);
  const urls = [
    [`${BASE_URL}/json/search?symbol=${symbol}`, 'json-search', 'search'],
  ];
  species.forEach((name) => {
    urls.push([
      `${BASE_URL}/json/search?symbol=${symbol}&species=${plusEncode(name)}`,
      'json-search-species',
      'search',
    ]);
  });
  urls.push([`${BASE_URL}/search?q=${symbol}`, 'search-page', 'search']);
  return urls;
}

function urlsFor(accession) {
  const encoded = encodeURIComponent(accession);
  return [
    [`${BASE_URL}/experiments/${encoded}`, 'experiment-page', 'experiment'],
    [`${BASE_URL}/json/cell-plots/${encoded}/expression/?${PLOT_QUERY}`, 'cell-plot-expression', 'experiment'],
    [`${BASE_URL}/json/cell-plots/${encoded}/clusters/metadata/${ONTOLOGY_LABELS}?${PLOT_QUERY}`, 'cell-plot-metadata', 'experiment'],
    [`${BASE_URL}/json/experiments/${encoded}/marker-genes-heatmap/cell-types?${MARKER_GENE_QUERY}`, 'marker-genes-heatmap', 'experiment'],
  ];
}

function hit(url, name, area, keepBody) {
  const res = http.get(url, {
    headers: headers(),
    timeout: TIMEOUT,
    tags: { name, area },
    responseType: keepBody ? 'text' : 'none',
  });
  const status = (res.headers && (res.headers['X-Cache-Status'] || res.headers['x-cache-status'])) || 'NONE';
  if (status === 'HIT') cacheHits.add(1);
  else if (status === 'MISS') cacheMisses.add(1);
  else cacheOther.add(1);
  check(res, { [`${name} 200`]: (r) => r.status === 200 });
  return res;
}

export default function (data) {
  const accessions = data.accessions;
  const species = data.species;
  const vu = exec.vu.idInTest;
  let requests = 0;

  function next(url, name, area, keepBody) {
    if (requests > 0 && THINK > 0) sleep(THINK);
    requests += 1;
    return hit(url, name, area, keepBody);
  }

  for (let i = vu - 1; i < accessions.length; i += VUS) {
    urlsFor(accessions[i]).forEach(([url, name, area]) => {
      const keepBody = name === 'marker-genes-heatmap';
      const res = next(url, name, area, keepBody);
      if (!keepBody || res.status !== 200) return;
      topGeneNames(res.body).forEach((gene) => {
        searchUrls(gene, species).forEach(([searchUrl, searchName, searchArea]) => {
          next(searchUrl, searchName, searchArea);
        });
      });
    });
  }
}
