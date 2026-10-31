/** 统一错误码：脚本与 agent 都按码判断，不解析文案。 */
export type ErrorCode =
  | 'BAD_ARGS'
  | 'INVALID_BVID'
  | 'NEED_LOGIN'
  | 'RISK_CONTROL'
  | 'NO_SUBTITLE'
  | 'NO_STORYBOARD'
  | 'HTTP_ERROR'
  | 'NETWORK'
  | 'UNKNOWN'

export const EXIT_CODES: Record<ErrorCode, number> = {
  BAD_ARGS: 2,
  INVALID_BVID: 2,
  NEED_LOGIN: 3,
  RISK_CONTROL: 4,
  NETWORK: 4,
  HTTP_ERROR: 4,
  NO_SUBTITLE: 5,
  NO_STORYBOARD: 5,
  UNKNOWN: 1,
}

export class BiliError extends Error {
  readonly code: ErrorCode
  readonly hint?: string
  readonly details?: Record<string, unknown>

  constructor(code: ErrorCode, message: string, options: { hint?: string; details?: Record<string, unknown> } = {}) {
    super(message)
    this.name = 'BiliError'
    this.code = code
    if (options.hint) this.hint = options.hint
    if (options.details) this.details = options.details
  }

  get exitCode(): number {
    return EXIT_CODES[this.code]
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.details ? { details: this.details } : {}),
    }
  }
}

export function asBiliError(err: unknown): BiliError {
  if (err instanceof BiliError) return err
  if (err instanceof Error) {
    return new BiliError('UNKNOWN', err.message, { details: { name: err.name } })
  }
  return new BiliError('UNKNOWN', String(err))
}
