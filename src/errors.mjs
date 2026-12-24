export const CANCELLED_MESSAGE = 'Ark 套餐查询已取消'

export function cancelledError() {
  const error = new Error(CANCELLED_MESSAGE)
  error.code = 'CANCELLED'
  return error
}

export function isCancelled(error, signal) {
  return Boolean(signal?.aborted) || error?.code === 'CANCELLED' ||
    (error instanceof Error && error.message === CANCELLED_MESSAGE)
}
