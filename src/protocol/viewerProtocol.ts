export const FRAME_SOF = 0xa5
export const FRAME_TYPE_MASK = 0x5a
export const UNUSED_OBJECT_ID = 0xff
export const PARAMETER_COUNT = 5

const logStart = 0x23
const carriageReturn = 0x0d
const lineFeed = 0x0a
const maxLogFrameLength = 128

export enum FrameType {
  ReadObject = 0x11,
  SelectChannels = 0x12,
  SetObject = 0x13,
  ReadMetadata = 0x14,
  ResetObject = 0x15,
  ObjectInfo = 0x91,
  Monitor = 0x92,
  Ack = 0x93,
  ObjectMetadata = 0x94,
}

export enum ObjectInfoStatus {
  Ok = 0x00,
  NotFound = 0x01,
}

export enum AckStatus {
  Ok = 0x00,
  ObjectNotFound = 0x01,
  InvalidParameter = 0x02,
  InvalidChannel = 0x03,
}

export type Parameters = [number, number, number, number, number]
export type ParameterNames = [string, string, string, string, string]

export type ObjectInfoFrame = {
  type: FrameType.ObjectInfo
  status: ObjectInfoStatus
  objectId: number
  parameters: Parameters
}

export type ObjectMetadataFrame = {
  type: FrameType.ObjectMetadata
  status: ObjectInfoStatus
  objectId: number
  name: string
  parameterNames: ParameterNames
}

export type MonitorChannelValue = {
  objectId: number
  ref: number
  measure: number
}

export type MonitorFrame = {
  type: FrameType.Monitor
  timestamp: number
  channels: MonitorChannelValue[]
}

export type AckFrame = {
  type: FrameType.Ack
  commandType: FrameType.SelectChannels | FrameType.SetObject | FrameType.ResetObject
  status: AckStatus
  objectId: number
  parameters: Parameters
}

export type ReceivedFrame = ObjectInfoFrame | ObjectMetadataFrame | MonitorFrame | AckFrame

const frameLengths = new Map<FrameType, number>([
  [FrameType.ReadObject, 5],
  [FrameType.SelectChannels, 8],
  [FrameType.SetObject, 25],
  [FrameType.ReadMetadata, 5],
  [FrameType.ResetObject, 5],
  [FrameType.ObjectInfo, 26],
  [FrameType.Monitor, 44],
  [FrameType.Ack, 27],
  [FrameType.ObjectMetadata, 63],
])

export class ViewerProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ViewerProtocolError'
  }
}

export function crc16CcittFalse(bytes: Uint8Array) {
  let crc = 0xffff
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc
}

function encodeFrame(type: FrameType, payload: Uint8Array) {
  const frame = new Uint8Array(payload.length + 4)
  frame[0] = FRAME_SOF
  frame[1] = type ^ FRAME_TYPE_MASK
  frame.set(payload, 2)
  const view = new DataView(frame.buffer)
  view.setUint16(frame.length - 2, crc16CcittFalse(frame.subarray(1, -2)), true)
  return frame
}

function validateObjectId(objectId: number) {
  if (!Number.isInteger(objectId) || objectId < 0 || objectId >= UNUSED_OBJECT_ID) {
    throw new ViewerProtocolError('无效监视对象编号')
  }
}

export function encodeReadObject(objectId: number) {
  validateObjectId(objectId)
  return encodeFrame(FrameType.ReadObject, Uint8Array.of(objectId))
}

export function encodeReadMetadata(objectId: number) {
  validateObjectId(objectId)
  return encodeFrame(FrameType.ReadMetadata, Uint8Array.of(objectId))
}

export function encodeResetObject(objectId: number) {
  validateObjectId(objectId)
  return encodeFrame(FrameType.ResetObject, Uint8Array.of(objectId))
}

export function encodeSelectChannels(objectIds: readonly number[]) {
  if (objectIds.length !== 4) throw new ViewerProtocolError('SELECT_CHANNELS 必须包含 4 个通道')
  const selected = new Set<number>()
  for (const id of objectIds) {
    if (id === UNUSED_OBJECT_ID) continue
    validateObjectId(id)
    if (selected.has(id)) throw new ViewerProtocolError('监视通道不能重复绑定同一监视对象')
    selected.add(id)
  }
  return encodeFrame(FrameType.SelectChannels, Uint8Array.from(objectIds))
}

export function encodeSetObject(objectId: number, parameters: readonly number[]) {
  validateObjectId(objectId)
  if (
    parameters.length !== PARAMETER_COUNT ||
    !Array.from(parameters).every((value) => Number.isFinite(Math.fround(value)))
  ) {
    throw new ViewerProtocolError('必须提供五个有限的 float32 参数')
  }
  const payload = new Uint8Array(21)
  const view = new DataView(payload.buffer)
  view.setUint8(0, objectId)
  parameters.forEach((value, index) => view.setFloat32(1 + index * 4, value, true))
  return encodeFrame(FrameType.SetObject, payload)
}

function decodeParameters(view: DataView, offset: number): Parameters {
  return [
    view.getFloat32(offset, true),
    view.getFloat32(offset + 4, true),
    view.getFloat32(offset + 8, true),
    view.getFloat32(offset + 12, true),
    view.getFloat32(offset + 16, true),
  ]
}

