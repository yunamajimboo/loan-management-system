import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  experimental: { serverActions: { bodySizeLimit: "6mb" } }, // QR pictures of up to 5 MB
  serverExternalPackages: ["pg", "nodemailer", "pdfkit", "sharp"],
  outputFileTracingIncludes: { "/admin/reports/*/download": ["./assets/fonts/*.ttf"] },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    }];
  },
};
export default config;
