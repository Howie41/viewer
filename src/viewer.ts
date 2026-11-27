import type { Parameters, ParameterNames } from '@/protocol/viewerProtocol'

/** 下位机监视对象在调试客户端中的状态。 */
export type Object = {
  id: number
  name: string
  parameterNames: ParameterNames
  parameters: Parameters
  resetState: 'idle' | 'pending' | 'confirmed' | 'unknown'
  ref: number
  measure: number
}

/** 带下位机时间戳的监视采样。 */
export type Sample = {
  timestamp: number
  ref: number
  measure: number
}

/** 绑定监视对象并保存采样历史的监视通道。 */
export type Channel = {
  id: number
  objectId: number
  samples: Sample[]
  revision: number
}
