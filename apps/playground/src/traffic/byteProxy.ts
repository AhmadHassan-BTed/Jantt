import net from "node:net";

export interface ByteCount {
  /** Bytes the database sent to the client (what Firebase bills as downloaded). */
  down: number;
  /** Bytes the client sent to the database. */
  up: number;
}

/**
 * A TCP proxy in front of the Realtime Database emulator that counts the bytes of every client,
 * by label: each label gets its own listening port, so a tab, a second tab and the cloud API are
 * counted apart. It counts raw TCP payload (WebSocket frames and HTTP, headers included).
 */
export interface TraceEntry {
  label: string;
  /** Firebase action: "d" data, "m" merge, "c" cancel, "ac"/"ok" responses (r = request id), ... */
  action: string;
  path: string;
  bytes: number;
  /** "down": database to client; "up": client to database. */
  dir: "down" | "up";
  /** Request id: a response ("resp:...") answers the "up" message with the same id. */
  r?: number;
}

/**
 * Decodes the server-to-client WebSocket frames of one connection into Firebase messages, to tell
 * which message carried the bytes. Server frames are not masked. A Firebase message longer than a
 * frame is sent as a frame holding the number of parts, then the parts.
 */
class FrameTracer {
  private buffer = Buffer.alloc(0);
  private handshakeDone = false;
  private parts: string[] = [];
  private expected = 0;
  private partBytes = 0;

  constructor(
    private readonly label: string,
    private readonly sink: TraceEntry[],
    private readonly on: () => boolean,
    private readonly dir: "down" | "up" = "down"
  ) {}

  push(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (!this.handshakeDone) {
      const end = this.buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const head = this.buffer.subarray(0, 12).toString();
      if (!head.startsWith("HTTP/1.1 101") && !(head.startsWith("GET ") && this.buffer.indexOf("Upgrade") > 0)) {
        this.buffer = Buffer.alloc(0);
        return; // not a WebSocket (REST): counted, not traced
      }
      this.handshakeDone = true;
      this.buffer = this.buffer.subarray(end + 4);
    }
    for (;;) {
      if (this.buffer.length < 2) return;
      let len = this.buffer[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const masked = (this.buffer[1] & 0x80) !== 0;
      const maskAt = offset;
      if (masked) offset += 4;
      if (this.buffer.length < offset + len) return;
      const frameBytes = offset + len;
      const raw = Buffer.from(this.buffer.subarray(offset, offset + len));
      if (masked) for (let i = 0; i < raw.length; i++) raw[i] ^= this.buffer[maskAt + (i % 4)];
      const payload = raw.toString();
      this.buffer = this.buffer.subarray(frameBytes);
      this.message(payload, frameBytes);
    }
  }

  private message(text: string, frameBytes: number): void {
    if (this.expected > 0) {
      this.parts.push(text);
      this.partBytes += frameBytes;
      if (this.parts.length === this.expected) {
        const whole = this.parts.join("");
        const bytes = this.partBytes;
        this.parts = [];
        this.expected = 0;
        this.partBytes = 0;
        this.record(whole, bytes);
      }
      return;
    }
    if (/^\d{1,6}$/.test(text)) {
      this.expected = Number(text);
      this.partBytes = frameBytes;
      return;
    }
    this.record(text, frameBytes);
  }

  private record(text: string, bytes: number): void {
    let action = "?";
    let path = "";
    let r: number | undefined;
    try {
      const msg = JSON.parse(text) as { t?: string; d?: { a?: string; r?: number; b?: { p?: string; s?: string } } };
      r = msg.d?.r;
      if (msg.t === "c") action = "control";
      else if (msg.d?.a) {
        action = msg.d.a;
        path = msg.d.b?.p ?? "";
      } else if (msg.d?.r !== undefined) {
        action = `resp:${msg.d.b?.s ?? ""}`;
      }
    } catch {
      action = "unparsed";
    }
    if (this.on()) this.sink.push({ label: this.label, action, path, bytes, dir: this.dir, r });
  }
}

export class ByteProxy {
  /** Firebase messages received per label, when tracing is on. */
  readonly trace: TraceEntry[] = [];
  tracing = false;

  private readonly servers = new Map<string, net.Server>();
  private readonly sockets = new Set<net.Socket>();
  private readonly counts = new Map<string, ByteCount>();

  constructor(
    readonly targetPort: number,
    readonly targetHost = "127.0.0.1"
  ) {}

  /** Opens a port for `label` (once) and returns it. */
  async listen(label: string): Promise<number> {
    const existing = this.servers.get(label);
    if (existing) return (existing.address() as net.AddressInfo).port;
    const count = this.count(label);
    const server = net.createServer((client) => {
      const upstream = net.connect(this.targetPort, this.targetHost);
      const tracer = new FrameTracer(label, this.trace, () => this.tracing);
      const upTracer = new FrameTracer(label, this.trace, () => this.tracing, "up");
      this.sockets.add(client);
      this.sockets.add(upstream);
      client.on("data", (chunk: Buffer) => {
        count.up += chunk.length;
        upTracer.push(chunk);
        upstream.write(chunk);
      });
      upstream.on("data", (chunk: Buffer) => {
        count.down += chunk.length;
        tracer.push(chunk);
        client.write(chunk);
      });
      const close = () => {
        client.destroy();
        upstream.destroy();
        this.sockets.delete(client);
        this.sockets.delete(upstream);
      };
      client.on("close", close);
      upstream.on("close", close);
      client.on("error", close);
      upstream.on("error", close);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.servers.set(label, server);
    return (server.address() as net.AddressInfo).port;
  }

  private count(label: string): ByteCount {
    let count = this.counts.get(label);
    if (!count) {
      count = { down: 0, up: 0 };
      this.counts.set(label, count);
    }
    return count;
  }

  /** The counts since the last reset, per label. */
  snapshot(): Record<string, ByteCount> {
    const out: Record<string, ByteCount> = {};
    for (const [label, c] of this.counts) out[label] = { down: c.down, up: c.up };
    return out;
  }

  /** Total bytes sent by the database to the labels given (all labels when none). */
  down(...labels: string[]): number {
    let sum = 0;
    for (const [label, c] of this.counts) if (labels.length === 0 || labels.includes(label)) sum += c.down;
    return sum;
  }

  reset(): void {
    for (const c of this.counts.values()) {
      c.down = 0;
      c.up = 0;
    }
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    await Promise.all([...this.servers.values()].map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
    this.servers.clear();
  }
}
