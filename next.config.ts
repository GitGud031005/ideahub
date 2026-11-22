import type { NextConfig } from "next";
import { MEETING_PATH } from "./src/lib/meeting";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async redirects() {
    return [{ source: "/ideas/:id/meeting", destination: MEETING_PATH, permanent: false }];
  },
  async headers() {
    return [{ source: "/(.*)", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ] }, { source: MEETING_PATH, headers: [
      { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
      { key: "Cache-Control", value: "private, no-store" },
    ] }, { source:"/sw.js", headers:[{key:"Cache-Control",value:"no-cache, max-age=0, must-revalidate"}] }];
  },
};
export default config;
