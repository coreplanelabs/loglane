interface UserAgentInfo {
  deviceType: string;
  browser: {
    name: string;
    version: string;
  };
  os: {
    name: string;
    version: string;
  };
}

const getDeviceType = (ua: string): string => {
  // API Clients & Developer Tools
  if (/insomnia/i.test(ua)) return "insomnia";
  if (/postman/i.test(ua)) return "postman";
  if (/curl/i.test(ua)) return "curl";
  if (/wget/i.test(ua)) return "wget";
  if (/axios/i.test(ua)) return "axios";
  if (/fetch/i.test(ua)) return "fetch";
  if (/okhttp/i.test(ua)) return "okhttp";
  if (/got/i.test(ua)) return "got";
  if (/superagent/i.test(ua)) return "superagent";
  if (/request/i.test(ua)) return "request";
  if (/HttpClient/i.test(ua)) return "httpclient";

  // Bot Detection
  if (/bot|crawler|spider|lighthouse|pagespeed/i.test(ua)) return "bot";

  // Regular Device Types
  if (/tablet|ipad|playbook|silk/i.test(ua)) return "tablet";
  if (/mobile|iphone|ipod|android|blackberry|opera mini|opera mobi/i.test(ua)) return "mobile";

  // Default to desktop if no other match
  return "desktop";
};

const getBrowser = (ua: string) => {
  const patterns = [
    // Development Environments & Runtimes
    { name: "Node.js", pattern: /\bnode\/v?([\d.]+)/i },
    { name: "Node.js", pattern: /\bnodejs\/([\d.]+)/i },
    { name: "Deno", pattern: /\bdeno\/([\d.]+)/i },
    { name: "Bun", pattern: /\bbun\/([\d.]+)/i },
    { name: "Python", pattern: /\bpython\/([\d.]+)/i },
    { name: "Ruby", pattern: /\bruby\/([\d.]+)/i },
    { name: "PHP", pattern: /\bphp\/([\d.]+)/i },
    { name: "Java", pattern: /\bjava\/([\d.]+)/i },
    { name: "Go", pattern: /\bgo(?:-http-client)?\/([\d.]+)/i },

    // Cloud Platforms & Workers
    { name: "AWS Lambda", pattern: /aws-sdk|lambda/i },
    { name: "Cloudflare Worker", pattern: /cloudflare-worker|cf-worker/i },
    { name: "Google Cloud", pattern: /google-cloud|gcloud/i },
    { name: "Azure Functions", pattern: /azure-functions|azure/i },

    // Frameworks
    { name: "Laravel", pattern: /laravel/i },
    { name: "Django", pattern: /django/i },
    { name: "Rails", pattern: /rails/i },
    { name: "Express", pattern: /express/i },
    { name: "Spring", pattern: /spring/i },

    // API Development Tools
    { name: "Insomnia", pattern: /\binsomnia\/([\d.]+)/i },
    { name: "Postman", pattern: /\bpostman(?:runtime)?\/([\d.]+)/i },
    { name: "cURL", pattern: /\bcurl\/([\d.]+)/i },
    { name: "Wget", pattern: /\bwget\/([\d.]+)/i },

    // HTTP Libraries
    { name: "Axios", pattern: /\baxios\/([\d.]+)/i },
    { name: "Fetch", pattern: /\bfetch\/([\d.]+)/i },
    { name: "OkHttp", pattern: /\bokhttp\/([\d.]+)/i },
    { name: "Got", pattern: /\bgot\/([\d.]+)/i },

    // Traditional Browsers
    // Edge and Opera also name Chrome, and Chrome also names Safari.
    { name: "Edge", pattern: /Edg(?:A|iOS)?\/([\d.]+)/ },
    { name: "Opera", pattern: /(?:Opera|OPR)\/([\d.]+)/ },
    { name: "Chrome", pattern: /(?:Chrome|CriOS)\/([\d.]+)/ },
    { name: "Firefox", pattern: /(?:Firefox|FxiOS)\/([\d.]+)/ },
    { name: "Safari", pattern: /Version\/([\d.]+).*Safari/ },
  ];

  for (const item of patterns) {
    const match = ua.match(item.pattern);
    if (match) {
      return {
        name: item.name,
        version: match[1] || "",
      };
    }
  }

  return {
    name: "",
    version: "",
  };
};

const getOS = (ua: string) => {
  const patterns = [
    // Cloud & Serverless Environments
    { name: "AWS Lambda", pattern: /aws-lambda/i },
    { name: "Cloudflare Workers", pattern: /cloudflare-worker/i },
    { name: "Google Cloud Functions", pattern: /google-cloud-functions/i },
    { name: "Azure Functions", pattern: /azure-functions/i },

    // Container & Virtual Environments
    { name: "Docker", pattern: /docker/i },
    { name: "Kubernetes", pattern: /kubernetes/i },

    // CI/CD Environments
    { name: "GitHub Actions", pattern: /github-actions/i },
    { name: "Jenkins", pattern: /jenkins/i },
    { name: "CircleCI", pattern: /circleci/i },

    // Traditional Operating Systems
    { name: "iOS", pattern: /(?:iPhone|CPU) OS ([\d_]+)/ },
    { name: "Android", pattern: /Android ([\d.]+)/ },
    { name: "Mac OS", pattern: /Mac OS X ([\d._]+)/ },
    { name: "Windows", pattern: /Windows NT ([\d.]+)/ },
    // A distribution also names Linux.
    { name: "Ubuntu", pattern: /Ubuntu/i },
    { name: "Debian", pattern: /Debian/i },
    { name: "CentOS", pattern: /CentOS/i },
    { name: "Red Hat", pattern: /Red Hat/i },
    { name: "Linux", pattern: /Linux/ },
  ];

  for (const os of patterns) {
    const match = ua.match(os.pattern);
    if (match) {
      const version = match[1]?.replace(/_/g, ".") || "";
      return {
        name: os.name,
        version: version,
      };
    }
  }

  return {
    name: "",
    version: "",
  };
};

export function parseUserAgent(ua: string): UserAgentInfo {
  return {
    deviceType: getDeviceType(ua),
    browser: getBrowser(ua),
    os: getOS(ua),
  };
}
