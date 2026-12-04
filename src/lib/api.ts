import { uploadPresigned } from '@vercel/blob/client';

import type { AuthUser, KnowledgeDocument } from '../types';

export const ALLOWED_EXTENSIONS = ['pdf', 'docx', 'txt', 'md'];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');

  const response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string })
    | null;

  if (!response.ok) {
    throw new ApiError(payload?.error || `Erreur ${response.status}`, response.status);
  }
  return payload as T;
}

async function csrfToken() {
  const { csrfToken: token } = await request<{ csrfToken: string }>('/api/auth/csrf');
  return token;
}

export const auth = {
  /** Session courante, ou null si non connecté. */
  async session(): Promise<AuthUser | null> {
    const session = await request<{ user?: { id?: string; email?: string; name?: string | null } } | null>(
      '/api/auth/session',
    );
    if (!session?.user?.id || !session.user.email) return null;
    return {
      id: session.user.id,
      email: session.user.email,
      profile: session.user.name ? { name: session.user.name } : null,
    };
  },

  async registrationOpen(): Promise<boolean> {
    try {
      return (await request<{ open: boolean }>('/api/register')).open;
    } catch {
      return false;
    }
  },

  async login(email: string, password: string): Promise<AuthUser> {
    const token = await csrfToken();
    const response = await fetch('/api/auth/callback/credentials', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-auth-return-redirect': '1',
      },
      body: new URLSearchParams({ csrfToken: token, email, password, callbackUrl: '/' }),
    });
    const { url } = (await response.json().catch(() => ({ url: '' }))) as { url?: string };
    const failed = !response.ok || (url ? new URL(url, location.origin).searchParams.has('error') : true);
    const user = failed ? null : await auth.session();
    if (!user) throw new ApiError('Identifiants incorrects, ou compte temporairement verrouillé.', 401);
    return user;
  },

  async register(email: string, password: string): Promise<AuthUser> {
    await request('/api/register', { method: 'POST', body: JSON.stringify({ email, password }) });
    return auth.login(email, password);
  },

  async logout() {
    const token = await csrfToken();
    await fetch('/api/auth/signout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-auth-return-redirect': '1',
      },
      body: new URLSearchParams({ csrfToken: token, callbackUrl: '/' }),
    });
  },
};

export const documents = {
  async list(): Promise<KnowledgeDocument[]> {
    return (await request<{ documents: KnowledgeDocument[] }>('/api/documents')).documents;
  },

  /** Envoi direct navigateur → Vercel Blob (privé), puis indexation côté serveur. */
  async upload(file: File, userId: string): Promise<KnowledgeDocument> {
    const extension = file.name.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      throw new Error(`${file.name} : format non pris en charge.`);
    }
    if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} dépasse 10 Mo.`);

    const blob = await uploadPresigned(`${userId}/${crypto.randomUUID()}/${file.name}`, file, {
      access: 'private',
      handleUploadUrl: '/api/blob-upload',
    });
    const { document } = await request<{ document: KnowledgeDocument }>('/api/documents', {
      method: 'POST',
      body: JSON.stringify({ pathname: blob.pathname }),
    });
    return document;
  },

  async remove(id: string): Promise<{ storageWarning: string | null }> {
    return request(`/api/documents?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
};

export const mcp = {
  /** Lien MCP complet (clé incluse), ou null si non configuré. */
  async link(): Promise<string | null> {
    try {
      return (await request<{ url: string }>('/api/mcp-link')).url;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
};
