# All Phase 1 services are internal: nothing here is reachable from the internet.

resource "azurerm_container_app_environment" "main" {
  name                           = "cae-${local.name}"
  location                       = azurerm_resource_group.main.location
  resource_group_name            = azurerm_resource_group.main.name
  log_analytics_workspace_id     = azurerm_log_analytics_workspace.main.id
  infrastructure_subnet_id       = azurerm_subnet.apps.id
  internal_load_balancer_enabled = true

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }

  tags = local.tags
}

resource "azurerm_user_assigned_identity" "service" {
  for_each            = toset(concat(local.services, ["db-setup"]))
  name                = "id-${local.name}-${each.key}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  tags                = local.tags
}

resource "azurerm_role_assignment" "acr_pull" {
  for_each             = toset(local.services)
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.service[each.key].principal_id
}

locals {
  # Each service may read only its own secrets.
  service_secrets = merge(
    { for s in local.services : "${s}/private-key" => { service = s, name = "service-private-key", secret = azurerm_key_vault_secret.service_private_key[s] } },
    { for s in local.services : "${s}/database-url" => { service = s, name = "database-url", secret = azurerm_key_vault_secret.database_url[s] } },
    { "identity/bootstrap-code" = { service = "identity", name = "bootstrap-code", secret = azurerm_key_vault_secret.bootstrap_code } },
  )

  # Which services each service accepts calls from.
  callers = {
    identity = ["audit", "case", "vault", "consent"]
    audit    = ["identity", "case", "vault", "consent"]
    case     = ["vault", "consent"]
    vault    = []
    consent  = ["case"]
  }

  service_urls = jsonencode({ for s in local.services : s => "http://ca-${local.name}-${s}" })

  extra_env = {
    identity = {}
    audit    = {}
    case     = {}
    vault = {
      VAULT_KEY_PROVIDER = "azure"
      VAULT_KEY_ID       = azurerm_key_vault_key.vault_master.versionless_id
    }
    consent = {
      PREPARER_NAME                 = var.preparer_name
      CONSENT_ALLOW_UNAPPROVED_TEXT = "false"
    }
  }
}

resource "azurerm_role_assignment" "secret_reader" {
  for_each             = local.service_secrets
  scope                = each.value.secret.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.service[each.value.service].principal_id
}

# Only the vault service may wrap and unwrap with the master key.
resource "azurerm_role_assignment" "vault_crypto" {
  scope                = azurerm_key_vault_key.vault_master.resource_versionless_id
  role_definition_name = "Key Vault Crypto User"
  principal_id         = azurerm_user_assigned_identity.service["vault"].principal_id
}

