import { io, Socket } from "socket.io-client";
import { env } from "./env";
import { getAccessToken } from "./api";

class SocketClient {
  private socket: Socket | null = null;
  private listeners: Map<string, Set<(data: any) => void>> = new Map();

  connect(): void {
    const token = getAccessToken();

    if (this.socket) {
      if (this.socket.connected) return;
      // Update token in handshake auth if re-connecting
      this.socket.auth = { token };
      this.socket.connect();
      return;
    }

    this.socket = io(env.SOCKET_URL, {
      auth: { token },
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    this.socket.on("connect", () => {
      if (process.env.NODE_ENV === "development") {
        console.log(
          "[Socket] Connected successfully with ID:",
          this.socket?.id,
        );
      }
    });

    this.socket.on("disconnect", (reason) => {
      if (process.env.NODE_ENV === "development") {
        console.log("[Socket] Disconnected:", reason);
      }
    });

    this.socket.on("connect_error", (err) => {
      if (process.env.NODE_ENV === "development") {
        console.warn("[Socket] Connection error:", err.message);
      }
    });

    // Re-attach all registered listeners to new socket instance
    this.listeners.forEach((callbacks, event) => {
      callbacks.forEach((cb) => this.socket?.on(event, cb));
    });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  updateToken(token?: string | null): void {
    const authToken = token ?? getAccessToken();
    if (this.socket) {
      this.socket.auth = { token: authToken };
      if (this.socket.connected) {
        this.socket.disconnect().connect();
      }
    }
  }

  on<T = any>(event: string, callback: (data: T) => void): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
    this.socket?.on(event, callback);

    return () => this.off(event, callback);
  }

  off(event: string, callback?: (data: any) => void): void {
    if (callback) {
      this.listeners.get(event)?.delete(callback);
      this.socket?.off(event, callback);
    } else {
      this.listeners.delete(event);
      this.socket?.off(event);
    }
  }

  emit(event: string, data?: any): void {
    if (!this.socket?.connected) {
      this.connect();
    }
    this.socket?.emit(event, data);
  }

  isConnected(): boolean {
    return this.socket?.connected ?? false;
  }
}

export const socketClient = new SocketClient();
