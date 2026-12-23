import type { LogoName } from "@loglane/logos";
import { CreditCardIcon, GlobeIcon, LandmarkIcon, MailIcon } from "~/utils/icons";
import { count, eq, HTTP_CLIENT, httpApiQueries, host, inGroup, p95, type Spec, service, startsWith, totalTime } from "./builders";

// Outside APIs, by the host your services call: each gets the questions asked of any API, and the ones its own
// endpoints answer.

// An API with no logo in @loglane/logos gets an icon of what it does: payments, banking, email.
type Api = { id: string; name: string; domain: string; logo?: LogoName; darkLogo?: LogoName; icon?: string; keywords: string[]; extra?: Spec[] };

// Calls to one endpoint family of an API, by its path prefix.
const endpoint = (domain: string, id: string, title: string, description: string, prefix: string, method = "POST"): Spec => ({
  id,
  title,
  description,
  filters: [...HTTP_CLIENT, host(domain), eq("$span.method", method), startsWith("$span.route", prefix)],
  calculations: [count, p95, totalTime],
  groupBy: ["$metadata.service"],
  top: count,
});

const APIS: Api[] = [
  {
    id: "stripe",
    name: "Stripe",
    domain: "api.stripe.com",
    logo: "Stripe",
    keywords: ["payments", "billing"],
    extra: [
      endpoint("api.stripe.com", "payment-intents", "PaymentIntents created", "POST /v1/payment_intents per service, with their p95.", "/v1/payment_intents"),
      endpoint("api.stripe.com", "checkout", "Checkout Sessions created", "POST /v1/checkout/sessions per service, with their p95.", "/v1/checkout/sessions"),
      endpoint("api.stripe.com", "customers", "Customers created and updated", "POST /v1/customers per service, with their p95.", "/v1/customers"),
      endpoint("api.stripe.com", "subscriptions", "Subscription changes", "POST /v1/subscriptions per service, with their p95.", "/v1/subscriptions"),
      endpoint("api.stripe.com", "refunds", "Refunds", "POST /v1/refunds per service, with their p95.", "/v1/refunds"),
      endpoint("api.stripe.com", "listing", "List calls", "GET list endpoints like /v1/charges: paged, and counted against the rate limit.", "/v1/", "GET"),
    ],
  },
  { id: "paypal", name: "PayPal", domain: "paypal.com", logo: "Paypal", keywords: ["payments"] },
  { id: "adyen", name: "Adyen", domain: "adyen.com", icon: CreditCardIcon, keywords: ["payments"] },
  { id: "plaid", name: "Plaid", domain: "plaid.com", icon: LandmarkIcon, keywords: ["banking", "fintech"] },
  { id: "shopify", name: "Shopify", domain: "myshopify.com", logo: "Shopify", keywords: ["ecommerce", "commerce"] },
  {
    id: "twilio",
    name: "Twilio",
    domain: "api.twilio.com",
    logo: "Twilio",
    keywords: ["sms", "voice", "messaging"],
    extra: [endpoint("api.twilio.com", "messages", "Messages sent", "SMS and WhatsApp sends (POST …/Messages.json) per service.", "/2010-04-01/Accounts")],
  },
  {
    id: "sendgrid",
    name: "SendGrid",
    domain: "api.sendgrid.com",
    logo: "Sendgrid",
    keywords: ["email"],
    extra: [endpoint("api.sendgrid.com", "mail-send", "Emails sent", "POST /v3/mail/send per service, with their p95.", "/v3/mail/send")],
  },
  {
    id: "resend",
    name: "Resend",
    domain: "api.resend.com",
    logo: "Resend",
    keywords: ["email"],
    extra: [endpoint("api.resend.com", "emails", "Emails sent", "POST /emails per service, with their p95.", "/emails")],
  },
  { id: "mailgun", name: "Mailgun", domain: "mailgun.net", logo: "Mailgun", keywords: ["email"] },
  {
    id: "postmark",
    icon: MailIcon,
    name: "Postmark",
    domain: "api.postmarkapp.com",
    keywords: ["email"],
    extra: [endpoint("api.postmarkapp.com", "email", "Emails sent", "POST /email per service, with their p95.", "/email")],
  },
  {
    id: "slack",
    name: "Slack",
    domain: "slack.com",
    logo: "Slack",
    keywords: ["chat", "notifications"],
    extra: [endpoint("slack.com", "post-message", "Messages posted", "chat.postMessage per service, with their p95.", "/api/chat.postMessage")],
  },
  { id: "discord", name: "Discord", domain: "discord.com", logo: "Discord", keywords: ["chat", "bot"] },
  { id: "telegram", name: "Telegram", domain: "api.telegram.org", logo: "Telegram", keywords: ["chat", "bot"] },
  { id: "meta-graph", name: "Meta Graph API", domain: "graph.facebook.com", logo: "Meta", keywords: ["facebook", "instagram", "whatsapp"] },
  { id: "github", name: "GitHub", domain: "api.github.com", logo: "Github", keywords: ["git", "code"] },
  { id: "linear", name: "Linear", domain: "api.linear.app", logo: "Linear", keywords: ["issues", "graphql"] },
  { id: "notion", name: "Notion", domain: "api.notion.com", logo: "Notion", keywords: ["docs"] },
  { id: "hubspot", name: "HubSpot", domain: "api.hubapi.com", logo: "Hubspot", keywords: ["crm", "marketing"] },
  { id: "salesforce", name: "Salesforce", domain: "salesforce.com", logo: "Salesforce", keywords: ["crm"] },
  { id: "intercom", name: "Intercom", domain: "api.intercom.io", logo: "Intercom", keywords: ["support", "chat"] },
  { id: "zendesk", name: "Zendesk", domain: "zendesk.com", logo: "Zendesk", keywords: ["support", "tickets"] },
  { id: "auth0", name: "Auth0", domain: "auth0.com", logo: "Auth0", keywords: ["auth", "identity", "login"] },
  { id: "clerk", name: "Clerk", domain: "api.clerk.com", logo: "Clerk", keywords: ["auth", "identity", "users"] },
  { id: "okta", name: "Okta", domain: "okta.com", logo: "Okta", keywords: ["auth", "identity", "sso"] },
  { id: "workos", name: "WorkOS", domain: "api.workos.com", logo: "Workos", keywords: ["auth", "sso"] },
  { id: "segment", name: "Segment", domain: "api.segment.io", logo: "Segment", keywords: ["analytics", "events"] },
  { id: "posthog", name: "PostHog", domain: "posthog.com", logo: "Posthog", keywords: ["analytics", "feature flags"] },
  { id: "mixpanel", name: "Mixpanel", domain: "mixpanel.com", logo: "Mixpanel", keywords: ["analytics"] },
  { id: "amplitude", name: "Amplitude", domain: "amplitude.com", logo: "Amplitude", keywords: ["analytics"] },
  { id: "launchdarkly", name: "LaunchDarkly", domain: "launchdarkly.com", logo: "Launchdarkly", keywords: ["feature flags"] },
  { id: "sentry", name: "Sentry", domain: "sentry.io", logo: "Sentry", keywords: ["errors", "monitoring"] },
  { id: "datadog", name: "Datadog", domain: "datadoghq.com", logo: "Datadog", keywords: ["monitoring", "metrics"] },
  { id: "apns", name: "Apple Push", domain: "push.apple.com", logo: "Apple", keywords: ["apns", "notifications", "ios"] },
  { id: "fcm", name: "Firebase Cloud Messaging", domain: "fcm.googleapis.com", logo: "Firebase", keywords: ["push", "notifications", "android", "firebase"] },
  { id: "google-maps", name: "Google Maps", domain: "maps.googleapis.com", logo: "Google", keywords: ["maps", "geocoding", "places"] },
  { id: "mapbox", name: "Mapbox", domain: "api.mapbox.com", logo: "Mapbox", keywords: ["maps", "geocoding"] },
  { id: "cloudinary", name: "Cloudinary", domain: "cloudinary.com", logo: "Cloudinary", keywords: ["images", "media"] },
  { id: "contentful", name: "Contentful", domain: "contentful.com", logo: "Contentful", keywords: ["cms", "content"] },
  { id: "sanity", name: "Sanity", domain: "sanity.io", logo: "Sanity", keywords: ["cms", "content"] },
  { id: "vercel-api", name: "Vercel API", domain: "api.vercel.com", logo: "Vercel", keywords: ["deployments"] },
];

export const API_SERVICES = inGroup(
  "Third-party APIs",
  ...APIS.map((api) =>
    service(`api-${api.id}`, api.name, { logo: api.logo, darkLogo: api.darkLogo, icon: api.icon ?? GlobeIcon, keywords: ["api", ...api.keywords] }, [
      ...httpApiQueries(host(api.domain), api.name),
      ...(api.extra ?? []),
    ]),
  ),
);
