import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Tesseract requests both languages by their fixed names from one directory.
function invoiceLanguages(): Plugin {
  const files = new Map(["kor", "eng"].map(lang => [
    "ocr/v1/" + lang + ".traineddata.gz",
    new URL("./node_modules/@tesseract.js-data/" + lang + "/4.0.0_best_int/" + lang + ".traineddata.gz", import.meta.url)
  ]));
  return {
    name: "invoice-languages",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = files.get(req.url?.slice(1) ?? "");
        if (!path) return next();
        res.setHeader("Content-Type", "application/gzip");
        res.end(readFileSync(path));
      });
    },
    generateBundle() {
      for (const [fileName, path] of files) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(path) });
      }
    },
  };
}

const agentScript = readFileSync(
  new URL("./windows-agent-production/PharmFarm-Agent.ps1", import.meta.url),
  "utf8",
);
const agentVersion = agentScript.match(/\$AgentVersion\s*=\s*["']([^"']+)["']/)?.[1];
if (!agentVersion) throw new Error("Unable to determine agent release version");
const agentPackage = readFileSync(
  new URL("./public/pharmfarm-agent-production.zip", import.meta.url),
);
const agentReleaseSha256 = createHash("sha256").update(agentPackage).digest("hex");

export default defineConfig({
  plugins: [react(), invoiceLanguages()],
  define: {
    __AGENT_RELEASE_VERSION__: JSON.stringify(agentVersion),
    __AGENT_RELEASE_SHA256__: JSON.stringify(agentReleaseSha256),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __APP_COMMIT_SHA__: JSON.stringify(
      process.env.VERCEL_GIT_COMMIT_SHA ||
        process.env.GITHUB_SHA ||
        process.env.COMMIT_SHA ||
        "",
    ),
  },
});
