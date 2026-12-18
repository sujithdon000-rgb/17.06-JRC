import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Connect, type Plugin } from "vite";
import { getEmailGatewayPublicStatus, processEmailAction } from "./api/_email";
import {
  cancelShadowfaxOrder,
  checkShadowfaxServiceability,
  createShadowfaxForwardOrder,
  createShadowfaxReversePickup,
  getShadowfaxPublicStatus,
  processShadowfaxWebhook,
  trackShadowfaxOrder,
} from "./api/_shadowfax";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function readJsonBody(req: any): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const rawBody = Buffer.concat(chunks).toString("utf8");
  return rawBody ? JSON.parse(rawBody) : {};
}

function attachApiMiddlewares(middlewares: Connect.Server, mode: string) {
  const env = loadEnv(mode, process.cwd(), "");
  const emailOverride = {
    gmailUser: env.GMAIL_USER,
    gmailAppPassword: env.GMAIL_APP_PASSWORD,
    ownerAlertEmail: env.OWNER_ALERT_EMAIL,
  };
  const shadowfaxOverride = {
    token: env.SHADOWFAX_API_TOKEN,
    env: (env.SHADOWFAX_ENV === "staging" ? "staging" : "production") as "production" | "staging",
    supabaseUrl: env.VITE_SUPABASE_URL,
    supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY,
    webhookSecret: env.SHADOWFAX_WEBHOOK_SECRET,
    email: emailOverride,
  };

  middlewares.use("/api/send-email", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET") {
      res.statusCode = 200;
      res.end(JSON.stringify(getEmailGatewayPublicStatus(emailOverride)));
      return;
    }
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end(JSON.stringify({ success: false, error: "Method Not Allowed" }));
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = await processEmailAction(body, emailOverride);
      res.statusCode = result.statusCode;
      res.end(JSON.stringify(result.payload));
    } catch (err: any) {
      res.statusCode = 500;
      res.end(JSON.stringify({ success: false, error: err?.message || "Email middleware error" }));
    }
  });

  middlewares.use("/api/shadowfax-webhook", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET") {
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, message: "Shadowfax 360 webhook endpoint is ready." }));
      return;
    }
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end(JSON.stringify({ success: false, error: "Method Not Allowed" }));
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = await processShadowfaxWebhook(body, req.headers?.authorization as string | undefined, shadowfaxOverride);
      res.statusCode = result.statusCode;
      res.end(JSON.stringify(result.payload));
    } catch (err: any) {
      res.statusCode = 200;
      res.end(JSON.stringify({ success: false, error: err?.message || "Webhook error" }));
    }
  });

  middlewares.use("/api/shadowfax", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET") {
      res.statusCode = 200;
      res.end(JSON.stringify(getShadowfaxPublicStatus(shadowfaxOverride)));
      return;
    }
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end(JSON.stringify({ success: false, error: "Method Not Allowed" }));
      return;
    }
    try {
      const body = await readJsonBody(req);
      if (body.action === "serviceability") {
        const result = await checkShadowfaxServiceability(body.pincode || "", body.service || "customer_delivery", shadowfaxOverride);
        res.statusCode = result.statusCode;
        res.end(JSON.stringify(result.payload));
        return;
      }
      if (body.action === "create_order") {
        const result = await createShadowfaxForwardOrder(body.order, body.warehouse, shadowfaxOverride);
        res.statusCode = result.statusCode;
        res.end(JSON.stringify(result.payload));
        return;
      }
      if (body.action === "reverse_pickup") {
        const result = await createShadowfaxReversePickup(body.reverseRequest, body.warehouse, shadowfaxOverride);
        res.statusCode = result.statusCode;
        res.end(JSON.stringify(result.payload));
        return;
      }
      if (body.action === "track") {
        const result = await trackShadowfaxOrder(body.awbNumber || "", shadowfaxOverride);
        res.statusCode = result.statusCode;
        res.end(JSON.stringify(result.payload));
        return;
      }
      if (body.action === "cancel") {
        const result = await cancelShadowfaxOrder(body.requestId || "", body.cancelRemarks, shadowfaxOverride);
        res.statusCode = result.statusCode;
        res.end(JSON.stringify(result.payload));
        return;
      }
      res.statusCode = 400;
      res.end(JSON.stringify({ success: false, error: "Unsupported Shadowfax action." }));
    } catch (err: any) {
      res.statusCode = 500;
      res.end(JSON.stringify({ success: false, error: err?.message || "Shadowfax middleware error" }));
    }
  });
}

function localApiMiddleware(mode: string): Plugin {
  return {
    name: "jrc-local-api-middleware",
    configureServer(server) {
      attachApiMiddlewares(server.middlewares, mode);
    },
    configurePreviewServer(server) {
      attachApiMiddlewares(server.middlewares, mode);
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
