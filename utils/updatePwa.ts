// The active worker keeps serving the previous offline bundle until the new
// worker has cached every asset. Only an explicit Reload may bypass waiting.
export async function updatePwa(container: ServiceWorkerContainer) {
  const registration = await container.getRegistration()
  if (!registration) throw new Error('No service worker registration')
  await registration.update()
  const worker = registration.installing ?? registration.waiting
  if (!worker) return

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => finish(new Error('Update timed out')),
      30000,
    )
    const finish = (error?: Error) => {
      clearTimeout(timeout)
      worker.removeEventListener('statechange', check)
      if (error) reject(error)
      else resolve()
    }
    const check = () => {
      switch (worker.state) {
        case 'installed':
          worker.postMessage({ type: 'activate-update' })
          break
        case 'activated':
          finish()
          break
        case 'redundant':
          finish(new Error('Update failed'))
      }
    }
    worker.addEventListener('statechange', check)
    check()
  })
}
