variable "subscription_id" {
  description = "Azure subscription to deploy into."
  type        = string
}

variable "environment" {
  description = "Environment name, for example dev or prod."
  type        = string
  validation {
    condition     = can(regex("^[a-z]{2,8}$", var.environment))
    error_message = "Use 2 to 8 lowercase letters."
  }
}

variable "location" {
  description = "Azure region. Client data must stay in the United States (IRC Section 7216)."
  type        = string
  default     = "eastus2"
  validation {
    condition = contains([
      "eastus", "eastus2", "centralus", "northcentralus", "southcentralus",
      "westcentralus", "westus", "westus2", "westus3",
    ], var.location)
    error_message = "Only U.S. regions are allowed."
  }
}

variable "operator_ip_cidrs" {
  description = "Public IP ranges allowed to manage Key Vault from outside the network, for example the machine running Terraform."
  type        = list(string)
  default     = []
}

variable "entra_issuer" {
  description = "Issuer of Entra External ID tokens, for example https://<tenant-id>.ciamlogin.com/<tenant-id>/v2.0"
  type        = string
}

variable "entra_audience" {
  description = "Audience (application ID URI or client id) of the CPAgent API registration."
  type        = string
}

variable "entra_jwks_uri" {
  description = "JWKS URL of the Entra External ID tenant."
  type        = string
}

variable "preparer_name" {
  description = "Name of the tax return preparer shown on Section 7216 consents."
  type        = string
}

variable "deploy_apps" {
  description = "Create the container apps. Leave false on the first apply, push images, then set true."
  type        = bool
  default     = false
}

variable "image_tag" {
  description = "Tag of the service images in the container registry."
  type        = string
  default     = "latest"
}

variable "postgres_sku" {
  description = "Postgres Flexible Server SKU."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "tags" {
  type    = map(string)
  default = {}
}
