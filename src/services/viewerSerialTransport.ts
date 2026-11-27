import { ViewerFrameParser } from '@/protocol/viewerProtocol'
import type { ReceivedFrame } from '@/protocol/viewerProtocol'

type SerialOptions = {
  baudRate: number
  dataBits?: 7 | 8
  stopBits?: 1 | 2
  parity?: 'none' | 'even' | 'odd'
  flowControl?: 'none' | 'hardware'
}

type WebSerialPort = {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open(options: SerialOptions): Promise<void>
  close(): Promise<void>
}

type WebSerialApi = {
  requestPort(): Promise<WebSerialPort>
}

type SerialNavigator = Navigator & {
  serial?: WebSerialApi
}

export type ViewerSerialTransportOptions = {
  onFrame: (frame: ReceivedFrame) => void
  onLogs: (lines: readonly string[]) => void
  onError: (error: Error) => void
  onDisconnect: () => void
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

export class ViewerSerialTransport {
  private readonly parser = new ViewerFrameParser()
  private port: WebSerialPort | undefined
  private reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  private writer: WritableStreamDefaultWriter<Uint8Array> | undefined
  private readTask: Promise<void> | undefined
  private closing = false
  private connectionGeneration = 0
  private writeQueue = Promise.resolve()

  constructor(private readonly options: ViewerSerialTransportOptions) {}

  static isSupported() {
    return 'serial' in navigator
  }

  async connect() {
    const serial = (navigator as SerialNavigator).serial
    if (!serial) throw new Error('当前浏览器不支持 Web Serial API')
    if (this.port) return

    const generation = ++this.connectionGeneration
    this.closing = false
    this.parser.reset()
    const port = await serial.requestPort()
    if (generation !== this.connectionGeneration) throw new Error('串口连接已取消')
    await port.open({
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
    })

    if (generation !== this.connectionGeneration) {
      await port.close()
      throw new Error('串口连接已取消')
    }

    if (!port.readable || !port.writable) {
      await port.close()
      throw new Error('串口数据流不可用')
    }

    this.port = port
    this.writer = port.writable.getWriter()
    this.readTask = this.readLoop()
  }

  send(bytes: Uint8Array) {
    const operation = this.writeQueue.then(async () => {
      if (!this.writer) throw new Error('串口尚未连接')
      await this.writer.write(bytes)
    })
    this.writeQueue = operation.catch(() => undefined)
    return operation
  }

  async disconnect() {
    ++this.connectionGeneration
    this.closing = true
    if (!this.port) return
    try {
      await this.reader?.cancel()
    } catch {
      // The read loop may already have released the reader.
    }
    await this.readTask?.catch(() => undefined)

    this.writer?.releaseLock()
    this.writer = undefined

    const port = this.port
    this.port = undefined
    await port.close()
    this.parser.reset()
  }

  private async readLoop() {
    try {
      while (!this.closing && this.port?.readable) {
        const reader = this.port.readable.getReader()
        this.reader = reader
        try {
          while (!this.closing) {
            const { value, done } = await reader.read()
            if (done) return
            if (!value) continue
            const lines: string[] = []
            const frames = this.parser.push(value, (line) => lines.push(line))
            for (const frame of frames) this.options.onFrame(frame)
            if (lines.length > 0) this.options.onLogs(lines)
          }
        } finally {
          reader.releaseLock()
          if (this.reader === reader) this.reader = undefined
        }
      }
    } catch (error) {
      if (!this.closing) this.options.onError(asError(error))
    } finally {
      if (!this.closing) this.options.onDisconnect()
    }
  }
}
