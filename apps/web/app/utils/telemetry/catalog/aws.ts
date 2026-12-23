import {
  AudioLinesIcon,
  BrainIcon,
  CloudIcon,
  ContainerIcon,
  DatabaseIcon,
  EyeIcon,
  GlobeIcon,
  KeyIcon,
  LanguagesIcon,
  MapPinIcon,
  MessageSquareTextIcon,
  MicIcon,
  NetworkIcon,
  RadioIcon,
  ScanTextIcon,
  SentIcon,
  ServerIcon,
  ShieldCheckIcon,
  ZapIcon,
} from "~/utils/icons";
import {
  AWS_API,
  awsQueries,
  cacheQueries,
  count,
  databaseQueries,
  eq,
  HTTP_CLIENT,
  httpApiQueries,
  includes,
  inGroup,
  isIn,
  messagingQueries,
  p95,
  SPANS,
  type Spec,
  service,
  serverHost,
  startsWith,
} from "./builders";

// More AWS services. Most are read through the AWS SDK's spans (rpc.system aws-api, rpc.service the service's id,
// under each spelling the SDKs give it: "Route 53" in JavaScript and Python, "Route53" in Java and Go). The managed
// databases, brokers and caches are read through their clients' spans, by the host the client connects to.

// Calls of some methods of a service, per calling service: how often each reads a parameter, a config, a model.
const readsByService = (services: string[], methods: string[], title: string, description: string): Spec => ({
  id: "reads-by-service",
  title,
  description,
  filters: [SPANS, AWS_API, isIn("rpc.service", ...services), isIn("rpc.method", ...methods)],
  calculations: [count, p95],
  groupBy: ["$metadata.service", "rpc.method"],
  top: count,
});

const SSM = ["SSM", "Ssm"];
const LAMBDA_API = ["Lambda"];
const SAGEMAKER = ["SageMaker Runtime", "SageMakerRuntime"];
const KEYSPACES = startsWith("server.address", "cassandra.");
const MSK = includes("server.address", ".kafka.");
const AMAZON_MQ = includes("server.address", ".mq.");
const MEMORYDB = serverHost("memorydb.amazonaws.com");
const DSQL = includes("server.address", ".dsql.");
const APPSYNC = includes("$span.target", "appsync-api");

