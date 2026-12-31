'use strict';

/**
 * Minimal Source RCON client (Minecraft Java server) over a private TCP tunnel.
 * Only ever used from the backend; credentials come from environment variables.
 */

const net = require('node:net');

const TYPE_AUTH = 3;
const TYPE_EXEC = 2;
const TYPE_RESPONSE = 0;
const TYPE_AUTH_RESPONSE = 2;

function encodePacket(id, type, body) {
  const bodyLength = Buffer.byteLength(body, 'utf8') + 2;
  const buf = Buffer.alloc(12 + bodyLength);
  buf.writeInt32LE(10 + Buffer.byteLength(body, 'utf8'), 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  buf.write(body, 12, 'utf8');
  buf.writeUInt16LE(0, 12 + bodyLength - 2);
  return buf;
}

function parseBuffer(buffer) {
  const packets = [];
  let offset = 0;
  while (buffer.length - offset >= 4) {
    const size = buffer.readInt32LE(offset);
    if (size < 10 || size > 1024 * 1024) break;
    if (buffer.length - offset < 4 + size) break;
    const id = buffer.readInt32LE(offset + 4);
    const type = buffer.readInt32LE(offset + 8);
    const body = buffer.slice(offset + 12, offset + 4 + size - 2).toString('utf8');
    packets.push({ id, type, body });
    offset += 4 + size;
  }
  return { packets, rest: buffer.slice(offset) };
}

class RconConnection {
  constructor({ host, port, password, timeoutMs = 6000 }) {
    this.host = host;
    this.port = port;
    this.password = password;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.nextId = 1;
    this.waiters = new Map();
    this.closedError = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      this.socket = socket;
      socket.setTimeout(this.timeoutMs);
      const fail = (err) => {
        this.closedError = err;
        this.rejectAll(err);
        socket.destroy();
        reject(err);
      };
      socket.once('error', (err) => fail(new Error(`Falha de conexão RCON: ${err.code || err.message}`)));
      socket.once('timeout', () => fail(new Error('Tempo esgotado ao conectar ao RCON.')));
      socket.once('connect', () => {
        socket.setTimeout(0);
        resolve();
      });
      socket.on('data', (chunk) => this.onData(chunk));
      socket.on('close', () => {
        if (!this.closedError) {
          this.closedError = new Error('Conexão RCON encerrada.');
          this.rejectAll(this.closedError);
        }
      });
    });
  }

  rejectAll(err) {
    for (const waiter of this.waiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    this.waiters.clear();
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const { packets, rest } = parseBuffer(this.buffer);
    this.buffer = rest;
    for (const packet of packets) {
      const waiter = this.waiters.get(packet.id);
      if (waiter) {
        this.waiters.delete(packet.id);
        clearTimeout(waiter.timer);
        waiter.resolve(packet);
      }
    }
  }

  send(type, body, expectedTypes) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.closedError) return reject(this.closedError || new Error('RCON desconectado.'));
      const id = this.nextId;
      this.nextId = this.nextId >= 1000 ? 2 : this.nextId + 1;
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        reject(new Error('Tempo esgotado aguardando resposta do RCON.'));
      }, this.timeoutMs);
      this.waiters.set(id, {
        timer,
        resolve: (packet) => {
          if (expectedTypes && !expectedTypes.includes(packet.type)) {
            return reject(new Error('Resposta RCON inesperada.'));
          }
          resolve(packet);
        },
        reject,
      });
      this.socket.write(encodePacket(id, type, body));
    });
  }

  async authenticate() {
    const packet = await this.send(TYPE_AUTH, this.password, [TYPE_AUTH_RESPONSE, TYPE_RESPONSE]);
    if (packet.id === -1) throw new Error('Autenticação RCON recusada (senha inválida).');
  }

  async exec(command) {
    const packet = await this.send(TYPE_EXEC, command, [TYPE_RESPONSE, TYPE_AUTH_RESPONSE]);
    let output = packet.body || '';
    // Some servers split long responses into several packets; collect trailing packets briefly.
    await new Promise((r) => setTimeout(r, 80));
    while (this.buffer.length > 0) {
      const { packets, rest } = parseBuffer(this.buffer);
      if (!packets.length) break;
      this.buffer = rest;
      for (const extra of packets) {
        if (extra.type === TYPE_RESPONSE) output += extra.body || '';
      }
    }
    return output.trim();
  }

  close() {
    try {
      this.socket?.destroy();
    } catch (_) {
      /* ignore */
    }
  }
}

/**
 * Executes allowlisted commands against the Minecraft server and returns per-command results.
 * @returns {Promise<Array<{command: string, ok: boolean, response: string, error: string|null, durationMs: number}>>}
 */
async function executeCommands({ host, port, password, timeoutMs, commands }) {
  const conn = new RconConnection({ host, port, password, timeoutMs });
  const results = [];
  try {
    await conn.connect();
    await conn.authenticate();
    for (const command of commands) {
      const started = Date.now();
      try {
        const response = await conn.exec(command);
        results.push({
          command,
          ok: true,
          response,
          error: null,
          durationMs: Date.now() - started,
        });
      } catch (err) {
        results.push({
          command,
          ok: false,
          response: '',
          error: err.message || 'Falha ao executar comando.',
          durationMs: Date.now() - started,
        });
        break;
      }
    }
  } catch (err) {
    const message = err.message || 'Falha de conexão RCON.';
    if (results.length === 0 || results[results.length - 1].ok) {
      results.push({
        command: commands[results.length] || commands[0] || '(conexão)',
        ok: false,
        response: '',
        error: message,
        durationMs: 0,
      });
    }
  } finally {
    conn.close();
  }
  return results;
}

module.exports = { executeCommands, RconConnection };
