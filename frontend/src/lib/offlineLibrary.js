let registration;

export function registerOfflineLibrary() {
  if (!import.meta.env?.PROD || !globalThis.isSecureContext || !globalThis.navigator?.serviceWorker) return;
  registration ||= navigator.serviceWorker.register("/sw.js").catch(() => { registration = null; });
  return registration;
}

export async function prepareOfflineLibrary() {
  const worker = await registerOfflineLibrary();
  if (!worker || navigator.onLine === false) return;
  const ready = await navigator.serviceWorker.ready;
  ready.active?.postMessage("prepare-offline-library");
}
