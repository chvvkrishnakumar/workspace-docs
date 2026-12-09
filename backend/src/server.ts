import { Server as SocketIOServer } from "socket.io";
import { createApp } from "./app";
import { config } from "./config";
import { registerSocketHandlers } from "./socket";

export async function startServer() {
  try {
    const app = await createApp();
    const io = new SocketIOServer(app.server, {
      cors: {
        origin: config.cors.origins,
        credentials: config.cors.credentials,
        methods: config.cors.methods,
      },
    });
    registerSocketHandlers(io);
    const { port, host } = config.server;
    await app.listen({ port, host });
    // eslint-disable-next-line no-console
    console.log(`Backend server running at http://${host}:${port}`);
    // eslint-disable-next-line no-console
    console.log(`Docs at http://${host}:${port}/documentation`);
    return app;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Failed to start backend server:', err);
    process.exit(1);
  }
}

// In ESM, this file is the entrypoint when executed via tsx/node
startServer().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
