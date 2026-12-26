import net from 'node:net';
import crypto from 'node:crypto';

export interface DiscordPresencePayload {
  title: string;
  artist: string;
  album?: string;
  thumbnail?: string;
  videoId: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
}

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;

function encodeFrame(op: number, data: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(data), 'utf-8');
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function getIpcPath(index: number): string {
  if (process.platform === 'win32') {
    return `\\\\?\\pipe\\discord-ipc-${index}`;
  }
  const base =
    process.env.XDG_RUNTIME_DIR ||
    process.env.TMPDIR ||
    process.env.TMP ||
    process.env.TEMP ||
    '/tmp';
  return `${base.replace(/\/$/, '')}/discord-ipc-${index}`;
}

/**
 * Lightweight zero-dependency Discord Rich Presence IPC client.
 * Supports Activity type 2 (Listening), album art URLs, timestamps, and buttons.
 */
export const MARGIN_DISCORD_CLIENT_ID = '1585830740573028354';

export class DiscordRPCClient {
  private socket: net.Socket | null = null;
  private clientId = MARGIN_DISCORD_CLIENT_ID;
  private ready = false;
  private connecting = false;
  private enabled = false;
  private pending: DiscordPresencePayload | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private rxBuffer: Buffer = Buffer.alloc(0);

  configure(enabled: boolean, _clientId?: string) {
    this.enabled = enabled;
    this.clientId = MARGIN_DISCORD_CLIENT_ID;

    if (!this.enabled) {
      this.clear();
      this.disconnect();
      return;
    }

    if (!this.ready && !this.connecting) {
      this.connect();
    } else if (this.ready && this.pending) {
      this.sendActivity(this.pending);
    }
  }

  getStatus(): { connected: boolean; enabled: boolean } {
    return { connected: this.ready, enabled: this.enabled };
  }

  private scheduleReconnect() {
    if (!this.enabled || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.enabled && !this.ready && !this.connecting) {
        this.connect();
      }
    }, 10000);
  }

  private connect(pipeIndex = 0) {
    if (!this.enabled || !this.clientId) return;
    if (pipeIndex > 9) {
      this.connecting = false;
      this.scheduleReconnect();
      return;
    }

    this.connecting = true;
    const socket = net.createConnection(getIpcPath(pipeIndex));

    let failed = false;
    const onFail = () => {
      if (failed) return;
      failed = true;
      socket.destroy();
      this.connect(pipeIndex + 1);
    };

    socket.once('error', onFail);

    socket.once('connect', () => {
      socket.removeListener('error', onFail);
      this.socket = socket;
      this.rxBuffer = Buffer.alloc(0);

      socket.on('data', (chunk) => this.handleData(chunk));
      socket.on('error', () => {
        this.cleanupSocket();
        this.scheduleReconnect();
      });
      socket.on('close', () => {
        this.cleanupSocket();
        this.scheduleReconnect();
      });

      socket.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.clientId }));
    });
  }

  private handleData(chunk: Buffer) {
    this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
    while (this.rxBuffer.length >= 8) {
      const op = this.rxBuffer.readInt32LE(0);
      const len = this.rxBuffer.readInt32LE(4);
      if (this.rxBuffer.length < 8 + len) return;

      const body = this.rxBuffer.subarray(8, 8 + len).toString('utf-8');
      this.rxBuffer = this.rxBuffer.subarray(8 + len);

      if (op === OP_CLOSE) {
        this.disconnect();
        this.scheduleReconnect();
        return;
      }

      if (op === OP_FRAME) {
        try {
          const msg = JSON.parse(body);
          if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') {
            this.ready = true;
            this.connecting = false;
            console.log('[discord-rpc] connected');
            if (this.pending) {
              this.sendActivity(this.pending);
            }
          }
        } catch {
          // ignore malformed frame
        }
      }
    }
  }

  update(payload: DiscordPresencePayload | null) {
    this.pending = payload;
    if (!this.enabled) return;

    if (!this.ready) {
      if (!this.connecting) this.connect();
      return;
    }

    if (!payload) {
      this.clear();
      return;
    }

    this.sendActivity(payload);
  }

  private sendActivity(p: DiscordPresencePayload) {
    if (!this.socket || !this.ready) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const startTs = Math.max(0, Math.floor(nowSec - p.currentTime));
    const endTs = p.duration > 0 ? Math.floor(startTs + p.duration) : undefined;

    const activity: Record<string, unknown> = {
      type: 2, // LISTENING
      // when paused, say so right after the title (keeping the suffix within Discord's 128 chars)
      details: p.isPlaying ? p.title.slice(0, 128) : `${p.title.slice(0, 118)} (Paused)`,
      state: (p.album ? `${p.artist} · ${p.album}` : p.artist).slice(0, 128),
      instance: false,
      buttons: [
        // Discord allows at most 2 buttons, labels up to 32 characters
        {
          label: 'Download Margin',
          url: 'https://github.com/marginplayer/margin',
        },
      ],
    };

    if (p.thumbnail && /^https?:\/\//.test(p.thumbnail)) {
      activity.assets = {
        large_image: p.thumbnail,
        large_text: (p.isPlaying ? p.album || p.title : 'Paused').slice(0, 128),
      };
    }

    if (p.isPlaying && endTs) {
      activity.timestamps = { start: startTs, end: endTs };
    }

    try {
      this.socket.write(
        encodeFrame(OP_FRAME, {
          cmd: 'SET_ACTIVITY',
          args: { pid: process.pid, activity },
          nonce: crypto.randomUUID(),
        })
      );
    } catch {
      this.cleanupSocket();
      this.scheduleReconnect();
    }
  }

  clear() {
    this.pending = null;
    if (!this.socket || !this.ready) return;
    try {
      this.socket.write(
        encodeFrame(OP_FRAME, {
          cmd: 'SET_ACTIVITY',
          args: { pid: process.pid, activity: null },
          nonce: crypto.randomUUID(),
        })
      );
    } catch {
      // ignore
    }
  }

  /**
   * Clear the presence and close the pipe, waiting for the clear to be
   * flushed so Discord drops the activity before the process exits.
   */
  shutdown(): Promise<void> {
    this.enabled = false;
    this.pending = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const socket = this.socket;
    if (!socket || !this.ready) {
      this.cleanupSocket();
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        this.cleanupSocket();
        resolve();
      };
      const timer = setTimeout(done, 500);
      try {
        socket.write(
          encodeFrame(OP_FRAME, {
            cmd: 'SET_ACTIVITY',
            args: { pid: process.pid, activity: null },
            nonce: crypto.randomUUID(),
          }),
          () => {
            socket.end(encodeFrame(OP_CLOSE, {}));
            clearTimeout(timer);
            setTimeout(done, 80);
          }
        );
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  }

  private cleanupSocket() {
    this.ready = false;
    this.connecting = false;
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.destroy();
      this.socket = null;
    }
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupSocket();
  }
}
