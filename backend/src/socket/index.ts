import type { Server as SocketIOServer, Socket } from "socket.io";

/**
 * Generic, reusable Socket.IO scaffold.
 *
 * Nothing here is project-specific — it gives you authenticated connections and
 * basic room join/leave/broadcast primitives to build real-time features on top
 * of. Add your own `socket.on(...)` handlers inside `registerSocketHandlers`.
 *
 * Client usage:
 *   const socket = io(URL, { auth: { userId } });
 *   socket.emit("room:join", roomId);
 *   socket.emit("room:message", { roomId, payload });
 *   socket.on("room:message", (msg) => { ... });
 */
export function registerSocketHandlers(io: SocketIOServer) {
  io.on("connection", (socket: Socket) => {
    // Identify the connection. Plug in real auth (e.g. verify a Better Auth
    // session token from `socket.handshake.auth.token`) here as needed.
    const userId =
      (socket.handshake.auth?.userId as string | undefined) ||
      (socket.handshake.query?.userId as string | undefined);
    socket.data.userId = userId;

    socket.on("room:join", (roomId: string) => {
      if (!roomId) return;
      socket.join(roomId);
      socket.to(roomId).emit("room:joined", { userId, roomId });
    });

    socket.on("room:leave", (roomId: string) => {
      if (!roomId) return;
      socket.leave(roomId);
      socket.to(roomId).emit("room:left", { userId, roomId });
    });

    // Broadcast an arbitrary payload to everyone else in a room.
    socket.on(
      "room:message",
      ({ roomId, payload }: { roomId?: string; payload?: unknown }) => {
        if (!roomId) return;
        socket.to(roomId).emit("room:message", { userId, payload });
      }
    );

    socket.on("ping", (data) => {
      socket.emit("pong", { timestamp: Date.now(), ...data });
    });

    socket.on("disconnect", () => {
      // Add cleanup for your real-time state here if needed.
    });
  });
}
