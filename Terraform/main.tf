terraform {
  required_version = ">= 1.0.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region
}

# Provider alias for us-east-1 (required by CloudFront ACM certificates)
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

data "aws_route53_zone" "shared_domain" {
  name         = var.route53_domain_name
  private_zone = false
}

module "s3" {
  source = "./modules/s3"
  cloudfront_distribution_arn = module.cloudfront.cloudfront_distribution_arn
  route53_domain_name = var.route53_domain_name
}

module "cloudfront" {
  source = "./modules/cloudfront"
  s3_bucket_regional_domain_name = module.s3.bucket_regional_domain_name
  cert_baylenwebsite_arn = module.acm.cert_baylenwebsite_arn
  route53_domain_name = var.route53_domain_name
  profile_bucket_regional_domain_name = module.s3.profile_bucket_regional_domain_name
}

module "dynamodb" {
  source = "./modules/dynamodb"
  aws_dynamodb_table_name = var.aws_dynamodb_table_name
  session_auth_table_name = var.session_auth_table_name
}

module "cognito" {
  source = "./modules/cognito"
  uploadimagetos3_role_arn = module.iam.uploadimagetos3_role_arn
  google_client_secret = var.google_client_secret
  facebook_client_secret = var.facebook_client_secret
  google_client_id = var.google_client_id
  facebook_app_id = var.facebook_app_id
  custom_cognito_domain = var.custom_cognito_domain
  cognito_cert_validation_arn = module.acm.cognito_cert_validation_arn
  cognito_validation_dependency = module.acm.cognito_validation_dependency
  route53_domain_name = var.route53_domain_name
}

module "iam" {
  source = "./modules/iam"
  cognito_user_pool_arn = module.cognito.cognito_user_pool_arn
  dynamodb_table_name = module.dynamodb.dynamodb_table_name
  account_id = data.aws_caller_identity.current.account_id
  s3_bucket_name_profile = module.s3.s3_bucket_name_profile
  s3_profile_folder = module.s3.s3_profile_folder
  s3_bucket_arn_artifact = module.s3.s3_bucket_arn_artifact
  s3_bucket_arn_my_bucket = module.s3.s3_bucket_arn_my_bucket
  codebuild_project_arn = module.codebuild.codebuild_project_arn
  codebuild_project_name = module.codebuild.codebuild_project_name
  s3_bucket_name_artifact = module.s3.s3_bucket_name_artifact
  cloudfront_distribution_id = module.cloudfront.cloudfront_distribution_id
  github_connection_arn = module.codepipeline.github_connection_arn
  sqs_queue_arn = module.sqs.sqs_queue_arn
  dynamodb_table_arn = module.dynamodb.dynamodb_table_arn
  session_table_arn = module.dynamodb.session_table_arn
  notification_sqs_arn = module.sqs.notification_sqs_arn
  notification_dlq_arn = module.sqs.notification_dlq_arn
 
}

module "lambda" {
  source = "./modules/lambda"
  cognito_auth_role_arn = module.iam.cognito_auth_role_arn
  taskhandler_role_arn = module.iam.taskhandler_role_arn
  uploadimagetos3_role_arn = module.iam.uploadimagetos3_role_arn
  s3_bucket_name_profile = module.s3.s3_bucket_name_profile
  cognito_user_pool_id = module.cognito.cognito_user_pool_id
  cognito_client_id = module.cognito.cognito_client_id
  cognito_client_secret = module.cognito.cognito_client_secret
  dynamodb_table_name = module.dynamodb.dynamodb_table_name
  notifications_role_arn = module.iam.notifications_role_arn
  sender_email = var.sender_email
  sqs_queue_url = module.sqs.sqs_queue_url
  taskconsumer_role_arn = module.iam.taskconsumer_role_arn
  sqs_queue_arn = module.sqs.sqs_queue_arn
  custom_cognito_domain = var.custom_cognito_domain
  route53_domain_name = var.route53_domain_name
  notification_sqs_arn = module.sqs.notification_sqs_arn
  notification_sqs_url = module.sqs.notification_sqs_url
  session_auth_table_name = var.session_auth_table_name
}

data "aws_caller_identity" "current" {}

