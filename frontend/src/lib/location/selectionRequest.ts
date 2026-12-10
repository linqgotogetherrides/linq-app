export async function resolveLatestSelection<T>(
  resolve: () => Promise<T>,
  isCurrent: () => boolean,
  commit: (value: T) => void,
  onError: (error: unknown) => void
): Promise<void> {
  try {
    const value = await resolve();
    if (isCurrent()) commit(value);
  } catch (error) {
    if (isCurrent()) onError(error);
  }
}