function decodeMetadata(view: DataView, frame: Uint8Array): ObjectMetadataFrame {
  const decoder = new TextDecoder()
  const nameBytes = frame.subarray(4, 36)
  const terminator = nameBytes.indexOf(0)
  const parameterName = (index: number) => {
    const bytes = frame.subarray(36 + index * 5, 41 + index * 5)
    let length = bytes.length
    while (length > 0 && bytes[length - 1] === 0) length -= 1
    return decoder.decode(bytes.subarray(0, length))
  }
  return {
    type: FrameType.ObjectMetadata,
    status: view.getUint8(2) as ObjectInfoStatus,
    objectId: view.getUint8(3),
    name: decoder.decode(terminator === -1 ? nameBytes : nameBytes.subarray(0, terminator)),
    parameterNames: [
      parameterName(0),
      parameterName(1),
      parameterName(2),
      parameterName(3),
      parameterName(4),
    ],
  }
}

function decodeMonitor(view: DataView): MonitorFrame {
  const channels: MonitorChannelValue[] = []
  for (let index = 0; index < 4; index += 1) {
    const offset = 6 + index * 9
    channels.push({
      objectId: view.getUint8(offset),
      ref: view.getFloat32(offset + 1, true),
      measure: view.getFloat32(offset + 5, true),
    })
  }
  return { type: FrameType.Monitor, timestamp: view.getUint32(2, true), channels }
}

export function decodeFrame(frame: Uint8Array): ReceivedFrame {
  if (frame[0] !== FRAME_SOF) throw new ViewerProtocolError('无效帧头')
  const type = (frame[1] ^ FRAME_TYPE_MASK) as FrameType
  if (frame.length !== frameLengths.get(type)) throw new ViewerProtocolError('无效帧长度')
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength)
  if (crc16CcittFalse(frame.subarray(1, -2)) !== view.getUint16(frame.length - 2, true)) {
    throw new ViewerProtocolError('CRC 校验失败')
  }
  switch (type) {
    case FrameType.ObjectInfo:
      return {
        type,
        status: view.getUint8(2) as ObjectInfoStatus,
        objectId: view.getUint8(3),
        parameters: decodeParameters(view, 4),
      }
    case FrameType.ObjectMetadata:
      return decodeMetadata(view, frame)
    case FrameType.Monitor:
      return decodeMonitor(view)
    case FrameType.Ack:
      return {
        type,
        commandType: view.getUint8(2) as AckFrame['commandType'],
        status: view.getUint8(3) as AckStatus,
        objectId: view.getUint8(4),
        parameters: decodeParameters(view, 5),
      }
    default:
      throw new ViewerProtocolError(`不支持的接收帧类型：0x${type.toString(16)}`)
  }
}

// 在疑似日志正文内优先识别完整且 CRC 正确的 Viewer 帧，恢复受损二进制帧后的同步。
function findViewerFrameStart(bytes: Uint8Array, start: number, end: number) {
  let offset = bytes.indexOf(FRAME_SOF, start)
  while (offset !== -1 && offset < end) {
    const type = (bytes[offset + 1] ^ FRAME_TYPE_MASK) as FrameType
    const length = frameLengths.get(type)
    if (length && offset + length <= bytes.length) {
      try {
        decodeFrame(bytes.subarray(offset, offset + length))
        return offset
      } catch {
        // 继续寻找下一个完整且校验通过的帧。
      }
    }
    offset = bytes.indexOf(FRAME_SOF, offset + 1)
  }
  return -1
}

export class ViewerFrameParser {
  private buffer = new Uint8Array()

  private readonly textDecoder = new TextDecoder()

  push(chunk: Uint8Array, onLog?: (text: string) => void) {
    const combined = new Uint8Array(this.buffer.length + chunk.length)
    combined.set(this.buffer)
    combined.set(chunk, this.buffer.length)

    const frames: ReceivedFrame[] = []

    let offset = 0
    while (offset < combined.length) {
      const start = combined[offset]
      if (start === logStart) {
        let end = offset + 1
        while (end + 1 < combined.length && end - offset < maxLogFrameLength - 1) {
          if (combined[end] === carriageReturn && combined[end + 1] === lineFeed) break
          end += 1
        }

        const viewerStart = findViewerFrameStart(combined, offset + 1, end)
        if (viewerStart !== -1) {
          offset = viewerStart
          continue
        }

        if (
          end - offset < maxLogFrameLength - 1 &&
          end + 1 < combined.length &&
          combined[end] === carriageReturn &&
          combined[end + 1] === lineFeed
        ) {
          onLog?.(this.textDecoder.decode(combined.subarray(offset, end)))
          offset = end + 2
          continue
        }
        if (combined.length - offset < maxLogFrameLength) break
        offset += 1
        continue
      }
      if (start !== FRAME_SOF) {
        offset += 1
        continue
      }
      if (combined.length - offset < 2) break

      const type = (combined[offset + 1] ^ FRAME_TYPE_MASK) as FrameType
      const frameLength = frameLengths.get(type)
      if (!frameLength) {
        offset += 1
        continue
      }
      if (combined.length - offset < frameLength) break

      const candidate = combined.subarray(offset, offset + frameLength)
      try {
        frames.push(decodeFrame(candidate))
        offset += frameLength
      } catch {
        offset += 1
      }
    }

    this.buffer = combined.slice(offset)
    return frames
  }

  reset() {
    this.buffer = new Uint8Array()
  }
}
