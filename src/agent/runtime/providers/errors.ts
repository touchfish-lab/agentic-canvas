export class ProviderRequestError extends Error {
  readonly status: number
  readonly body: string

  constructor(message: string, status: number, body = '') {
    super(message)
    this.name = 'ProviderRequestError'
    this.status = status
    this.body = body
  }
}
