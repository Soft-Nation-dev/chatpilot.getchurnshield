import { Request, Response, NextFunction } from 'express'
import { timingSafeEqual } from 'node:crypto'

function safeEqual(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual)
  const expectedBuffer = Buffer.from(expected)
  return (
    expectedBuffer.length > 0 &&
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  )
}

export function bullBoardAuthMiddleware(username: string, password: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Missing configuration must never fall back to known default credentials.
    if (!username || !password) {
      res.sendStatus(503)
      return
    }

    const authHeader = req.headers.authorization
    if (!authHeader || !authHeader.startsWith('Basic ')) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Bull Board"')
      res.sendStatus(401)
      return
    }

    let credentials = ''
    try {
      credentials = Buffer.from(authHeader.slice(6), 'base64').toString('utf8')
    } catch {
      res.setHeader('WWW-Authenticate', 'Basic realm="Bull Board"')
      res.sendStatus(401)
      return
    }

    const separator = credentials.indexOf(':')
    if (separator < 0) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Bull Board"')
      res.sendStatus(401)
      return
    }

    const inputUsername = credentials.slice(0, separator)
    const inputPassword = credentials.slice(separator + 1)
    if (
      safeEqual(inputUsername, username) &&
      safeEqual(inputPassword, password)
    ) {
      return next()
    }

    res.setHeader('WWW-Authenticate', 'Basic realm="Bull Board"')
    res.sendStatus(401)
    return
  }
}
