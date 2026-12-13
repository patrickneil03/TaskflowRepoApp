variable "region" {
  description = "The AWS region to deploy resources in"
  type        = string
  
}


variable "sender_email" {
  description = "Email address used to send notifications via SES"
  type        = string
}

variable "google_client_secret" {
  description = "Google OAuth client secret (loaded from .auto.tfvars)"
  type        = string
  sensitive   = true
}

variable "facebook_client_secret" {
  description = "The client secret for Facebook authentication"
  type        = string
  sensitive = true
  
}

variable "google_client_id" {
  description = "The client ID for Google authentication"
  type        = string
  sensitive = true
}


variable "facebook_app_id" {
  description = "The app ID for Facebook authentication"
  type        = string
  sensitive = true
}


variable "github_owner" {
  description = "The owner of the GitHub repository"
  type        = string 
}

variable "github_repo" {
  description = "The name of the GitHub repository"
  type        = string
  
}

variable "github_branch" {
  description = "The branch of the GitHub repository to use"
  type        = string 
}

# variable "codestar_connection_arn" {
#   description = "ARN of the CodeStar connection for GitHub"
#   type        = string
#   sensitive   = true
# }

variable "route53_domain_name" {
  type = string
  description = "The domain name for my portfolio"
}

variable "custom_domain_name" {
  type = string
  description = "The custom domain name for the API"
}

variable "custom_cognito_domain" {
  type = string
  description = "The custom domain name for Cognito"
}

variable "complete_domain_name" {
  type = string
  description = "The complete domain name for the application"
}

variable "ses_email_address" {
  type = string
  description = "The email address to be used for SES"
}

variable "aws_dynamodb_table_name" {
  description = "The name of the DynamoDB table for todolist website"
  type        = string
}

variable "session_auth_table_name" {
  description = "The name of the DynamoDB table for Authentication Sessions"
  type        = string
}
