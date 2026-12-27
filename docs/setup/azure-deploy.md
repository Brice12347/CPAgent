# Deploying to Azure

The Terraform in `infra/terraform` creates the Phase 1 environment in a U.S. region:

- a private network,
- Postgres with one database per service,
- Key Vault holding the vault master key and every secret,
- a container registry,
- Container Apps for the five services, with no public ingress,
- logging to Log Analytics.

**Before any real client data:** the gating items in `docs/COMPLIANCE.md` must be met. Until then,
use made-up data only, even in Azure.

## Costs

The defaults are sized small, but several items bill continuously:

- Key Vault Premium (for the HSM-backed master key)
- Postgres B1ms
- five container apps, each with one replica always running

Check current Azure pricing for your region.

## Prerequisites

- Azure CLI (`az login` to the target subscription), Terraform 1.9 or later, Docker
- Entra External ID set up (`docs/setup/entra-external-id.md`)
- Owner or User Access Administrator on the subscription, because Terraform assigns roles

## 1. Storage for Terraform state

State contains generated secrets, so keep it in a private storage account:

```sh
az group create -n rg-cpagent-tfstate -l eastus2
az storage account create -n <unique-name> -g rg-cpagent-tfstate -l eastus2 \
  --sku Standard_LRS --min-tls-version TLS1_2 --allow-blob-public-access false
az storage container create -n tfstate --account-name <unique-name> --auth-mode login
```

Give yourself the "Storage Blob Data Contributor" role on that account.

## 2. Configure

```sh
cd infra/terraform
cp backend.hcl.example backend.hcl     # fill in the storage account
cp dev.tfvars.example dev.tfvars       # fill in subscription, Entra values, preparer name, your IP
terraform init -backend-config=backend.hcl
```

`backend.hcl` and `*.tfvars` are ignored by git.

## 3. Create the environment (without the apps)

```sh
terraform apply -var-file=dev.tfvars
```

## 4. Create the database roles

Once only, and again whenever a service is added:

```sh
az containerapp job start -n "$(terraform output -raw db_setup_job)" -g "$(terraform output -raw resource_group)"
```

## 5. Build and push the images

```sh
ACR=$(terraform output -raw container_registry)
az acr login -n "${ACR%%.*}"
cd ../..
for s in identity audit case vault consent; do
  docker build --platform linux/amd64 --build-arg SERVICE=$s -t $ACR/cpagent-$s:latest .
  docker push $ACR/cpagent-$s:latest
done
```

## 6. Deploy the apps

Set `deploy_apps = true` in `dev.tfvars`, then run `terraform apply -var-file=dev.tfvars` again.

## 7. The CPA's bootstrap code

The CPA creates the practice once, using the bootstrap code stored in Key Vault:

```sh
az keyvault secret show --vault-name "$(terraform output -raw key_vault_name)" -n identity-bootstrap-code --query value -o tsv
```

Nothing is reachable from the internet in Phase 1. The bootstrap code is used through the client
portal and CPA dashboard, which come in later phases.
