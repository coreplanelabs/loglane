import type { LogoName } from "@loglane/logos/names";

// Whose logo stands for a model or a tool.

// A model's own name comes first: Claude on Bedrock is still Claude.
const MAKERS: ReadonlyArray<[RegExp, LogoName]> = [
  [/(^|[^a-z])claude/, "Anthropic"],
  [/(^|[^a-z])(gpt|chatgpt|o[1-9](?![a-z0-9])|text-embedding-|dall-e|whisper)/, "Openai"],
  [/(^|[^a-z])(gemini|gemma|lyria)|^deep-research/, "GoogleGemini"],
  [/(^|[^a-z])(mistral|mixtral|codestral|ministral|magistral|devstral|pixtral|voxtral)/, "Mistral"],
  [/(^|[^a-z])deepseek/, "Deepseek"],
  [/(^|[^a-z])grok/, "Xai"],
  // Before Llama: Nvidia names its versions of it llama-nemotron.
  [/nemotron|(^|[^a-z])nvidia/, "Nvidia"],
  [/(^|[^a-z])(llama|muse-)/, "Meta"],
  [/(^|[^a-z])(qwen|qwq)/, "Qwen"],
  [/(^|[^a-z])(kimi|moonshot)/, "Kimi"],
  [/(^|[^a-z])(glm|chatglm|zhipu|z-?ai[^a-z])/, "Zai"],
  [/(^|[^a-z])minimax/, "Minimax"],
  [/(^|[^a-z])(bytedance|doubao|seed-[0-9])/, "Bytedance"],
  [/(^|[^a-z])(tencent|hunyuan|hy[0-9])/, "Tencent"],
  [/(^|[^a-z])(xiaomi|mimo-)/, "Xiaomimimo"],
  [/(^|[^a-z])(stepfun|step-[0-9])/, "Stepfun"],
  [/(^|[^a-z])(baidu|ernie)/, "Baidu"],
  [/(^|[^a-z])(upstage|solar-(mini|pro))/, "Upstage"],
  [/(^|[^a-z])(command-|cohere|c4ai)/, "Cohere"],
  [/(^|[^a-z])sonar/, "Perplexity"],
  // Not every nova: Deepgram has a nova-3.
  [/(^|[^a-z])(amazon[./]|nova-(micro|lite|pro|premier))/, "Aws"],
  [/(^|[^a-z])phi-?[1-9]/, "Microsoft"],
  [/(^|[^a-z])granite/, "Ibm"],
];
const PROVIDERS: ReadonlyArray<[RegExp, LogoName]> = [
  [/anthropic/, "Anthropic"],
  [/azure/, "AzureOpenai"],
  [/openai/, "Openai"],
  [/bedrock/, "AwsBedrock"],
  [/gemini|vertex|google|gcp/, "GoogleGemini"],
  [/mistral/, "Mistral"],
  [/deepseek/, "Deepseek"],
  [/x[._-]?ai/, "Xai"],
  [/cohere/, "Cohere"],
  [/groq/, "Groq"],
  [/perplexity/, "Perplexity"],
  [/ollama/, "Ollama"],
  [/openrouter/, "Openrouter"],
  [/together/, "TogetherAi"],
  [/replicate/, "Replicate"],
  [/hugging/, "HuggingFace"],
  [/workers-?ai|cloudflare/, "CloudflareAi"],
  [/watsonx|ibm/, "Ibm"],
  [/fireworks/, "Fireworks"],
  [/cerebras/, "Cerebras"],
  [/alibaba|dashscope|qwen/, "Qwen"],
  [/moonshot/, "Kimi"],
  [/zhipu|(^|[^a-z])z[._-]?ai/, "Zai"],
  [/nvidia/, "Nvidia"],
  [/minimax/, "Minimax"],
];
export function modelLogo(model: string | null | undefined, provider?: string | null): LogoName | null {
  const find = (rules: typeof MAKERS, text: string | null | undefined) => (text ? rules.find(([pattern]) => pattern.test(text.toLowerCase()))?.[1] : undefined);
  return find(MAKERS, model) ?? find(PROVIDERS, provider) ?? null;
}

// Tools of a known product, by a word of their name: slack_read_channel, mcp__github__get_commit.
const TOOLS: Record<string, LogoName> = {
  slack: "Slack",
  github: "Github",
  stripe: "Stripe",
  notion: "Notion",
  linear: "Linear",
  cloudflare: "Cloudflare",
  sentry: "Sentry",
  datadog: "Datadog",
  discord: "Discord",
  hubspot: "Hubspot",
  intercom: "Intercom",
  postgres: "Postgresql",
  resend: "Resend",
  salesforce: "Salesforce",
  shopify: "Shopify",
  supabase: "Supabase",
  twilio: "Twilio",
  vercel: "Vercel",
  zendesk: "Zendesk",
};
export function toolLogo(tool: string | null | undefined): LogoName | null {
  for (const word of (tool ?? "").toLowerCase().split(/[^a-z0-9]+/)) if (Object.hasOwn(TOOLS, word)) return TOOLS[word] ?? null;
  return null;
}
