import { createServer } from 'node:http'
import process from 'node:process'

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(body))
}

async function readJson(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname
  if (request.method === 'GET' && pathname === '/health') {
    return sendJson(response, 200, { status: 'ok' })
  }
  if (request.method === 'POST' && pathname === '/v1/rates/couriers') {
    return sendJson(response, 200, {
      success: true,
      pricing: [{
        courier_code: 'jne',
        courier_service_code: 'REG',
        courier_name: 'JNE',
        courier_service_name: 'Regular',
        price: 18000,
        duration: '3-5 days',
      }],
    })
  }
  if (request.method === 'POST' && pathname === '/v1/orders') {
    const order = await readJson(request)
    return sendJson(response, 201, {
      success: true,
      courier: {
        company: 'jne',
        waybill_id: `E2E-${order.reference_id}`,
        tracking_id: `tracking-${order.reference_id}`,
        link: 'https://track.biteship.com/',
      },
    })
  }
  const trackingMatch = pathname.match(/^\/v1\/trackings\/([^/]+)\/couriers\/([^/]+)$/)
  if (request.method === 'GET' && trackingMatch) {
    const waybill = decodeURIComponent(trackingMatch[1])
    const courier = decodeURIComponent(trackingMatch[2])
    if (!waybill.startsWith('E2E-') || courier !== 'jne') {
      return sendJson(response, 404, { success: false })
    }
    return sendJson(response, 200, {
      success: true,
      status: 'picked_up',
      history: [{
        status: 'picked_up',
        updated_at: new Date().toISOString(),
        note: 'Paket dijemput di gudang uji',
      }],
    })
  }
  return sendJson(response, 404, { error: 'Unknown local shipping mock route.' })
})

const port = Number(process.env.E2E_SHIPPING_MOCK_PORT)
server.listen(port, '127.0.0.1', () => {
  console.log(`Local E2E shipping provider listening on 127.0.0.1:${port}`)
})
server.on('error', (error) => {
  console.error('Local E2E shipping provider failed to start.', error)
  process.exitCode = 1
})
