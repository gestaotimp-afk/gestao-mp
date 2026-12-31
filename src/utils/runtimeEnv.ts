const DESKTOP_MODE_STORAGE_KEY = 'mp_desktop_runtime';

export function isStudioRuntime(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('desktop') === '1') {
      window.sessionStorage.setItem(DESKTOP_MODE_STORAGE_KEY, '1');
      return false;
    }
    if (window.sessionStorage.getItem(DESKTOP_MODE_STORAGE_KEY) === '1') {
      return false;
    }
  } catch {
    // Ignore storage access errors
  }

  const host = window.location.hostname.toLowerCase();
  const port = window.location.port;

  if (host === 'localhost' || host === '127.0.0.1') {
    const portNum = Number(port);
    if (!Number.isNaN(portNum) && portNum >= 47832) {
      return false;
    }
    return import.meta.env.DEV || port === '3000' || port === '5173';
  }

  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }

  return (
    inIframe ||
    host.includes('aistudio') ||
    host.startsWith('ais-dev-') ||
    host.startsWith('ais-pre-') ||
    host.endsWith('.run.app')
  );
}

export function isDesktopExeRuntime(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('desktop') === '1') {
      window.sessionStorage.setItem(DESKTOP_MODE_STORAGE_KEY, '1');
      return true;
    }
    if (window.sessionStorage.getItem(DESKTOP_MODE_STORAGE_KEY) === '1') {
      return true;
    }
  } catch {
    // Ignore storage access errors
  }

  const host = window.location.hostname.toLowerCase();
  const portNum = Number(window.location.port);
  return (
    (host === 'localhost' || host === '127.0.0.1') &&
    !Number.isNaN(portNum) &&
    portNum >= 47832
  );
}