export const MORE_AWS_SERVICES = inGroup(
  "AWS",
  service("lambda-api", "Lambda Invoke", { logo: "AwsLambda", icon: ZapIcon, keywords: ["aws", "amazon", "invoke", "function", "serverless"] }, [
    ...awsQueries(LAMBDA_API, "Lambda", { key: "faas.invoked_name", label: "functions" }),
    {
      id: "throttles",
      title: "Throttled invocations",
      description: "Invoke calls refused with 429: the function hit its concurrency limit.",
      filters: [SPANS, AWS_API, isIn("rpc.service", ...LAMBDA_API), eq("$metadata.statusCode", "429", "number")],
      groupBy: ["faas.invoked_name"],
      top: count,
    },
  ]),
  service("ssm", "Systems Manager", { logo: "AwsSystemsManager", icon: KeyIcon, keywords: ["aws", "amazon", "ssm", "parameter store", "config"] }, [
    ...awsQueries(SSM, "Systems Manager"),
    readsByService(
      SSM,
      ["GetParameter", "GetParameters", "GetParametersByPath"],
      "Parameter reads by service",
      "Parameter Store reads per service: one reading on every request should cache.",
    ),
  ]),
  service(
    "appconfig",
    "AppConfig",
    { logo: "AwsSystemsManager", icon: KeyIcon, keywords: ["aws", "amazon", "feature flags", "config"] },
    awsQueries(["AppConfig", "AppConfigData", "AppConfig Data"], "AppConfig"),
  ),
  service(
    "eventbridge-scheduler",
    "EventBridge Scheduler",
    { logo: "AwsEventbridge", icon: CloudIcon, keywords: ["aws", "amazon", "schedule", "cron"] },
    awsQueries(["Scheduler"], "EventBridge Scheduler"),
  ),
  service(
    "dynamodb-streams",
    "DynamoDB Streams",
    { logo: "AwsDynamodb", icon: SentIcon, keywords: ["aws", "amazon", "stream", "cdc"] },
    awsQueries(["DynamoDB Streams", "DynamoDBStreams", "DynamoDbStreams"], "DynamoDB Streams"),
  ),
  service("cloudfront", "CloudFront", { logo: "AwsCloudfront", icon: GlobeIcon, keywords: ["aws", "amazon", "cdn", "invalidation"] }, [
    ...awsQueries(["CloudFront"], "CloudFront"),
    readsByService(["CloudFront"], ["CreateInvalidation"], "Invalidations by service", "Cache invalidations each service creates."),
  ]),
  service("route53", "Route 53", { logo: "AwsRoute53", icon: GlobeIcon, keywords: ["aws", "amazon", "dns"] }, awsQueries(["Route 53", "Route53"], "Route 53")),
  service(
    "elb",
    "Elastic Load Balancing",
    { logo: "AwsElb", icon: NetworkIcon, keywords: ["aws", "amazon", "alb", "nlb", "load balancer"] },
    awsQueries(["Elastic Load Balancing v2", "ElasticLoadBalancingV2", "Elastic Load Balancing"], "Elastic Load Balancing"),
  ),
  service(
    "acm",
    "Certificate Manager",
    { logo: "AwsCertificateManager", icon: ShieldCheckIcon, keywords: ["aws", "amazon", "acm", "tls", "ssl"] },
    awsQueries(["ACM", "Acm"], "ACM"),
  ),
  service("waf", "WAF", { logo: "AwsWaf", icon: ShieldCheckIcon, keywords: ["aws", "amazon", "firewall", "security"] }, awsQueries(["WAFV2", "Wafv2"], "WAF")),
  service("ecr", "ECR", { logo: "AwsEcr", icon: ContainerIcon, keywords: ["aws", "amazon", "registry", "images", "containers"] }, awsQueries(["ECR", "Ecr"], "ECR")),
  service("aws-batch", "Batch", { logo: "AwsBatch", icon: ServerIcon, keywords: ["aws", "amazon", "jobs"] }, awsQueries(["Batch"], "Batch")),
  service("glue", "Glue", { logo: "AwsGlue", icon: DatabaseIcon, keywords: ["aws", "amazon", "etl", "catalog"] }, awsQueries(["Glue"], "Glue")),
  service(
    "cloudformation",
    "CloudFormation",
    { logo: "AwsCloudformation", icon: CloudIcon, keywords: ["aws", "amazon", "infrastructure", "stacks"] },
    awsQueries(["CloudFormation"], "CloudFormation"),
  ),
  service(
    "codebuild",
    "CodeBuild and CodePipeline",
    { logo: "AwsCodebuild", icon: ServerIcon, keywords: ["aws", "amazon", "ci", "cd", "deploy"] },
    awsQueries(["CodeBuild", "CodePipeline", "CodeDeploy"], "CodeBuild and CodePipeline"),
  ),
  service("xray", "X-Ray", { logo: "AwsXray", icon: NetworkIcon, keywords: ["aws", "amazon", "tracing"] }, awsQueries(["XRay", "X-Ray"], "X-Ray")),
  service(
    "timestream",
    "Timestream",
    { logo: "AwsTimestream", icon: DatabaseIcon, keywords: ["aws", "amazon", "time series"] },
    awsQueries(["Timestream Write", "Timestream Query", "TimestreamWrite", "TimestreamQuery"], "Timestream"),
  ),
  service(
    "iot",
    "IoT Core",
    { logo: "AwsIotCore", icon: RadioIcon, keywords: ["aws", "amazon", "iot", "mqtt", "devices"] },
    awsQueries(["IoT Data Plane", "IoTDataPlane", "IotDataPlane", "IoT"], "IoT Core"),
  ),
  service(
    "location",
    "Location Service",
    { logo: "AwsLocationService", icon: MapPinIcon, keywords: ["aws", "amazon", "maps", "geocoding"] },
    awsQueries(["Location"], "Location Service"),
  ),
  service("sagemaker", "SageMaker", { logo: "AwsSagemaker", icon: BrainIcon, keywords: ["aws", "amazon", "ml", "inference", "endpoint"] }, [
    ...awsQueries(SAGEMAKER, "SageMaker"),
    readsByService(SAGEMAKER, ["InvokeEndpoint", "InvokeEndpointAsync", "InvokeEndpointWithResponseStream"], "Endpoint calls by service", "Model endpoint calls per service."),
  ]),
  service("textract", "Textract", { logo: "AwsTextract", icon: ScanTextIcon, keywords: ["aws", "amazon", "ocr", "documents"] }, awsQueries(["Textract"], "Textract")),
  service(
    "rekognition",
    "Rekognition",
    { logo: "AwsRekognition", icon: EyeIcon, keywords: ["aws", "amazon", "vision", "images", "faces"] },
    awsQueries(["Rekognition"], "Rekognition"),
  ),
  service(
    "comprehend",
    "Comprehend",
    { logo: "AwsComprehend", icon: MessageSquareTextIcon, keywords: ["aws", "amazon", "nlp", "sentiment"] },
    awsQueries(["Comprehend"], "Comprehend"),
  ),
  service("translate", "Translate", { logo: "AwsTranslate", icon: LanguagesIcon, keywords: ["aws", "amazon", "translation", "languages"] }, awsQueries(["Translate"], "Translate")),
  service("polly", "Polly", { logo: "AwsPolly", icon: AudioLinesIcon, keywords: ["aws", "amazon", "speech", "tts"] }, awsQueries(["Polly"], "Polly")),
  service("transcribe", "Transcribe", { logo: "AwsTranscribe", icon: MicIcon, keywords: ["aws", "amazon", "speech", "stt"] }, awsQueries(["Transcribe"], "Transcribe")),
  service(
    "appsync",
    "AppSync",
    { base: [...HTTP_CLIENT, APPSYNC], logo: "AwsAppsync", icon: NetworkIcon, keywords: ["aws", "amazon", "graphql"] },
    httpApiQueries(APPSYNC, "AppSync"),
  ),
  service(
    "keyspaces",
    "Keyspaces",
    { base: [SPANS, KEYSPACES], logo: "AwsKeyspaces", icon: DatabaseIcon, keywords: ["aws", "amazon", "cassandra", "cql"] },
    databaseQueries(KEYSPACES, "Keyspaces"),
  ),
  service(
    "aurora-dsql",
    "Aurora DSQL",
    { base: [SPANS, DSQL], logo: "AwsAurora", icon: DatabaseIcon, keywords: ["aws", "amazon", "postgres", "distributed"] },
    databaseQueries(DSQL, "Aurora DSQL"),
  ),
  service(
    "memorydb",
    "MemoryDB",
    { base: [SPANS, MEMORYDB], logo: "AwsElasticache", icon: DatabaseIcon, keywords: ["aws", "amazon", "redis", "valkey"] },
    cacheQueries([MEMORYDB], "MemoryDB"),
  ),
  service("msk", "MSK", { base: [SPANS, MSK], logo: "AwsMsk", icon: SentIcon, keywords: ["aws", "amazon", "kafka", "streaming"] }, messagingQueries(MSK, "MSK", "topic")),
  service(
    "amazon-mq",
    "Amazon MQ",
    { base: [SPANS, AMAZON_MQ], logo: "AwsMq", icon: SentIcon, keywords: ["aws", "amazon", "rabbitmq", "activemq", "broker"] },
    messagingQueries(AMAZON_MQ, "Amazon MQ", "queue"),
  ),
);
