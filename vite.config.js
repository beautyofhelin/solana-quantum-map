import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const site = JSON.parse(readFileSync(new URL("./data/site.json", import.meta.url), "utf8"));
const siteUrl = String(site.siteUrl || "").trim().replace(/\/+$/, "");

function absoluteSiteTags() {
  return {
    name: "absolute-site-tags",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        if (!/^https:\/\//i.test(siteUrl)) return html;
        const image = `${siteUrl}/og.jpg`;
        let next = html
          .replaceAll("/solana-quantum-map/og.jpg", image)
          .replaceAll("./og.jpg", image)
          .replaceAll("\"/og.jpg\"", `"${image}"`);
        if (!next.includes('rel="canonical"')) {
          next = next.replace(
            "</title>",
            `</title>\n    <link rel="canonical" href="${siteUrl}/" />\n    <meta property="og:url" content="${siteUrl}/" />`,
          );
        }
        return next;
      },
    },
  };
}

export default defineConfig({
  base: "/solana-quantum-map/",
  plugins: [absoluteSiteTags()],
  build: {
    assetsDir: "assets",
    sourcemap: false,
  },
});
