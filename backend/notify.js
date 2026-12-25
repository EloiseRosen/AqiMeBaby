// This endpoint is configured by the operator. No request input reaches the URL.
async function deliverWarning(endpoint, body, send = fetch) {
  if (!endpoint) return
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error()
    const response = await send(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
      headers: { 'Content-Type': 'application/json' }, body,
    })
    await response.body?.cancel()
    if (!response.ok) throw new Error()
  } catch {
    // Never log the URL, its credentials, the response, or a raw fetch error.
    console.error('{"event":"activity_delivery_failed"}')
  }
}

module.exports = { deliverWarning };
