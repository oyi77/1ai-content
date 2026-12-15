/**
 * PM2 entry point - loads dotenv first, then runs the main app
 */
import "dotenv/config";

import { initConfig } from "@/config/env";
const appConfig = initConfig();

import { Telegraf } from "telegraf";
import Fastify from "fastify";
import path from "path";
import { logger } from "@/utils/logger";

(BigInt.prototype as any).toJSON = function () { return this.toString(); };

// Initialize bot
const bot = new Telegraf(appConfig.BOT_TOKEN);

async function main() {
  const port = appConfig.PORT;

  try {
    const isPlaceholderToken = !appConfig.BOT_TOKEN || appConfig.BOT_TOKEN.startsWith("placeholder");
    logger.info("🚀 Starting OpenClaw Bot v3.0.0...");

    // Initialize database
    const { initializeDatabase } = await import("@/config/database");
    logger.info("📦 Initializing database...");
    await initializeDatabase();
    logger.info("✅ Database connected");

    // Initialize Redis
    const { initializeRedis } = await import("@/config/redis");
    logger.info("💾 Initializing Redis...");
    await initializeRedis();
    logger.info("✅ Redis connected");

    // Initialize queue
    const { initializeQueue } = await import("@/config/queue");
    logger.info("📋 Initializing queue...");
    await initializeQueue();
    logger.info("✅ Queue initialized");

    // Initialize Fastify server
    const app = Fastify({ logger: false });

    // Template engine + cookie/form parsing (admin panel login needs all three)
    const { default: fastifyView } = await import("@fastify/view");
    const { default: ejs } = await import("ejs");
    await app.register(fastifyView, {
      engine: { ejs },
      root: path.join(process.cwd(), "src", "views"),
      viewExt: "ejs",
    });
    const { default: fastifyCookie } = await import("@fastify/cookie");
    await app.register(fastifyCookie);
    const { default: fastifyFormbody } = await import("@fastify/formbody");
    await app.register(fastifyFormbody);

    // Admin SPA dist (registered before routes so reply.sendFile exists)
    const fastifyStatic = (await import("@fastify/static")).default;
    await app.register(fastifyStatic, {
      root: path.join(process.cwd(), "admin-ui", "dist"),
      prefix: "/admin/",
      cacheControl: true,
      maxAge: 0,
      wildcard: false,
    });

    // Register routes using dynamic imports
    logger.info("🌐 Registering routes...");
    const { healthCheckRoutes } = await import("@/routes/health");
    await app.register(healthCheckRoutes);

    const { webhookRoutes } = await import("@/routes/webhook");
    await app.register(webhookRoutes, { bot });

    const { adminRoutes } = await import("@/routes/admin");
    await app.register(adminRoutes);

    const { webRoutes } = await import("@/routes/web");
    await app.register(webRoutes);

    const { agencyRoutes } = await import("@/routes/agency");
    await app.register(agencyRoutes);

    const { contentApiRoutes } = await import("@/routes/content-api");
    await app.register(contentApiRoutes);

    const { youtubeDashboardRoutes } = await import("@/routes/youtube/dashboard.route");
    await app.register(youtubeDashboardRoutes);

    const { analyticsRoutes } = await import("@/routes/analytics-api");
    await app.register(analyticsRoutes);

    const { ecosystemRoutes } = await import("@/routes/ecosystem");
    await app.register(ecosystemRoutes);

    // Reverse proxy /api/py/* -> Python media API (:8767)
    const { default: fastifyHttpProxy } = await import("@fastify/http-proxy");
    await app.register(fastifyHttpProxy, {
      upstream: "http://127.0.0.1:8767",
      prefix: "/api/py",
      rewritePrefix: "/",
      http: {},
      preHandler(request: any, _reply: any, done: any) {
        request.raw.setTimeout(180_000);
        done();
      },
    });
    logger.info("🔄 /api/py reverse proxy registered");

    // SPA static assets + /public (parity with src/index.ts)
    await app.register(fastifyStatic, {
      root: path.join(process.cwd(), "admin-ui", "dist", "assets"),
      prefix: "/assets/",
      cacheControl: true,
      maxAge: "1h",
      decorateReply: false,
      wildcard: true,
    });
    await app.register(fastifyStatic, {
      root: path.join(process.cwd(), "public"),
      prefix: "/public/",
      cacheControl: true,
      maxAge: "1h",
      decorateReply: false,
    });
    logger.info("🏠 SPA assets + /public registered");

    // Start Fastify server
    logger.info(`🌐 Starting HTTP server on port ${port}...`);
    await app.listen({ port, host: "0.0.0.0" });
    logger.info(`✅ HTTP server listening on http://0.0.0.0:${port}`);

    // Start bot
    const webhookUrl = appConfig.WEBHOOK_URL;
    const forcePolling = appConfig.FORCE_POLLING;

    if (isPlaceholderToken) {
      logger.warn("⚠️ BOT_TOKEN is placeholder — skipping Telegram bot initialization (HTTP server will still start)");
    } else if (!forcePolling && appConfig.NODE_ENV === "production" && webhookUrl) {
      // In production, set Telegram webhook to point at our Fastify route
      try {
        const webhookSecret = appConfig.WEBHOOK_SECRET || "";
        const fullUrl = `${webhookUrl}/webhook/telegram`;
        await Promise.race([
          bot.telegram.setWebhook(fullUrl, { secret_token: webhookSecret }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("setWebhook timeout 10s")), 10000)),
        ]);
        logger.info(`🤖 Bot webhook set: ${fullUrl}`);
      } catch (webhookErr) {
        logger.warn(`⚠️ Failed to set Telegram webhook (${(webhookErr as Error).message}) — continuing without webhook`);
      }
    } else {
      if (forcePolling) {
        logger.info("🤖 FORCE_POLLING enabled - starting with polling mode...");
      } else {
        logger.info("🤖 Starting bot with polling...");
      }

      try {
        // Delete any existing webhook first
        await Promise.race([
          bot.telegram.deleteWebhook({ drop_pending_updates: true }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("deleteWebhook timeout 5s")), 5000)),
        ]).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 1000));

        await bot.launch();
        logger.info("✅ Bot polling started successfully");
      } catch (error) {
        logger.error("❌ Bot launch failed:", error);
        logger.warn(
          "Bot will continue without polling - check Telegram API conflicts",
        );
      }
    }

    // Graceful shutdown
    const shutdown = async (signal: string) => {
      logger.info(`Received ${signal}, shutting down gracefully...`);
      try { await bot.stop(signal); } catch (_) { /* ignore stop errors */ }
      try { await app.close(); } catch (_) { /* ignore close errors */ }
      logger.info("👋 Goodbye!");
      process.exit(0);
    };

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));

    // Keep process alive (for placeholder mode where bot doesn't run)
    if (isPlaceholderToken) {
      logger.info("🔄 Placeholder mode - keeping HTTP server alive...");
      await new Promise(() => {});
    }
  } catch (error) {
    logger.error("Failed to start bot:", error);
    process.exit(1);
  }
}

main();
