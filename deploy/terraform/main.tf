terraform {
  required_version = ">= 1.6.0"
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

# Placeholder IaC module structure for VPC, Managed Postgres, Redis, and Object Storage.
# Configure your cloud provider (aws / google / azurerm) before running `terraform apply`.
output "deployment_summary" {
  value = "Shadow Production IaC ready for environment=${var.environment}, vpc_cidr=${var.vpc_cidr}"
}
