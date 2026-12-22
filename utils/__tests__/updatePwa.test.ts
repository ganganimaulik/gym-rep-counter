import { updatePwa } from '../updatePwa'

function fixture(state?: ServiceWorkerState) {
  let notify = () => {}
  const worker = {
    state,
    postMessage: jest.fn(),
    addEventListener: jest.fn((_: string, callback: () => void) => {
      notify = callback
    }),
    removeEventListener: jest.fn(),
  }
  const registration = {
    update: jest.fn().mockResolvedValue(undefined),
    installing: state === 'installing' ? worker : null,
    waiting: state === 'installed' ? worker : null,
  }
  const container = {
    getRegistration: async () => registration,
  } as unknown as ServiceWorkerContainer
  return {
    container,
    registration,
    worker,
    change(next: ServiceWorkerState) {
      worker.state = next
      notify()
    },
  }
}

test('checks for a new version even when nothing is waiting', async () => {
  const { container, registration } = fixture()
  await updatePwa(container)
  expect(registration.update).toHaveBeenCalledTimes(1)
})

test.each(['installing', 'installed'] as const)(
  'waits for activation from %s',
  async (state) => {
    const { container, worker, change } = fixture(state)
    const ready = updatePwa(container)
    await Promise.resolve()
    await Promise.resolve()
    if (state === 'installing') {
      expect(worker.postMessage).not.toHaveBeenCalled()
      change('installed')
    }
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'activate-update' })
    change('activated')
    await ready
    expect(worker.removeEventListener).toHaveBeenCalled()
  },
)

test('rejects a failed install without activating it', async () => {
  const { container, worker, change } = fixture('installing')
  const ready = updatePwa(container)
  await Promise.resolve()
  await Promise.resolve()
  change('redundant')
  await expect(ready).rejects.toThrow('Update failed')
  expect(worker.postMessage).not.toHaveBeenCalled()
})

test('rejects a failed network check', async () => {
  const { container, registration } = fixture()
  registration.update.mockRejectedValue(new Error('offline'))
  await expect(updatePwa(container)).rejects.toThrow('offline')
})
