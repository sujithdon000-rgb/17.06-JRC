import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { getEmailGatewayPublicStatus, processEmailAction } from "./api/_email";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function localApiMiddleware(mode: string): Plugin {
  return {
    name: "jrc-local-api-middleware",
    configureServer(server) {
      const env = loadEnv(mode, process.cwd(), "");
      const envOverride = {
        gmailUser: env.GMAIL_USER,
        gmailAppPassword: env.GMAIL_APP_PASSWORD,
        ownerAlertEmail: env.OWNER_ALERT_EMAIL,
      };

      server.middlewares.use("/api/send-email", async (req, res) => {
        res.setHeader("Content-Type", "application/json");

        if (req.method === "GET") {
          res.statusCode = 200;
          res.end(JSON.stringify(getEmailGatewayPublicStatus(envOverride)));
          return;
        }

        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end(JSON.stringify({ success: false, error: "Method Not Allowed" }));
          return;
        }

        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const rawBody = Buffer.concat(chunks).toString("utf8");
          const body = rawBody ? JSON.parse(rawBody) : {};
          const result = await processEmailAction(body, envOverride);
          res.statusCode = result.statusCode;
          res.end(JSON.stringify(result.payload));
        } catch (err: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ success: false, error: err?.message || "Email middleware error" }));
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), localApiMiddleware(mode)],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ["react", "react-dom"],
          supabase: ["@supabase/supabase-js"],
          motion: ["framer-motion"],
        },
      },
    },
  },
}));
