# GXA monitoring (Grafana logs dashboard and alert)

This describes how the GXA error dashboard and Slack alert were created on the **fg-public** Grafana (`hh-wp-webadmin-35`). The dashboard and alert live in Grafana. They are not stored in this repository.

Related Jira work: [FG-776](https://embl.atlassian.net/browse/FG-776) (epic), [FG-777](https://embl.atlassian.net/browse/FG-777) (Elasticsearch datasource), [FG-778](https://embl.atlassian.net/browse/FG-778) (alert).

## Live objects

| Object | Location |
| --- | --- |
| Grafana | [https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk) (version 10.1.5) |
| Folder | [GXA](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/dashboards/f/fc72eec4-3445-4b0e-b98c-908e2481d9f4/gxa) |
| Dashboard | [GXA Dashboard elastic](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/d/a43d178c-cdf2-4535-b0e6-1e847367e873/gxa-dashboard-elastic) |
| Alert rule | [GXA public new errors](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/alerting/grafana/dac7006a-e84d-4c1e-b570-93400dd7fda6/view) |
| Contact point | `gxa errors slack` |
| Notification policy | child route `service = gxa` → `gxa errors slack` |
| Kibana | [hh-wp-webadmin-35 logs](https://hh-logs.wp-k8s.ebi.ac.uk/s/hh-wp-webadmin-35/app/dashboards#/view/f6ae2000-c725-11f1-ad14-95860a70187e) |

`task monitoring:grafana:open` opens the cluster namespace-pods dashboard. `task monitoring:kibana:open` opens Kibana.

The fallback cluster (`fg-fallback` / `hx-wp-webadmin-121`) has its own Grafana and log store. Those logs do not appear in the fg-public Grafana.

## Prerequisites

### Log format and Fluent Bit parser

GXA writes application logs to stdout with Logback. The chart pattern is:

```text
%d{yyyy-MM-dd HH:mm:ss.SSS} %-5level %logger{36} - %msg%n
```

Example:

```text
2026-12-18 21:00:00.123 ERROR uk.ac.ebi.atlas.web.controllers.HtmlExceptionHandlingController - No genes found matching query
```

The webapp pod annotation selects the cluster `logback` parser:

```yaml
fluentbit.io/parser-gxa-webapp: logback
```

That annotation is set in [`charts/gxa/templates/deployment.yaml`](../charts/gxa/templates/deployment.yaml). The parser lives in the cluster Fluent Bit config (`logging` namespace, ConfigMap `fluent-bit-config`). After parsing, Elasticsearch documents include:

| Field | Meaning |
| --- | --- |
| `log` | Raw log line |
| `log_processed.level` | Logback level (`ERROR`, `WARN`, `INFO`, …) |
| `log_processed.logger` | Logger name |
| `log_processed.message` | Message text |
| `kubernetes.namespace_name` | Namespace, for example `gxa-public` |
| `kubernetes.container_name` | Container, `gxa-webapp` for the application |
| `@timestamp` | Event time |

A **real ERROR line** is a record whose parsed Logback level is `ERROR` (`log_processed.level:"ERROR"`). A search for the word `ERROR` in `log` also matches stack traces, nginx lines, and messages that only mention the word.

Tomcat access logs are written to a file on a volume. They are not part of this dashboard. Nginx access logs go to stdout and are a different container.

Deploy chart changes with the Jenkins job [GXA/gxa-deploy](https://wwwint.ebi.ac.uk/fg/jenkins/view/Expression%20Atlas/job/GXA/job/gxa-deploy/). Keep the current `IMAGE_TAG` unless you intend to change the image.

### Elasticsearch datasource

The fg-public Grafana datasource is already configured:

| Setting | Value |
| --- | --- |
| Name | `k8s-pod-logs-elasticsearch` |
| Type | Elasticsearch |
| URL | `https://api-hh-logs.wp-k8s.ebi.ac.uk/` |
| Access | Server (proxy) |
| Auth | Basic auth, user `hh-wp-webadmin-35` |
| Time field | `@timestamp` |
| Index name | leave empty (this user cannot list indices) |

HTTP credentials are documented in ServiceNow [KB0011492](https://embl.service-now.com/esc?id=kb_article&sysparm_article=KB0011492). Do not commit the password.

To recreate the datasource: [Add new Grafana datasource](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/connections/datasources/new) → Elasticsearch → the settings above → **Save & test**.

Prometheus on the same Grafana is the default datasource. It is used only for the namespace variable.

## Dashboard creation method

Create the dashboard in the Grafana UI. Folder: **GXA**. Title used here: **GXA Dashboard elastic**.

### 1. Namespace variable

Grafana on this cluster has no Kubernetes API datasource. Namespace names come from Prometheus metric `kube_namespace_created`.

1. Dashboard **Settings** → **Variables** → **Add variable**.
2. Name: `namespace`. Label: `Namespace`.
3. Type: **Query**. Data source: **Prometheus**.
4. Query type: **Label values**. Label: `namespace`. Metric: `kube_namespace_created`.
5. Equivalent classic query:

```promql
label_values(kube_namespace_created, namespace)
```

6. Regex:

```text
/^gxa-[a-z0-9]+$/
```

That keeps `gxa-ci`, `gxa-test`, `gxa-staging`, `gxa-public`, and `gxa-jenkins`. It drops `gxa-*-solrcloud`, because those names contain a second hyphen. To drop Jenkins as well:

```text
/^gxa-(?!jenkins$)[a-z0-9]+$/
```

7. Refresh: **On dashboard load**. Save.

`kube_namespace_labels` is not scraped on this Prometheus, so it returns no values.

### 2. Error query

Use this Lucene query on every error panel. `$namespace` is the dashboard variable.

```text
kubernetes.namespace_name:"$namespace" AND kubernetes.container_name:"gxa-webapp" AND log_processed.level:"ERROR"
```

Data source: `k8s-pod-logs-elasticsearch`. Time field: `@timestamp`.

### 3. Count panel

1. Add a **Stat** panel.
2. Data source: Elasticsearch.
3. Query: the error query above.
4. Metric: **Count**.
5. Date histogram on `@timestamp`, interval `auto`.
6. Display name: `Errors`. Calculation: **Sum**.
7. Thresholds: green at the base, red at `1`.

The live dashboard default time range is last 5 minutes.

### 4. Recent errors table

1. Add a **Table** panel titled `Errors`.
2. Data source: Elasticsearch.
3. Query: the same error query.
4. Metric: **Logs**. Limit: `10` (raise if you want a longer list).
5. Leave bucket aggregations empty for the Logs metric.
6. Add the **Organize fields** transformation. Keep `@timestamp`, `log_processed.logger`, `log_processed.message`, `kubernetes.pod_name`, and `log`. Hide the Kubernetes annotation and index metadata fields.

If a Logs query returns HTTP 400 about too many buckets, set **Max data points** to `100` and **Min interval** to `1m`.

## Alert creation method

The alert watches **gxa-public** only. It counts any parsed `ERROR` except lines whose raw text contains `Connection reset by peer`.

Grafana 10.1 alert rules cannot use the dashboard `$namespace` variable. Hard-code the namespace in the alert query.

### 1. Create the rule

1. Open [Alerting → Alert rules](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/alerting/list) → **New alert rule**.
2. Name: `GXA public new errors`. Folder: **GXA**. Group: `gxa-errors`.
3. Query **A**:
   - Data source: `k8s-pod-logs-elasticsearch`
   - Time range: last `5m`
   - Query:

```text
kubernetes.namespace_name:"gxa-public" AND kubernetes.container_name:"gxa-webapp" AND log_processed.level:"ERROR" AND NOT log:"Connection reset by peer"
```

   - Metric: **Count**
   - Date histogram on `@timestamp`, interval `1m`
   - Max data points `100`, min interval `1m`
4. Expression **B**: **Reduce**, function **Sum**, input `A`.
5. Expression **C**: **Threshold**, input `B`, **IS ABOVE** `0`. Set this as the alert condition.
6. Evaluate every `1m`. Pending period (`for`): `1m`.
7. **Alert state if no data or all values are null**: `OK`.
8. **Alert state if execution error or timeout**: `Error`.
9. Labels:
   - `service` = `gxa`
   - `namespace` = `gxa-public`
   - `severity` = `warning`
10. Annotations:
    - `summary`: `GXA public logged one or more ERROR events, excluding Connection reset by peer.`
    - `description`: `Counts gxa-webapp ERROR logs in gxa-public over the last 5 minutes, excluding Connection reset by peer. Dashboard: GXA Dashboard elastic.`
    - Dashboard UID: `a43d178c-cdf2-4535-b0e6-1e847367e873`
    - Panel ID: `3` (the Errors table)
11. Save.

Public currently logs a steady stream of non-reset ERROR lines (`No genes found matching query`, Solr timeouts, missing facets). With the threshold above, the rule stays **firing** until that baseline drops.

### 2. Slack contact point

Grafana 10.1 can post to Slack with an Incoming Webhook URL or with a bot token plus channel. This setup uses a webhook, bound to one channel.

1. Create a Slack app at [https://api.slack.com/apps](https://api.slack.com/apps): **Create New App** → **Pick features** → **Continue**.
2. Name the app, choose the workspace, continue through empty scopes and events, then **Create**.
3. Open **Incoming Webhooks** → activate → **Add New Webhook to Workspace** → choose the channel → **Allow**.
4. Copy the URL that starts with `https://hooks.slack.com/services/`. Treat it as a secret.
5. In Grafana, open [Contact points](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/alerting/notifications) → **Add contact point**.
6. Name: `gxa errors slack`. Integration: **Slack**. Paste the URL into **Webhook**. Leave Token and Recipient empty.
7. **Test**, then **Save**.

Use a GXA webhook. Do not reuse another service’s webhook.

A bot token is the alternative when one contact point must post to several channels: create the app with `chat:write`, install it, copy the `xoxb-` token, put the channel ID in **Recipient**, and invite the app to the channel from **Agents and apps**.

### 3. Route the alert to Slack

Grafana 10.1 routes by notification policy and labels. The alert rule editor shows **Configure notifications** as custom labels. There is no **Select contact point** control on this version.

The rule already has `service=gxa`. Add a matching policy:

1. Open [Notification policies](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/alerting/routes).
2. On the default policy, click **+ New nested policy**.
3. Matcher: `service` `=` `gxa`.
4. Contact point: `gxa errors slack`.
5. Leave **Continue matching subsequent sibling nodes** off.
6. **Save policy**.

On the alert rule, **Configure notifications** → **Preview routing** should show `gxa errors slack`. Every alert labeled `service=gxa` uses that route. Other alerts stay on the default policy.

## Query notes

| Goal | Query |
| --- | --- |
| Dashboard errors for the selected namespace | `kubernetes.namespace_name:"$namespace" AND kubernetes.container_name:"gxa-webapp" AND log_processed.level:"ERROR"` |
| Alert errors for public, excluding connection reset | `kubernetes.namespace_name:"gxa-public" AND kubernetes.container_name:"gxa-webapp" AND log_processed.level:"ERROR" AND NOT log:"Connection reset by peer"` |

Keep the container filter. Without it, nginx and other sidecars can enter the result.

The older dashboard [GXA Dashboard](https://grafana-hh-webadmin-35.wp-k8s.ebi.ac.uk/d/d2daeadd-4dc8-46a1-8422-d03ac6b5dbc9/gxa-dashboard) still points at a deleted Elasticsearch datasource UID. Use **GXA Dashboard elastic**.
