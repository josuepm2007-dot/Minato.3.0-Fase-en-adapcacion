let memorySessionToken: string | null = null;
let memoryCsrfToken: string | null = null;
let sessionPromise: Promise<{ token: string; csrfToken: string }> | null = null;
let consumedInitialMeta = false;

function readBootChallengeFromDom(): string {
  if (typeof document === 'undefined' || consumedInitialMeta) return '';
  const el = document.querySelector('meta[name="minato-boot-challenge"]');
  const content = el?.getAttribute('content')?.trim() || '';
  if (content) {
    consumedInitialMeta = true;
  }
  return content;
}

async function fetchFreshBootChallenge(): Promise<string> {
  const fromDom = readBootChallengeFromDom();
  if (fromDom) return fromDom;

  const pageRes = await fetch('/', {
    method: 'GET',
    credentials: 'same-origin',
    headers: {
      Accept: 'text/html',
      'Cache-Control': 'no-store',
    },
  });
  if (!pageRes.ok) {
    throw new Error(`No se pudo obtener desafío de sesión (HTTP ${pageRes.status}).`);
  }
  const html = await pageRes.text();
  const match = html.match(
    /<meta\s+name=["']minato-boot-challenge["']\s+content=["']([^"']+)["']/i
  );
  if (!match?.[1]) {
    throw new Error('Desafío de sesión no encontrado en el servidor.');
  }
  return match[1].trim();
}

async function fetchSessionToken(
  forceRefresh = false
): Promise<{ token: string; csrfToken: string }> {
  if (memorySessionToken && memoryCsrfToken && !forceRefresh) {
    return { token: memorySessionToken, csrfToken: memoryCsrfToken };
  }
  if (!sessionPromise || forceRefresh) {
    sessionPromise = (async () => {
      const challenge = await fetchFreshBootChallenge();
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MinatoStudio',
        },
        body: JSON.stringify({ challenge }),
      });
      if (!res.ok) {
        throw new Error(`No se pudo inicializar sesión segura (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as {
        token?: string;
        csrfToken?: string;
      };
      if (!data.token) {
        throw new Error('El servidor no devolvió token de sesión.');
      }
      memorySessionToken = data.token;
      memoryCsrfToken = data.csrfToken || '';
      return { token: data.token, csrfToken: memoryCsrfToken };
    })().finally(() => {
      sessionPromise = null;
    });
  }
  return sessionPromise;
}

export function clearClientSession(): void {
  memorySessionToken = null;
  memoryCsrfToken = null;
}

export async function apiFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const { token, csrfToken } = await fetchSessionToken(false);
  const headers = new Headers(init.headers);
  headers.set('X-Minato-Session', token);
  if (csrfToken) headers.set('X-Minato-CSRF', csrfToken);
  let res = await fetch(input, {
    ...init,
    credentials: 'same-origin',
    headers,
  });
  if (res.status === 401) {
    const refreshed = await fetchSessionToken(true);
    headers.set('X-Minato-Session', refreshed.token);
    if (refreshed.csrfToken) headers.set('X-Minato-CSRF', refreshed.csrfToken);
    res = await fetch(input, {
      ...init,
      credentials: 'same-origin',
      headers,
    });
  }
  return res;
}

export type ClientApprovalScope =
  | 'agent_apply'
  | 'agent_apply_all'
  | 'agent_autonomous'
  | 'agent_command'
  | 'agent_tests'
  | 'workspace_file_create'
  | 'workspace_file_save'
  | 'workspace_folder_create'
  | 'workspace_rename'
  | 'workspace_delete'
  | 'live_studio_exec'
  | 'backup_restore'
  | 'media_save_to_project'
  | 'repo_import';

export async function fetchAuthenticatedBlobUrl(url: string): Promise<string> {
  const res = await apiFetch(url);
  if (!res.ok) {
    throw new Error(`No se pudo cargar recurso (${res.status}).`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function requestServerApproval(
  scope: ClientApprovalScope,
  payload: unknown
): Promise<string> {
  const res = await apiFetch('/api/approvals/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, payload }),
  });
  const data = await readJsonResponse<{ approvalToken?: string }>(
    res,
    'No se pudo obtener aprobación del servidor.'
  );
  if (!data.approvalToken) {
    throw new Error('Token de aprobación faltante.');
  }
  return data.approvalToken;
}

export async function readJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackMessage = 'Error en la comunicación con el servidor.'
): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackMessage} (HTTP ${res.status})`);
    }
    return {} as T;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const looksLikeHtml =
      trimmed.startsWith('<') || trimmed.toLowerCase().includes('<!doctype');
    if (looksLikeHtml) {
      throw new Error(
        `El servidor devolvió una respuesta HTML inesperada (HTTP ${res.status}). Si el servidor se estaba reiniciando, intenta nuevamente en unos segundos.`
      );
    }
    throw new Error(
      `Respuesta no válida del servidor (HTTP ${res.status}): ${trimmed.slice(0, 180)}`
    );
  }

  if (!res.ok) {
    const errMsg =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `${fallbackMessage} (HTTP ${res.status})`;
    throw new Error(errMsg);
  }

  return parsed as T;
}
