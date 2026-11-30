# scxa-nginx-cache

Nginx reverse-proxy cache for Single Cell Expression Atlas (SCXA). Runs on Kubernetes
and proxies to Tomcat on a VM (`wp-p1m2-99:8080` by default).

Uses the same image as GXA:

`dockerhub.ebi.ac.uk/ebi-gene-expression/atlas-web-bulk/nginx-cache-purge:1.29.5`

## Target cluster

[**hh-wp-webadmin-115**](https://embl.service-now.com/now/cmdb-workspace/record/u_cmdb_ci_kubernetes_cluster/f131caa9c37d47507335fd2a05013122) (Harlow). Deploy into namespace `scxa`.

## Deploy

```bash
# kube context for hh-wp-webadmin-115
kubectl create namespace scxa --dry-run=client -o yaml | kubectl apply -f -

helm upgrade --install scxa-nginx-cache ./charts/scxa-nginx-cache \
  -n scxa --kube-context fg-115 \
  -f charts/scxa-nginx-cache/.secrets-115.yaml \
  --set 'imagePullSecrets[0].name=gxa-registry'
```

`.secrets-115.yaml` is gitignored (`**/.secrets-*.yaml`). Create it with:

```yaml
cache:
  purge:
    opsAuth:
      password: "YOUR_PURGE_PASSWORD"
```

A `gxa-registry` dockerconfigjson Secret must exist in namespace `scxa` (copy from another env if needed). Upstream is the FQDN `wp-p1m2-99.ebi.ac.uk:8080`; direct TCP to `:8080` is blocked from the cluster, so a **socat sidecar** (`alpine/socat:1.8.0.0`, hardcoded in the Deployment) CONNECTs through `hh-wwwcache:3128` and nginx `proxy_pass`es to `127.0.0.1:18080`.

## Architecture

### Components

```mermaid
flowchart LR
  client["Client / VTM"]
  subgraph cluster["hh-wp-webadmin-115 · ns scxa"]
    svc["Service NodePort<br/>scxa-nginx-cache"]
    subgraph pod["Pod scxa-nginx-cache"]
      nginx["nginx :8081<br/>proxy cache"]
      socat["socat sidecar<br/>:18080"]
      nginx -->|"proxy_pass<br/>127.0.0.1:18080"| socat
    end
    svc --> nginx
  end
  squid["hh-wwwcache<br/>:3128"]
  tomcat["wp-p1m2-99<br/>Tomcat :8080"]
  client --> svc
  socat -->|"CONNECT"| squid
  squid --> tomcat
```

### Request sequence

```mermaid
sequenceDiagram
  participant C as Client / VTM
  participant N as nginx :8081
  participant S as socat :18080
  participant P as hh-wwwcache :3128
  participant T as Tomcat :8080

  C->>N: GET /gxa/sc/... (Host: www or wwwdev)
  alt cache HIT
    N-->>C: 200 + X-Cache-Status: HIT
  else cache MISS / health / admin
    N->>S: HTTP to 127.0.0.1:18080
    S->>P: CONNECT wp-p1m2-99.ebi.ac.uk:8080
    P-->>S: 200 Connection established
    S->>T: GET /gxa/sc/...
    T-->>S: response
    S-->>N: response
    N-->>C: response (+ cache store when eligible)
  end
```

Kubelet readiness/liveness probes hit nginx `/gxa/sc/json/health` on the same path (MISS / `proxy_cache off`), so they exercise the full tunnel to Tomcat.

## Proxy ConfigMap

Defaults use `hh-wwwcache.ebi.ac.uk:3128`. nginx does **not** honour `HTTP_PROXY`
for `proxy_pass`; the sidecar provides the tunnel. Env vars from ConfigMap
`ebi-proxy` are still injected for other clients in the pod.

- `proxy.createConfigMap: true` (default) — chart creates the ConfigMap.
- `proxy.createConfigMap: false` — use an existing ConfigMap in the namespace
  (avoids ownership conflicts if another release already manages `ebi-proxy`).

## OpenBao

Purge credentials live at `kv/data/scxa/public/ops/nginx-cache-purge` (fields
`username`, `password`). Catalog entry is in `charts/openbao/acl/catalog.fg.yaml`.
Seeding: put the password in gitignored `.secrets-115.yaml` (or `.secrets-public.yaml`)
and run `task openbao:apply-acl`.

```bash
bao kv get -mount=kv -format yaml scxa/public/ops/nginx-cache-purge
```

## Cache purge

Authenticated PURGE under `/gxa/sc/_ops/cache/` (Basic auth, user `cacheops`):

```bash
curl -u cacheops:$PASS -X PURGE \
  "https://www.ebi.ac.uk/gxa/sc/_ops/cache/purge/gxa/sc/json/experiments"
```

## Traffic Manager cutover

After the Service is healthy on its NodePort:

1. Point pools `tc-fg-gxa_sc` (www / `pg-www-lb1`) and `tc-fg-gxa-sc` (wwwdev / `www-lb5`)
   at K8s discovery:
   `-s scxa-nginx-cache -c hh-wp-webadmin-115-vtm-user -n scxa`
2. Apply Terraform only after smoke tests pass (health + MISS/HIT).
3. Confirm live `/gxa/sc` on wwwdev and www.

Do **not** apply VTM changes before the pod is Ready and health through the NodePort works.
