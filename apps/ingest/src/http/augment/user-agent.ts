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
    { name: "Node.js", pattern: /node\/v?([\d.]+)/ },
    { name: "Node.js", pattern: /nodejs\/([\d.]+)/ },
    { name: "Deno", pattern: /deno\/([\d.]+)/ },
    { name: "Bun", pattern: /bun\/([\d.]+)/ },
    { name: "Python", pattern: /python\/([\d.]+)/ },
    { name: "Ruby", pattern: /ruby\/([\d.]+)/ },
    { name: "PHP", pattern: /php\/([\d.]+)/ },
    { name: "Java", pattern: /java\/([\d.]+)/ },
    { name: "Go", pattern: /go\/([\d.]+)/ },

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
    { name: "Insomnia", pattern: /insomnia\/([\d.]+)/ },
    { name: "Postman", pattern: /postman(\/|runtime\/)([\d.]+)?/ },
    { name: "cURL", pattern: /curl\/([\d.]+)/ },
    { name: "Wget", pattern: /wget\/([\d.]+)/ },

    // HTTP Libraries
    { name: "Axios", pattern: /axios\/([\d.]+)/ },
    { name: "Fetch", pattern: /fetch\/([\d.]+)/ },
    { name: "OkHttp", pattern: /okhttp\/([\d.]+)/ },
    { name: "Got", pattern: /got\/([\d.]+)/ },

    // Traditional Browsers
    { name: "Edge", pattern: /Edg\/([\d.]+)/ },
    { name: "Chrome", pattern: /Chrome\/([\d.]+)/ },
    { name: "Firefox", pattern: /Firefox\/([\d.]+)/ },
    { name: "Safari", pattern: /Version\/([\d.]+).*Safari/ },
    { name: "Opera", pattern: /(?:Opera|OPR)\/([\d.]+)/ },
  ];

  for (const item of patterns) {
    const match = ua.match(item.pattern);
    if (match) {
      return {
        name: item.name,
        version: match[1] || match[2] || "",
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
    { name: "iOS", pattern: /iPhone OS ([\d_]+)/ },
    { name: "Android", pattern: /Android ([\d.]+)/ },
    { name: "Mac OS", pattern: /Mac OS X ([\d._]+)/ },
    { name: "Windows", pattern: /Windows NT ([\d.]+)/ },
    { name: "Linux", pattern: /Linux/ },
    { name: "Ubuntu", pattern: /Ubuntu/i },
    { name: "Debian", pattern: /Debian/i },
    { name: "CentOS", pattern: /CentOS/i },
    { name: "Red Hat", pattern: /Red Hat/i },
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
