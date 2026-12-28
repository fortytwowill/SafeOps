import { describe, expect, it } from 'vitest'
import type { AutomationGraph } from '@beaconhs/forms-core'
import { describeFlowWebhookError, validateFlowWebhookConfiguration } from './webhook-policy'

function webhookGraph(url: string): AutomationGraph {
  return {
    schemaVersion: 1,
    nodes: [
      {
        id: 'trigger',
        position: { x: 0, y: 0 },
        data: { kind: 'trigger', trigger: { trigger: 'on_submit' } },
      },
      {
        id: 'webhook',
        position: { x: 100, y: 0 },
        data: {
          kind: 'action',
          action: { action: 'webhook', url, method: 'POST' },
        },
      },
    ],
    edges: [{ id: 'edge', source: 'trigger', target: 'webhook', sourceHandle: 'next' }],
  }
}

describe('flow webhook persistence policy', () => {
  it.each([
    ['plain HTTP', 'http://hooks.example.com/receive', /must use HTTPS/],
    ['localhost', 'https://localhost/receive', /reserved for local or private use/],
    ['private IPv4', 'https://10.1.2.3/receive', /blocked non-public/],
    ['IPv6 loopback', 'https://[::1]/receive', /blocked non-public/],
  ])('rejects %s destinations', async (_label, url, error) => {
    const result = await validateFlowWebhookConfiguration(webhookGraph(url), {
      resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    })
    expect(result).toMatchObject({
      ok: false,
      nodeId: 'webhook',
      error: expect.stringMatching(error),
    })
  })

  it('rejects a public-looking hostname when DNS includes a private answer', async () => {
    const result = await validateFlowWebhookConfiguration(
      webhookGraph('https://hooks.example.com/receive'),
      {
        resolver: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '169.254.169.254', family: 4 },
        ],
      },
    )
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/could not be verified/),
    })
  })

  it('accepts a public HTTPS destination and resolves a repeated host only once', async () => {
    const graph = webhookGraph('https://hooks.example.com/first')
    graph.nodes.push({
      id: 'webhook-two',
      position: { x: 200, y: 0 },
      data: {
        kind: 'action',
        action: {
          action: 'webhook',
          url: 'https://hooks.example.com/second',
          method: 'PUT',
        },
      },
    })
    let calls = 0
    const result = await validateFlowWebhookConfiguration(graph, {
      resolver: async () => {
        calls++
        return [{ address: '93.184.216.34', family: 4 }]
      },
    })
    expect(result).toEqual({ ok: true })
    expect(calls).toBe(1)
  })

  const manyHosts = (count: number) => {
    const graph = webhookGraph('https://h0.example.com/')
    const hook = graph.nodes.pop()!
    for (let i = 0; i < count; i++) {
      const action = {
        action: 'webhook' as const,
        method: 'POST' as const,
        url: `https://h${i}.example.com/`,
      }
      graph.nodes.push({ ...hook, id: `webhook-${i}`, data: { kind: 'action', action } })
    }
    return graph
  }

  it('looks hosts up one at a time and stops at the first failure', async () => {
    let running = 0
    let most = 0
    const looked: string[] = []
    const result = await validateFlowWebhookConfiguration(manyHosts(20), {
      resolver: async (hostname) => {
        looked.push(hostname)
        most = Math.max(most, ++running)
        await new Promise((resolve) => setTimeout(resolve, 1))
        running--
        if (hostname === 'h3.example.com') throw new Error('No answer')
        return [{ address: '93.184.216.34', family: 4 }]
      },
    })
    expect(result).toMatchObject({ ok: false, nodeId: 'webhook-3' })
    expect(most).toBe(1)
    expect(looked).toHaveLength(4)
  })

  it('refuses a flow with too many webhook hosts before any lookup', async () => {
    let calls = 0
    const result = await validateFlowWebhookConfiguration(manyHosts(26), {
      resolver: async () => {
        calls++
        return [{ address: '93.184.216.34', family: 4 }]
      },
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/no more than 25/) })
    expect(calls).toBe(0)
  })

  it('sanitizes failure detail without exposing request values', () => {
    expect(describeFlowWebhookError(new Error('failure\nwith\tcontrols'))).toBe(
      'failure with controls',
    )
    expect(describeFlowWebhookError(null)).toBe('Outbound request failed.')
  })
})
