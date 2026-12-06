/** Listen for browser navigation and a route's local pushState/replaceState event. */
export function subscribeHashChannel(event: string, sync: () => void): () => void {
  const events = ['hashchange', 'popstate', event];
  for (const name of events) window.addEventListener(name, sync);
  return (): void => {
    for (const name of events) window.removeEventListener(name, sync);
  };
}
