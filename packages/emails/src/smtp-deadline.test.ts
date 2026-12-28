import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { afterEach, expect, it, vi } from 'vitest'
import { sendVia } from './transport'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('disconnects from an SMTP server that keeps a send open past the limit', async () => {
  vi.stubEnv('NODE_ENV', 'development')
  const limit = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)

  let disconnected: Promise<unknown> | undefined
  const server = createServer((socket) => {
    socket.on('error', () => {})
    disconnected = once(socket, 'close')
    socket.write('220 ready\r\n')
    // The greeting is answered with a reply that says more lines will follow.
    socket.once('data', () => {
      socket.write('250-more\r\n')
      limit.abort()
    })
    socket.resume()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await expect(
      sendVia(
        {
          provider: 'smtp',
          mode: 'local-dev',
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          secure: false,
          from: 'a@example.com',
        },
        { to: 'dest@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' },
      ),
    ).rejects.toThrow('SMTP: request timed out after 120 seconds')
    expect(timeout).toHaveBeenCalledWith(120_000)
    expect(disconnected).toBeDefined()
    await disconnected
  } finally {
    server.close()
  }
})
