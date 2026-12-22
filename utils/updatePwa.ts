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

// A network navigation can already be showing the waiting worker's release.
// Ask the installed worker for its build ID before offering a reload.
export function watchPwaUpdates(
  version: string,
  setAvailable: (ready: boolean) => void,
) {
  const container = navigator.serviceWorker
  let disposed = false
  let cleanup: (() => void) | undefined
  container.ready.then((registration) => {
    if (disposed) return
    let candidate: ServiceWorker | null = null
    const onVersion = (event: MessageEvent) => {
      if (
        event.data?.type === 'pwa-version' &&
        event.source === candidate &&
        typeof event.data.version === 'string'
      ) {
        setAvailable(event.data.version !== version)
      }
    }
    const inspect = () => {
      const worker = registration.installing ?? registration.waiting
      if (worker !== candidate) {
        candidate?.removeEventListener('statechange', inspect)
        candidate = worker
        candidate?.addEventListener('statechange', inspect)
        setAvailable(false)
      }
      if (worker?.state === 'installed' && registration.active)
        worker.postMessage({ type: 'get-version' })
    }
    const check = () => {
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine &&
        !registration.installing
      ) {
        registration.update().catch(() => {}) // Keep the current version on network failure.
      }
    }
    container.addEventListener('message', onVersion)
    registration.addEventListener('updatefound', inspect)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    const timer = setInterval(check, 15 * 60 * 1000)
    inspect()
    check()
    cleanup = () => {
      clearInterval(timer)
      candidate?.removeEventListener('statechange', inspect)
      container.removeEventListener('message', onVersion)
      registration.removeEventListener('updatefound', inspect)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  })
  return () => {
    disposed = true
    cleanup?.()
  }
}