resource "azurerm_container_app" "service" {
  for_each                     = var.deploy_apps ? toset(local.services) : toset([])
  name                         = "ca-${local.name}-${each.key}"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.main.name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.service[each.key].id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.service[each.key].id
  }

  dynamic "secret" {
    for_each = { for k, v in local.service_secrets : v.name => v if v.service == each.key }
    content {
      name                = secret.key
      key_vault_secret_id = secret.value.secret.versionless_id
      identity            = azurerm_user_assigned_identity.service[each.key].id
    }
  }

  ingress {
    external_enabled = false
    target_port      = 8080
    transport        = "http"
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = 1
    max_replicas = 3

    container {
      name   = each.key
      image  = "${azurerm_container_registry.main.login_server}/cpagent-${each.key}:${var.image_tag}"
      cpu    = 0.5
      memory = "1Gi"

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
      env {
        name        = "SERVICE_PRIVATE_KEY_B64"
        secret_name = "service-private-key"
      }
      env {
        name  = "SERVICE_PUBLIC_KEYS_JSON"
        value = jsonencode({ for c in local.callers[each.key] : c => base64encode(tls_private_key.service[c].public_key_pem) })
      }
      env {
        name  = "SERVICE_URLS_JSON"
        value = local.service_urls
      }
      env {
        name  = "AUTH_ISSUER"
        value = var.clerk_issuer
      }
      env {
        name  = "AUTH_JWT_PUBLIC_KEY_B64"
        value = base64encode(var.clerk_jwt_public_key)
      }
      env {
        name  = "AUTH_AUTHORIZED_PARTIES"
        value = join(",", var.clerk_authorized_parties)
      }
      dynamic "env" {
        for_each = var.clerk_mfa_claim == "" ? [] : [var.clerk_mfa_claim]
        content {
          name  = "AUTH_MFA_CLAIM"
          value = env.value
        }
      }
      env {
        name  = "AZURE_CLIENT_ID"
        value = azurerm_user_assigned_identity.service[each.key].client_id
      }
      dynamic "env" {
        for_each = each.key == "identity" ? ["bootstrap-code"] : []
        content {
          name        = "BOOTSTRAP_CODE"
          secret_name = env.value
        }
      }
      dynamic "env" {
        for_each = local.extra_env[each.key]
        content {
          name  = env.key
          value = env.value
        }
      }

      liveness_probe {
        transport = "HTTP"
        path      = "/healthz"
        port      = 8080
      }
      readiness_probe {
        transport = "HTTP"
        path      = "/readyz"
        port      = 8080
      }
    }
  }

  depends_on = [azurerm_role_assignment.acr_pull, azurerm_role_assignment.secret_reader, azurerm_role_assignment.vault_crypto]
  tags       = local.tags
}

# ---- One-time database setup ----
# Creates one login role per service, owning only its own database, and stops every other role
# from connecting to it. Run once after the first apply:
#   az containerapp job start --name caj-<env>-db-setup --resource-group rg-cpagent-<env>

resource "azurerm_role_assignment" "db_setup_secrets" {
  for_each = merge(
    { admin = azurerm_key_vault_secret.postgres_admin },
    { for s in local.services : s => azurerm_key_vault_secret.service_db_password[s] },
  )
  scope                = each.value.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.service["db-setup"].principal_id
}

resource "azurerm_container_app_job" "db_setup" {
  name                         = "caj-${var.environment}-db-setup"
  location                     = azurerm_resource_group.main.location
  resource_group_name          = azurerm_resource_group.main.name
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 300
  replica_retry_limit          = 0

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.service["db-setup"].id]
  }

  secret {
    name                = "admin-password"
    key_vault_secret_id = azurerm_key_vault_secret.postgres_admin.versionless_id
    identity            = azurerm_user_assigned_identity.service["db-setup"].id
  }

  dynamic "secret" {
    for_each = toset(local.services)
    content {
      name                = "pw-${secret.key}"
      key_vault_secret_id = azurerm_key_vault_secret.service_db_password[secret.key].versionless_id
      identity            = azurerm_user_assigned_identity.service["db-setup"].id
    }
  }

  template {
    container {
      name    = "db-setup"
      image   = "docker.io/library/postgres:17-alpine"
      cpu     = 0.25
      memory  = "0.5Gi"
      command = ["/bin/sh", "-c", file("${path.module}/db-setup.sh")]

      env {
        name  = "PGHOST"
        value = azurerm_postgresql_flexible_server.main.fqdn
      }
      env {
        name  = "PGUSER"
        value = azurerm_postgresql_flexible_server.main.administrator_login
      }
      env {
        name  = "PGSSLMODE"
        value = "require"
      }
      env {
        name  = "SERVICES"
        value = join(" ", local.services)
      }
      env {
        name        = "PGPASSWORD"
        secret_name = "admin-password"
      }
      dynamic "env" {
        for_each = toset(local.services)
        content {
          name        = "PW_${upper(env.key)}"
          secret_name = "pw-${env.key}"
        }
      }
    }
  }

  depends_on = [azurerm_role_assignment.db_setup_secrets, azurerm_postgresql_flexible_server_database.service]
  tags       = local.tags
}
