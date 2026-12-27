resource "azurerm_key_vault" "main" {
  name                          = "kv-cpagent-${var.environment}-${random_string.suffix.result}"
  location                      = azurerm_resource_group.main.location
  resource_group_name           = azurerm_resource_group.main.name
  tenant_id                     = data.azurerm_client_config.current.tenant_id
  sku_name                      = "premium"
  rbac_authorization_enabled    = true
  purge_protection_enabled      = true
  soft_delete_retention_days    = 90
  public_network_access_enabled = true

  # Reachable only from the private network and the operator's IP ranges.
  network_acls {
    default_action = "Deny"
    bypass         = "AzureServices"
    ip_rules       = var.operator_ip_cidrs
  }

  tags = local.tags
}

resource "azurerm_private_endpoint" "key_vault" {
  name                = "pe-kv-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  subnet_id           = azurerm_subnet.endpoints.id

  private_service_connection {
    name                           = "key-vault"
    private_connection_resource_id = azurerm_key_vault.main.id
    subresource_names              = ["vault"]
    is_manual_connection           = false
  }

  private_dns_zone_group {
    name                 = "key-vault"
    private_dns_zone_ids = [azurerm_private_dns_zone.key_vault.id]
  }

  tags = local.tags
}

# Whoever runs Terraform manages keys and secrets.
resource "azurerm_role_assignment" "operator_kv_admin" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Administrator"
  principal_id         = data.azurerm_client_config.current.object_id
}

# The vault service's master key. It wraps the per-value data keys and never leaves Key Vault.
resource "azurerm_key_vault_key" "vault_master" {
  name         = "vault-master"
  key_vault_id = azurerm_key_vault.main.id
  key_type     = "RSA-HSM"
  key_size     = 3072
  key_opts     = ["wrapKey", "unwrapKey"]

  rotation_policy {
    automatic {
      time_before_expiry = "P30D"
    }
    expire_after         = "P2Y"
    notify_before_expiry = "P60D"
  }

  depends_on = [azurerm_role_assignment.operator_kv_admin]
}

# ---- Generated secrets ----

resource "tls_private_key" "service" {
  for_each  = toset(local.services)
  algorithm = "ED25519"
}

resource "azurerm_key_vault_secret" "service_private_key" {
  for_each     = toset(local.services)
  name         = "svc-${each.key}-private-key"
  value        = base64encode(tls_private_key.service[each.key].private_key_pem_pkcs8)
  key_vault_id = azurerm_key_vault.main.id
  content_type = "base64 PKCS#8 PEM"
  depends_on   = [azurerm_role_assignment.operator_kv_admin]
}

resource "random_password" "postgres_admin" {
  length  = 40
  special = false
}

resource "random_password" "service_db" {
  for_each = toset(local.services)
  length   = 40
  special  = false
}

resource "azurerm_key_vault_secret" "postgres_admin" {
  name         = "postgres-admin-password"
  value        = random_password.postgres_admin.result
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [azurerm_role_assignment.operator_kv_admin]
}

resource "azurerm_key_vault_secret" "service_db_password" {
  for_each     = toset(local.services)
  name         = "db-${each.key}-password"
  value        = random_password.service_db[each.key].result
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [azurerm_role_assignment.operator_kv_admin]
}

resource "azurerm_key_vault_secret" "database_url" {
  for_each     = toset(local.services)
  name         = "db-${each.key}-url"
  value        = "postgres://svc_${each.key}:${random_password.service_db[each.key].result}@${azurerm_postgresql_flexible_server.main.fqdn}:5432/cpagent_${each.key}?sslmode=require"
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [azurerm_role_assignment.operator_kv_admin]
}

resource "random_password" "bootstrap_code" {
  length  = 40
  special = false
}

resource "azurerm_key_vault_secret" "bootstrap_code" {
  name         = "identity-bootstrap-code"
  value        = random_password.bootstrap_code.result
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [azurerm_role_assignment.operator_kv_admin]
}

# Key access is logged for the Safeguards Rule's monitoring requirement.
resource "azurerm_monitor_diagnostic_setting" "key_vault" {
  name                       = "audit-to-log-analytics"
  target_resource_id         = azurerm_key_vault.main.id
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id

  enabled_log {
    category = "AuditEvent"
  }

  enabled_metric {
    category = "AllMetrics"
  }
}
