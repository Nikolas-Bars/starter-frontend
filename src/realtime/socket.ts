import { APP_VERSION, deviceId } from '@/journal/client'
import { journal } from '@/journal/journal'
import type { ClientMessage, ServerMessage } from '@/types/call'

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'unauthorized'

type Listener<T> = (value: T) => void

/** Сервер закрывает соединение этим кодом, если токен недействителен */
const CLOSE_UNAUTHORIZED = 4401

const CLOSE_NORMAL = 1000

const DEFAULT_RECONNECT_DELAYS = [1000, 2000, 5000, 10000, 30000]

const DEFAULT_HEARTBEAT_MS = 25000

export interface SignalingSocketOptions {
  /**
   * Одноразовый билет на подключение в обмен на токен: сам токен в адрес сокета не попадает
   * (адреса оседают в логах прокси). null — токен недействителен.
   */
  issueTicket: (token: string) => Promise<string | null>
  /** Задержки между попытками переподключения; последняя повторяется бесконечно */
  reconnectDelays?: number[]
  /** Как часто слать ping, чтобы прокси и сервер не закрыли молчащее соединение */
  heartbeatMs?: number
  createSocket?: (url: string) => WebSocket
}

/** Код ответа, если билет не выдали из-за ответа сервера (ApiError), а не обрыва */
function statusOf(reason: unknown): number | undefined {
  const status = (reason as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : undefined
}

export function defaultSignalingUrl(): string {
  return import.meta.env.VITE_WS_URL ?? `ws://${window.location.hostname}:8091`
}

/**
 * Соединение с сервером сигнализации поверх встроенного WebSocket.
 * Само переподключается после обрывов, кроме случая, когда сервер отверг токен.
 */
export class SignalingSocket {
  private socket: WebSocket | null = null
  private token: string | null = null
  private attempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private currentStatus: SocketStatus = 'idle'
  /** Растёт при каждом connect/disconnect: ответ на запрос билета от прошлой сессии игнорируется */
  private session = 0
  /** Для журнала: когда открыли текущий сокет и дошёл ли он до ready */
  private openedAt = 0
  private ready = false

  private readonly messageListeners = new Set<Listener<ServerMessage>>()
  private readonly statusListeners = new Set<Listener<SocketStatus>>()
  private readonly issueTicket: SignalingSocketOptions['issueTicket']
  private readonly reconnectDelays: number[]
  private readonly heartbeatMs: number
  private readonly createSocket: (url: string) => WebSocket

  constructor(
    private readonly url: string,
    options: SignalingSocketOptions,
  ) {
    this.issueTicket = options.issueTicket
    this.reconnectDelays = options.reconnectDelays ?? DEFAULT_RECONNECT_DELAYS
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS
    this.createSocket = options.createSocket ?? ((socketUrl) => new WebSocket(socketUrl))
  }

  get status(): SocketStatus {
    return this.currentStatus
  }

  connect(token: string): void {
    if (this.token === token && this.currentStatus !== 'idle' && this.currentStatus !== 'closed') {
      return
    }

    this.disconnect()
    this.token = token
    void this.open()
  }

  disconnect(): void {
    if (this.token !== null) {
      journal.log('ws.disconnect', { status: this.currentStatus })
    }
    this.session += 1
    this.token = null
    this.attempt = 0
    this.clearTimers()

    const socket = this.socket
    this.socket = null
    socket?.close(CLOSE_NORMAL)

    this.setStatus('idle')
  }

  /** @returns false, если соединения сейчас нет и сообщение не ушло */
  send(message: ClientMessage): boolean {
    if (this.socket === null || this.currentStatus !== 'open') {
      return false
    }

    this.socket.send(JSON.stringify(message))
    return true
  }

  onMessage(listener: Listener<ServerMessage>): () => void {
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  onStatus(listener: Listener<SocketStatus>): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  private async open(): Promise<void> {
    const token = this.token
    if (token === null) {
      return
    }

    const session = this.session
    this.setStatus('connecting')

    let ticket: string | null
    try {
      ticket = await this.issueTicket(token)
    } catch (reason) {
      journal.log(
        'ws.ticket_failed',
        {
          attempt: this.attempt,
          status: statusOf(reason),
          error: statusOf(reason) === undefined ? String(reason) : undefined,
        },
        'warn',
      )
      if (session === this.session) {
        this.setStatus('closed')
        this.scheduleReconnect()
      }
      return
    }

    if (session !== this.session) {
      return
    }

    if (ticket === null) {
      journal.log('ws.unauthorized', { stage: 'ticket' }, 'warn')
      this.token = null
      this.setStatus('unauthorized')
      return
    }

    // device и v — для журнала событий на сервере: какое устройство и какая версия подключились
    const query = [
      `ticket=${encodeURIComponent(ticket)}`,
      `device=${encodeURIComponent(deviceId())}`,
      `v=${encodeURIComponent(APP_VERSION)}`,
    ].join('&')
    const socket = this.createSocket(`${this.url}?${query}`)
    this.socket = socket
    this.openedAt = Date.now()
    this.ready = false

    socket.onmessage = (event: MessageEvent) => {
      const message = this.parse(event.data)
      if (message === null) {
        return
      }

      if (message.type === 'ready') {
        journal.log('ws.open', { attempt: this.attempt, ms: Date.now() - this.openedAt })
        this.ready = true
        this.attempt = 0
        this.setStatus('open')
        this.startHeartbeat()
      }

      this.messageListeners.forEach((listener) => listener(message))
    }

    socket.onclose = (event: CloseEvent) => {
      if (this.socket !== socket) {
        return
      }

      this.socket = null
      this.clearTimers()

      journal.log(
        'ws.close',
        {
          code: event.code,
          reason: event.reason || undefined,
          clean: event.wasClean,
          was_open: this.ready,
          after_s: Math.round((Date.now() - this.openedAt) / 1000),
        },
        event.code === CLOSE_NORMAL ? 'info' : 'warn',
      )

      if (event.code === CLOSE_UNAUTHORIZED) {
        this.token = null
        this.setStatus('unauthorized')
        return
      }

      this.setStatus('closed')
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (this.token === null) {
      return
    }

    const delay =
      this.reconnectDelays[Math.min(this.attempt, this.reconnectDelays.length - 1)] ?? 1000
    this.attempt += 1
    journal.log('ws.reconnect', { attempt: this.attempt, delay_ms: delay })
    this.reconnectTimer = setTimeout(() => void this.open(), delay)
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => this.send({ type: 'ping' }), this.heartbeatMs)
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private setStatus(status: SocketStatus): void {
    if (this.currentStatus === status) {
      return
    }
    this.currentStatus = status
    this.statusListeners.forEach((listener) => listener(status))
  }

  private parse(data: unknown): ServerMessage | null {
    if (typeof data !== 'string') {
      return null
    }

    try {
      const message: unknown = JSON.parse(data)
      return typeof message === 'object' && message !== null && 'type' in message
        ? (message as ServerMessage)
        : null
    } catch {
      return null
    }
  }
}
