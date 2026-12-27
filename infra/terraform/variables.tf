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

variable "clerk_issuer" {
  description = "Clerk Frontend API URL, the iss of session tokens, for example https://clerk.example.com"
  type        = string
}

variable "clerk_jwt_public_key" {
  description = "Clerk's JWT public key (PEM), from the API keys page of the Clerk Dashboard. Public, not a secret."
  type        = string
}

variable "clerk_authorized_parties" {
  description = "Origins of the CPAgent front ends allowed to send session tokens (the azp claim)."
  type        = list(string)
}

variable "clerk_mfa_claim" {
  description = "Session token claim that must be true, mapped to {{user.two_factor_enabled}} in Clerk. Empty turns the check off. Off until MFA is turned on after the MVP; set to \"mfa\" then."
  type        = string
  default     = ""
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