module "api" {
  source = "./modules/api"
  TokenHandlerCognito_function_name = module.lambda.TokenHandlerCognito_function_name
  TaskHandler_function_name = module.lambda.TaskHandler_function_name
  account_id = data.aws_caller_identity.current.account_id
  cognito_user_pool_arn = module.cognito.cognito_user_pool_arn
  profileimagetos3_function_name = module.lambda.profileimagetos3_function_name
  custom_domain_name = var.custom_domain_name
  api_cert_validation_arn = module.acm.api_cert_validation_arn
  user_pool_id = module.cognito.user_pool_id
  cognito_client_id = module.cognito.cognito_client_id
  complete_domain_name = var.complete_domain_name
  region = var.region
}

module "route53" {
  source = "./modules/route53"
  cloudfront_distribution_id = module.cloudfront.cloudfront_distribution_id
  domain_validation_options = flatten([
    module.acm.domain_validation_options, 
    module.acm.domain_validation_options_api
  ])
  ses_domain_identity_verification_token = module.ses.ses_domain_identity_verification_token
  route53_domain_name = var.route53_domain_name
  custom_domain_name = var.custom_domain_name
  regional_domain_name = module.api.regional_domain_name
  regional_zone_id = module.api.regional_zone_id
  custom_cognito_domain = var.custom_cognito_domain
  domain_validation_options_cognito = module.acm.domain_validation_options_cognito
  domain_validation_options_api = module.acm.domain_validation_options_api
  cognito_cloudfront_distribution_domain = module.cognito.cloudfront_distribution_domain
  cloudfront_distribution_arn = module.cognito.cloudfront_distribution_domain
}

module "acm" {
  source = "./modules/acm"   # Your ACM module source
  route53_domain_name = var.route53_domain_name
  
  providers = {
    aws = aws  # This override forces all resources in the ACM module to use ap-southeast-1.
    aws.us_east_1 = aws.us_east_1   # This override forces all resources in the ACM module to use us-east-1.
  }

  custom_domain_name = var.custom_domain_name
  custom_cognito_domain = var.custom_cognito_domain
  //validation_fqdns = module.route53.validation_fqdns
  
}

module "eventbridge" {
  source = "./modules/eventbridge"
  notification_handler_arn = module.lambda.notification_handler_arn
  eventbridge_invoke_lambda_role_arn = module.iam.eventbridge_invoke_lambda_role_arn
}

module "cloudwatch" {
  source = "./modules/cloudwatch"
  notification_handler_arn = module.lambda.notification_handler_arn
  zerefapi_id = module.api.zerefapi_id
  api_stage_name = module.api.api_stage_name
  task_consumer_function_name = module.lambda.task_consumer_function_name
  notification_consumer_function_name = module.lambda.notification_consumer_function_name
  notification_handler_function_name = module.lambda.notification_handler_function_name
  TaskHandler_function_name = module.lambda.TaskHandler_function_name
  profileimagetos3_function_name = module.lambda.profileimagetos3_function_name
  TokenHandlerCognito_function_name = module.lambda.TokenHandlerCognito_function_name
}

module "ses" {
  source = "./modules/ses"
  route53_domain_name = var.route53_domain_name
  ses_email_address = var.ses_email_address
}

module "codepipeline" {
  source = "./modules/codepipeline"
  github_owner = var.github_owner
  github_repo = var.github_repo
  github_branch = var.github_branch
  cp_role_arn = module.iam.cp_role_arn
  s3_bucket_arn_artifact = module.s3.s3_bucket_arn_artifact
  s3_bucket_name_artifact = module.s3.s3_bucket_name_artifact
  s3_bucket_my_bucket = module.s3.s3_bucket_my_bucket
  codebuild_project_name = module.codebuild.codebuild_project_name
  github_connection_arn = module.codepipeline.github_connection_arn
}


module "codebuild" {
  source = "./modules/codebuild"
  s3_bucket_my_bucket = module.s3.s3_bucket_my_bucket
  cb_role_arn = module.iam.cb_role_arn
  cloudfront_distribution_id = module.cloudfront.cloudfront_distribution_id
  cognito_client_id = module.cognito.cognito_client_id
  custom_cognito_domain = var.custom_cognito_domain
  identity_pool_id = module.cognito.identity_pool_id
  user_pool_id = module.cognito.user_pool_id
  custom_domain_name = var.custom_domain_name
  route53_domain_name = var.route53_domain_name
}

module "sqs" {
  source = "./modules/sqs"
}


resource "aws_route53_record" "alias_record" {
  zone_id = data.aws_route53_zone.shared_domain.zone_id
  name    = var.route53_domain_name
  type    = "A"

  alias {
    name                   = module.cloudfront.cloudfront_distribution_domain_name
    zone_id                = module.cloudfront.cloudfront_distribution_hosted_zone_id
    evaluate_target_health = false
  }
}
