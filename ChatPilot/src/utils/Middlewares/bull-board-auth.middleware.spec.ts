import { bullBoardAuthMiddleware } from './bull-board-auth.middleware'

describe('bullBoardAuthMiddleware', () => {
  const response = () => {
    const res: any = {
      headers: {},
      statusCode: 200,
      setHeader(name: string, value: string) {
        this.headers[name] = value
      },
      sendStatus(code: number) {
        this.statusCode = code
        return this
      },
    }
    return res
  }

  it('allows the configured username and password', () => {
    const req: any = {
      headers: {
        authorization: `Basic ${Buffer.from('operator:long-secret').toString('base64')}`,
      },
    }
    const res = response()
    const next = jest.fn()

    bullBoardAuthMiddleware('operator', 'long-secret')(req, res, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBe(200)
  })

  it('rejects missing credentials and does not use defaults', () => {
    const req: any = { headers: {} }
    const res = response()
    const next = jest.fn()

    bullBoardAuthMiddleware('', '')(req, res, next)

    expect(res.statusCode).toBe(503)
    expect(next).not.toHaveBeenCalled()
  })

  it('rejects invalid credentials', () => {
    const req: any = {
      headers: {
        authorization: `Basic ${Buffer.from('admin:password').toString('base64')}`,
      },
    }
    const res = response()
    const next = jest.fn()

    bullBoardAuthMiddleware('operator', 'long-secret')(req, res, next)

    expect(res.statusCode).toBe(401)
    expect(next).not.toHaveBeenCalled()
  })
})
