{{/*
Expand the name of the chart.
*/}}
{{- define "scxa-nginx-cache.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "scxa-nginx-cache.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "scxa-nginx-cache.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "scxa-nginx-cache.labels" -}}
helm.sh/chart: {{ include "scxa-nginx-cache.chart" . }}
{{ include "scxa-nginx-cache.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "scxa-nginx-cache.selectorLabels" -}}
app.kubernetes.io/name: {{ include "scxa-nginx-cache.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
True when authenticated nginx cache purge endpoints are enabled.
*/}}
{{- define "scxa-nginx-cache.purgeOpsAuthEnabled" -}}
{{- if and .Values.cache.enabled .Values.cache.purge.enabled .Values.cache.purge.opsAuth.enabled }}true{{ end -}}
{{- end }}

{{/*
Authenticated cache purge endpoints (ngx_cache_purge).
*/}}
{{- define "scxa-nginx-cache.cachePurgeOpsLocations" -}}
{{- $ctx := .Values.contextPath }}
        location = {{ $ctx }}/_ops/cache/purge-all {
          auth_basic "SCXA cache purge";
          auth_basic_user_file /etc/nginx/purge.htpasswd;
          proxy_cache_purge atlas "*";
        }
        location ~ ^{{ $ctx }}/_ops/cache/purge-prefix(/.*)$ {
          auth_basic "SCXA cache purge";
          auth_basic_user_file /etc/nginx/purge.htpasswd;
          proxy_cache_purge atlas "$1*";
        }
        location = {{ $ctx }}/_ops/cache/purge-post-bodies {
          internal;
          proxy_cache_purge atlas "$gxa_purge_key|*";
        }
        location ~ ^{{ $ctx }}/_ops/cache/purge(/.*)$ {
          auth_basic "SCXA cache purge";
          auth_basic_user_file /etc/nginx/purge.htpasswd;
          set $gxa_purge_key "$1$is_args$args";
          mirror {{ $ctx }}/_ops/cache/purge-post-bodies;
          proxy_cache_purge atlas "$gxa_purge_key";
        }
{{- end }}

{{/*
Upstream host and port from values.upstream (host:port).
*/}}
{{- define "scxa-nginx-cache.upstreamHost" -}}
{{- index (splitList ":" .Values.upstream) 0 -}}
{{- end }}
{{- define "scxa-nginx-cache.upstreamPort" -}}
{{- index (splitList ":" .Values.upstream) 1 -}}
{{- end }}

{{/*
proxy_pass to local wwwcache CONNECT tunnel (socat sidecar).
nginx cannot honour HTTP_PROXY for proxy_pass; Squid needs absolute-form
or CONNECT, so traffic goes nginx → 127.0.0.1:tunnel → Squid → Tomcat.
*/}}
{{- define "scxa-nginx-cache.upstreamProxyPass" -}}
proxy_pass http://127.0.0.1:{{ .Values.proxy.tunnel.port }};
proxy_http_version 1.1;
proxy_connect_timeout {{ .Values.proxyConnectTimeout }};
proxy_send_timeout {{ .Values.proxySendTimeout }};
proxy_read_timeout {{ .Values.proxyReadTimeout }};
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
{{- end }}

{{/*
Proxy environment variables from the ebi-proxy ConfigMap (created or pre-existing).
*/}}
{{- define "scxa-nginx-cache.proxyEnv" -}}
{{- $cm := .Values.proxy.configMapName }}
- name: HTTP_PROXY
  valueFrom:
    configMapKeyRef:
      name: {{ $cm }}
      key: HTTP_PROXY
- name: HTTPS_PROXY
  valueFrom:
    configMapKeyRef:
      name: {{ $cm }}
      key: HTTPS_PROXY
- name: http_proxy
  valueFrom:
    configMapKeyRef:
      name: {{ $cm }}
      key: HTTP_PROXY
- name: https_proxy
  valueFrom:
    configMapKeyRef:
      name: {{ $cm }}
      key: HTTPS_PROXY
- name: NO_PROXY
  valueFrom:
    configMapKeyRef:
      name: {{ $cm }}
      key: NO_PROXY
- name: PROXY_HOST
  valueFrom:
    configMapKeyRef:
      name: {{ $cm }}
      key: PROXY_HOST
- name: PROXY_PORT
  valueFrom:
    configMapKeyRef:
      name: {{ $cm }}
      key: PROXY_PORT
{{- end }}
