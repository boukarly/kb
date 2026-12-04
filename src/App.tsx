import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Database,
  FileText,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { auth, documents as documentsApi, mcp } from './lib/api';
import type { AuthUser, DashboardStats, KnowledgeDocument } from './types';

type Screen = 'login' | 'signup';

/* ── Helpers ───────────────────────────────────────── */

function formatBytes(bytes: number) {
  if (!bytes) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`;
}

function initials(email: string) {
  const parts = email.split('@')[0].split(/[._-]/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return email.slice(0, 2).toUpperCase();
}

function statusLabel(status: string) {
  const map: Record<string, string> = {
    ready: 'Prêt',
    failed: 'Erreur',
    uploaded: 'Envoyé',
    extracting: 'Extraction',
    chunking: 'Découpage',
  };
  return map[status] ?? status;
}

/* ── Left Decoration Panel (Auth) ─────────────────── */
function AuthLeftPanel() {
  return (
    <div className="auth-panel-left">
      <div className="auth-orb-1" />
      <div className="auth-orb-2" />
      <div className="auth-panel-left-content">
        <div className="auth-panel-left-badge">
          <Sparkles size={12} />
          Base de connaissance IA
        </div>
        <h2>
          Votre savoir,<br />
          accessible partout
        </h2>
        <p>
          Importez vos documents, cherchez en langage naturel et
          connectez votre bibliothèque à ChatGPT via MCP en un clic.
        </p>
      </div>
    </div>
  );
}

/* ── Login Screen ──────────────────────────────────── */
interface LoginProps {
  onSuccess: (user: AuthUser) => void;
  onNavigate: (screen: Screen) => void;
  registrationOpen: boolean;
}

function LoginScreen({ onSuccess, onNavigate, registrationOpen }: LoginProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onSuccess(await auth.login(email, password));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Connexion impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-root">
      <AuthLeftPanel />
      <div className="auth-panel-right">
        <div className="auth-card">
          <div className="auth-logo">
            <div className="auth-logo-icon">
              <BookOpen size={18} />
            </div>
            <span className="auth-logo-text">Knowledge Base</span>
          </div>

          <h1 className="auth-title">Bon retour 👋</h1>
          <p className="auth-subtitle">Connectez-vous pour accéder à votre bibliothèque.</p>

          <form onSubmit={(e) => void handleLogin(e)}>
            <div className="field-group">
              <label className="field-label">Adresse email</label>
              <input
                className={`field-input${error ? ' error-ring' : ''}`}
                type="email"
                required
                placeholder="vous@exemple.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </div>
            <div className="field-group">
              <label className="field-label">Mot de passe</label>
              <input
                className={`field-input${error ? ' error-ring' : ''}`}
                type="password"
                required
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>

            {error && (
              <div className="alert-error">
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                {error}
              </div>
            )}

            <button className="btn-primary" disabled={busy} style={{ marginTop: '20px' }}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : null}
              {busy ? 'Connexion en cours…' : 'Se connecter'}
            </button>
          </form>

          {registrationOpen && (
            <div className="auth-footer">
              Première utilisation ?{' '}
              <button onClick={() => onNavigate('signup')}>Créer le compte propriétaire</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Sign Up Screen ────────────────────────────────── */
interface SignupProps {
  onSuccess: (user: AuthUser) => void;
  onNavigate: (screen: Screen) => void;
}

function SignupScreen({ onSuccess, onNavigate }: SignupProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSignup(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError('Les mots de passe ne correspondent pas.');
      return;
    }
    if (password.length < 10) {
      setError('Le mot de passe doit comporter au moins 10 caractères.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      onSuccess(await auth.register(email, password));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Inscription impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-root">
      <AuthLeftPanel />
      <div className="auth-panel-right">
        <div className="auth-card">
          <div className="auth-logo">
            <div className="auth-logo-icon"><BookOpen size={18} /></div>
            <span className="auth-logo-text">Knowledge Base</span>
          </div>

          <h1 className="auth-title">Créer le compte</h1>
          <p className="auth-subtitle">
            Compte propriétaire de votre bibliothèque documentaire IA.
          </p>

          <form onSubmit={(e) => void handleSignup(e)}>
            <div className="field-group">
              <label className="field-label">Adresse email</label>
              <input
                className="field-input"
                type="email"
                required
                placeholder="vous@exemple.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </div>
            <div className="field-group">
              <label className="field-label">Mot de passe</label>
              <input
                className={`field-input${error && error.includes('mot de passe') ? ' error-ring' : ''}`}
                type="password"
                required
                placeholder="Au moins 10 caractères"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            <div className="field-group">
              <label className="field-label">Confirmer le mot de passe</label>
              <input
                className={`field-input${error && error.includes('correspondent') ? ' error-ring' : ''}`}
                type="password"
                required
                placeholder="••••••••"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </div>

            {error && (
              <div className="alert-error">
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                {error}
              </div>
            )}

            <button className="btn-primary" disabled={busy} style={{ marginTop: '20px' }}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : null}
              {busy ? 'Création en cours…' : 'Créer mon compte'}
            </button>
          </form>

          <div className="auth-footer">
            Déjà inscrit ?{' '}
            <button onClick={() => onNavigate('login')}>Se connecter</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Dashboard ─────────────────────────────────────── */
interface DashboardProps {
  user: AuthUser;
  onLogout: () => void;
}

function Dashboard({ user, onLogout }: DashboardProps) {
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [dragover, setDragover] = useState(false);

  // Lien complet (avec clé) fourni par le serveur ; l'affichage reste masqué.
  const [mcpLink, setMcpLink] = useState<string | null>(null);
  const [mcpState, setMcpState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const mcpDisplay = `${window.location.origin}/api/mcp?key=••••••••••••`;

  const stats = useMemo<DashboardStats>(
    () => ({
      totalCount: documents.length,
      readyCount: documents.filter((d) => d.status === 'ready').length,
      processingCount: documents.filter((d) =>
        ['uploaded', 'extracting', 'chunking'].includes(d.status),
      ).length,
      errorCount: documents.filter((d) => d.status === 'failed').length,
    }),
    [documents],
  );

  const visible = useMemo(() => {
    const value = query.trim().toLowerCase();
    return value
      ? documents.filter((d) =>
          `${d.title} ${d.original_filename}`.toLowerCase().includes(value),
        )
      : documents;
  }, [documents, query]);

  useEffect(() => {
    void load();
    mcp
      .link()
      .then((link) => {
        setMcpLink(link);
        setMcpState(link ? 'ready' : 'missing');
      })
      .catch(() => setMcpState('missing'));
  }, []);

  async function load() {
    setLoadingDocs(true);
    try {
      setDocuments(await documentsApi.list());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Chargement impossible.');
    } finally {
      setLoadingDocs(false);
    }
  }

  async function copyMcpUrl() {
    try {
      if (!mcpLink) return;
      await navigator.clipboard.writeText(mcpLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Impossible de copier le lien MCP.');
    }
  }

  async function upload(fileList: FileList | null) {
    if (!fileList?.length) return;
    setBusy(true);
    setError('');
    setNotice('');

    const failures: string[] = [];
    let indexed = 0;

    // Un fichier à la fois : l'extraction d'un gros PDF est coûteuse côté serveur.
    for (const file of Array.from(fileList)) {
      try {
        const document = await documentsApi.upload(file, user.id);
        if (document.status === 'ready') indexed++;
        else failures.push(`${file.name} : ${document.error_message || 'traitement impossible.'}`);
      } catch (caught) {
        failures.push(caught instanceof Error ? caught.message : `${file.name} : erreur inattendue.`);
      }
    }

    if (indexed) setNotice(`${indexed} document${indexed > 1 ? 's' : ''} indexé${indexed > 1 ? 's' : ''}.`);
    if (failures.length) setError(failures.join(' · '));
    await load();
    setBusy(false);
  }

  async function remove(doc: KnowledgeDocument) {
    if (!window.confirm(`Supprimer « ${doc.title} » ?`)) return;
    setError('');
    try {
      const { storageWarning } = await documentsApi.remove(doc.id);
      setDocuments((items) => items.filter((item) => item.id !== doc.id));
      if (storageWarning) setNotice(`Document supprimé. Fichier source : ${storageWarning}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Suppression impossible.');
    }
  }

  const statCards = [
    {
      label: 'Total documents',
      value: stats.totalCount,
      icon: <Database size={16} />,
      iconBg: '#f5f5f0',
      iconColor: '#525252',
      accent: '',
    },
    {
      label: 'Prêts',
      value: stats.readyCount,
      icon: <CheckCircle2 size={16} />,
      iconBg: '#f0fdf4',
      iconColor: '#15803d',
      accent: 'accent-green',
    },
    {
      label: 'En traitement',
      value: stats.processingCount,
      icon: <Loader2 size={16} />,
      iconBg: '#fffbeb',
      iconColor: '#b45309',
      accent: 'accent-orange',
    },
    {
      label: 'Erreurs',
      value: stats.errorCount,
      icon: <AlertCircle size={16} />,
      iconBg: '#fff1f2',
      iconColor: '#be123c',
      accent: 'accent-rose',
    },
  ];

  return (
    <div className="dash-root">
      {/* ── Sidebar ── */}
      <aside className="dash-sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-mark"><BookOpen size={16} /></div>
          <span className="sidebar-logo-name">Knowledge Base</span>
        </div>

        <span className="sidebar-section-label">Navigation</span>
        <button className="sidebar-nav-item active">
          <Database size={15} /> Bibliothèque
        </button>
        <button className="sidebar-nav-item">
          <Search size={15} /> Rechercher
        </button>
        <button className="sidebar-nav-item">
          <Link2 size={15} /> Intégrations MCP
        </button>

        <div className="sidebar-bottom">
          <div className="sidebar-user-card">
            <div className="sidebar-avatar">
              {initials(user.email)}
            </div>
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user.profile?.name || user.email.split('@')[0]}</div>
              <div className="sidebar-user-email">{user.email}</div>
            </div>
            <button className="sidebar-logout-btn" onClick={onLogout} title="Déconnexion">
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      {/* ── Main ── */}
      <div className="dash-main">
        <header className="dash-topbar">
          <div className="dash-topbar-title">Bibliothèque</div>
          <div className="dash-topbar-right">
            <div className="topbar-search">
              <Search size={14} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher un document…"
              />
            </div>
          </div>
        </header>

        <main className="dash-content">
          {/* Stats */}
          <section className="stats-grid">
            {statCards.map((card) => (
              <div key={card.label} className={`stat-card${card.accent ? ' ' + card.accent : ''}`}>
                <div className="stat-card-icon" style={{ background: card.iconBg, color: card.iconColor }}>
                  {card.icon}
                </div>
                <div>
                  <div className="stat-card-label">{card.label}</div>
                  <div className="stat-card-value">{card.value}</div>
                </div>
              </div>
            ))}
          </section>

          {/* MCP Card */}
          <section className="mcp-card">
            <div className="mcp-card-header">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <Link2 size={15} color="#fff" />
                  <div className="mcp-card-title">Endpoint MCP</div>
                </div>
                <div className="mcp-card-desc">
                  Connectez votre bibliothèque à ChatGPT, Claude ou tout client MCP. « Copier » donne le lien complet, clé incluse : ne le partagez pas.
                </div>
              </div>
              <div className="mcp-badge">
                <Sparkles size={10} style={{ display: 'inline', marginRight: '3px' }} />
                Actif
              </div>
            </div>
            <div className="mcp-url-row">
              <div className="mcp-url-text">
                {mcpState === 'missing'
                  ? 'Clé MCP non configurée sur cet environnement'
                  : mcpDisplay}
              </div>
              <button
                type="button"
                className={`mcp-copy-btn${copied ? ' copied' : ''}`}
                disabled={mcpState !== 'ready'}
                onClick={() => void copyMcpUrl()}
              >
                {copied
                  ? <><Check size={12} /> Copié</>
                  : <><Copy size={12} /> Copier</>
                }
              </button>
            </div>
          </section>

          {/* Alerts */}
          {notice && (
            <div className="inline-alert success animate-in">
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              {notice}
              <button
                type="button"
                style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0 }}
                onClick={() => setNotice('')}
              >
                <X size={13} />
              </button>
            </div>
          )}
          {error && (
            <div className="inline-alert error animate-in">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              {error}
              <button
                type="button"
                style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0 }}
                onClick={() => setError('')}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Upload Zone */}
          <section
            className={`upload-zone${dragover ? ' dragover' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragover(true); }}
            onDragLeave={() => setDragover(false)}
            onDrop={(e) => { e.preventDefault(); setDragover(false); void upload(e.dataTransfer.files); }}
          >
            <div className="upload-zone-icon">
              {busy ? <Loader2 size={24} className="animate-spin" /> : <UploadCloud size={24} />}
            </div>
            <div className="upload-zone-title">
              {busy ? 'Traitement en cours…' : 'Déposez vos documents ici'}
            </div>
            <div className="upload-zone-sub">
              PDF, DOCX, TXT, Markdown · 10 Mo maximum par fichier
            </div>
            <label className="upload-btn" style={{ pointerEvents: busy ? 'none' : 'auto' }}>
              <UploadCloud size={14} />
              Choisir des fichiers
              <input
                type="file"
                className="hidden"
                multiple
                accept=".pdf,.docx,.txt,.md"
                disabled={busy}
                onChange={(e) => void upload(e.target.files)}
                style={{ display: 'none' }}
              />
            </label>
          </section>

          {/* Documents list */}
          <section className="docs-card">
            <div className="docs-card-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <FileText size={16} color="#525252" />
                <span className="docs-card-title">Documents</span>
                <span className="docs-count-badge">{visible.length}</span>
              </div>
              <button
                type="button"
                onClick={() => void load()}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#a3a3a3', padding: '4px', borderRadius: '6px', display: 'flex', alignItems: 'center' }}
                title="Actualiser"
              >
                <RefreshCw size={14} />
              </button>
            </div>

            {loadingDocs ? (
              <div className="docs-empty">
                <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto 8px', display: 'block', color: '#a3a3a3' }} />
                Chargement…
              </div>
            ) : visible.length === 0 ? (
              <div className="docs-empty">
                <FileText size={28} style={{ margin: '0 auto 10px', display: 'block', color: '#d4d4d4' }} />
                {query ? `Aucun résultat pour « ${query} »` : 'Aucun document. Importez votre premier fichier !'}
              </div>
            ) : (
              <div>
                {visible.map((doc) => (
                  <article key={doc.id} className="doc-row">
                    <div className="doc-icon">
                      <FileText size={16} />
                    </div>
                    <div className="doc-info">
                      <div className="doc-name">{doc.title}</div>
                      <div className="doc-meta">
                        {doc.original_filename} · {formatBytes(doc.size_bytes)}
                        {doc.chunk_count > 0 && ` · ${doc.chunk_count} passages`}
                      </div>
                    </div>
                    <span
                      className={`doc-status ${
                        doc.status === 'ready'
                          ? 'ready'
                          : doc.status === 'failed'
                          ? 'failed'
                          : 'processing'
                      }`}
                    >
                      {statusLabel(doc.status)}
                    </span>
                    <button
                      className="doc-delete-btn"
                      onClick={() => void remove(doc)}
                      title="Supprimer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Footer space */}
          <div style={{ height: '20px' }} />
        </main>
      </div>
    </div>
  );
}

/* ── Root App ──────────────────────────────────────── */
export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [screen, setScreen] = useState<Screen>('login');
  const [loading, setLoading] = useState(true);
  const [registrationOpen, setRegistrationOpen] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [current, open] = await Promise.all([auth.session(), auth.registrationOpen()]);
        setUser(current);
        setRegistrationOpen(open);
      } catch (e) {
        console.warn('Init error:', e);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function logout() {
    await auth.logout();
    setUser(null);
    setScreen('login');
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-logo">
          <div style={{ width: 48, height: 48, background: '#1a1a1a', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
            <BookOpen size={22} />
          </div>
          <div className="loading-spinner" />
        </div>
      </div>
    );
  }

  if (user) return <Dashboard user={user} onLogout={() => void logout()} />;

  if (screen === 'signup' && registrationOpen) {
    return <SignupScreen onSuccess={setUser} onNavigate={setScreen} />;
  }

  return (
    <LoginScreen
      onSuccess={setUser}
      onNavigate={setScreen}
      registrationOpen={registrationOpen}
    />
  );
}
