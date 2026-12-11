# OpenBao operators (not root): identity, ACL policies, auth methods, audit.
# Attached only via OIDC role "admin", not via identity groups, so a default
# EMBL-EBI login stays limited to catalog KV grants.

path "sys/policies/acl" {
  capabilities = ["list"]
}

path "sys/policies/acl/*" {
  capabilities = ["create", "read", "update", "delete", "list", "sudo"]
}

path "identity/*" {
  capabilities = ["create", "read", "update", "delete", "list"]
}

path "sys/auth" {
  capabilities = ["read", "list"]
}

path "sys/auth/*" {
  capabilities = ["create", "read", "update", "delete", "sudo"]
}

path "auth/*" {
  capabilities = ["create", "read", "update", "delete", "list", "sudo"]
}

path "sys/mounts" {
  capabilities = ["read", "list"]
}

path "sys/mounts/*" {
  capabilities = ["read", "list"]
}

path "sys/audit" {
  capabilities = ["read", "list", "sudo"]
}

path "sys/audit/*" {
  capabilities = ["create", "read", "update", "delete", "sudo"]
}

path "sys/health" {
  capabilities = ["read", "sudo"]
}

path "sys/config/ui/*" {
  capabilities = ["create", "read", "update", "delete", "list", "sudo"]
}

# KV v2 on the kv mount. Default OIDC login does not get this policy.
path "kv/metadata" {
  capabilities = ["list"]
}

path "kv/data/*" {
  capabilities = ["create", "read", "update", "patch", "delete", "list"]
}

path "kv/metadata/*" {
  capabilities = ["create", "read", "update", "patch", "delete", "list"]
}

path "kv/delete/*" {
  capabilities = ["update"]
}

path "kv/undelete/*" {
  capabilities = ["update"]
}

path "kv/destroy/*" {
  capabilities = ["update"]
}

path "auth/token/create" {
  capabilities = ["create", "update"]
}

path "auth/token/lookup-self" {
  capabilities = ["read"]
}

path "auth/token/renew-self" {
  capabilities = ["update"]
}

path "auth/token/revoke-self" {
  capabilities = ["update"]
}
