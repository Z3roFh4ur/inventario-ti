/*
 * Cliente HTTP da API REST (FastAPI).
 * Autenticacao por cookie HttpOnly: o browser envia a sessao automaticamente.
 */

// --- Configuracao da URL base ---

const FALLBACK_API_BASE = "http://localhost:8000";
const ENV_BASE =
  typeof import.meta.env?.VITE_API_BASE === "string" ? import.meta.env.VITE_API_BASE.trim() : "";

function normalizeBase(url) {
  return url.replace(/\/$/, "");
}

function apiBaseParaSiteDocker5173() {
  if (!import.meta.env.PROD) return null;
  if (typeof window === "undefined") return null;
  const { hostname, port } = window.location;
  if ((hostname === "localhost" || hostname === "127.0.0.1") && port === "5173") {
    return "http://localhost:8000";
  }
  return null;
}

function apiBaseViaMesmoProxy() {
  if (typeof window === "undefined") return null;
  const { origin, port } = window.location;
  // Quando a app vem da VM/Nginx pela porta 80, preferimos o mesmo host em /api
  // para evitar CORS/cookies entre origens diferentes nos outros PCs da rede.
  if (!port || port === "80") {
    return `${origin}/api`;
  }
  return null;
}

function localStorageApiBaseUsavel(saved) {
  if (!saved?.trim()) return false;
  const lower = saved.trim().toLowerCase();
  if (lower.includes("://backend:")) return false;
  return true;
}

/**
 * Se abrires o site pelo IP/hostname da rede (ex.: http://192.168.1.10:5173) mas a API estiver
 * configurada como localhost (ou vazio), o browser chamaria o localhost da MAQUINA DO
 * UTILIZADOR, nao o PC onde o Vite/API correm. Usa o mesmo hostname da pagina na porta 8000.
 * Corre em dev e em build de producao — se VITE_API_BASE ja for um host real (ex.: api.empresa.pt),
 * nao altera nada.
 */
function apiBaseMesmoHostQuePaginaQuandoEnvELoopback(explicitEnv) {
  if (typeof window === "undefined") return null;
  const pageHost = window.location.hostname;
  if (!pageHost) return null;

  let envHost = null;
  const raw = (explicitEnv || "").trim();
  if (raw) {
    try {
      envHost = new URL(raw).hostname;
    } catch {
      envHost = null;
    }
  }
  const envApontaLoopback = !raw || envHost === "localhost" || envHost === "127.0.0.1";
  if (!envApontaLoopback) return null;

  const proto = window.location.protocol === "https:" ? "https" : "http";
  return `${proto}://${pageHost}:8000`;
}

export function getApiBase() {
  const savedRaw = localStorage.getItem("api_base");
  const savedOk = savedRaw?.trim() && localStorageApiBaseUsavel(savedRaw);
  const savedNorm = savedOk ? normalizeBase(savedRaw.trim()) : null;
  let savedHost = null;
  if (savedNorm) {
    try {
      savedHost = new URL(savedNorm).hostname;
    } catch {
      savedHost = null;
    }
  }
  const semOverrideManual =
    !savedNorm || savedHost === "localhost" || savedHost === "127.0.0.1";

  const sameOriginProxy = semOverrideManual ? apiBaseViaMesmoProxy() : null;
  if (sameOriginProxy) return normalizeBase(sameOriginProxy);

  const lanDev = semOverrideManual ? apiBaseMesmoHostQuePaginaQuandoEnvELoopback(ENV_BASE) : null;
  if (lanDev) return normalizeBase(lanDev);

  if (ENV_BASE) return normalizeBase(ENV_BASE);
  const dockerHint = apiBaseParaSiteDocker5173();
  if (dockerHint) return normalizeBase(dockerHint);
  if (savedNorm) return savedNorm;
  return FALLBACK_API_BASE;
}

export function setApiBase(value) {
  localStorage.setItem("api_base", value);
}

// --- Pedido HTTP generico (JSON + cookie de sessao) ---

/** Extrai mensagem legivel de `detail` (string, lista de erros Pydantic, etc.). */
function mensagemApiDetail(data) {
  const d = data?.detail;
  if (d == null) return "Erro na comunicacao com a API";
  if (typeof d === "string") return d;
  if (Array.isArray(d)) {
    return d
      .map((x) => (typeof x === "object" && x != null ? x.msg || x.message || JSON.stringify(x) : String(x)))
      .filter(Boolean)
      .join("; ");
  }
  return String(d);
}

// Tempo maximo (ms) que um pedido normal espera por resposta antes de desistir sozinho.
// Antes nao existia limite nenhum aqui: se o backend ficasse preso, o fetch() ficava
// pendurado indefinidamente e o botao (ex.: "Entrar") nunca mais saia de "A carregar...".
const REQUEST_TIMEOUT_MS_DEFAULT = 20000;

async function request(path, options = {}) {
  // `timeoutMs` pode ser passado por chamada (ex.: scan de rede usa um valor bem maior,
  // porque demora legitimamente mais tempo) — por omissao usa o limite normal acima.
  const { signal: externalSignal, timeoutMs = REQUEST_TIMEOUT_MS_DEFAULT, headers: optHeaders, ...fetchRest } = options;
  const headers = { "Content-Type": "application/json", ...(optHeaders || {}), ...(fetchRest.headers || {}) };

  const base = getApiBase();
  const url = `${base}${path}`;

  // Controlador interno que cancela o pedido sozinho ao fim de `timeoutMs`, e que tambem
  // e cancelado se o chamador passar o seu proprio `signal` (ex.: botao "Cancelar scan").
  const timeoutController = new AbortController();
  const timeoutId = timeoutMs ? setTimeout(() => timeoutController.abort(), timeoutMs) : null;
  const onExternalAbort = () => timeoutController.abort();
  externalSignal?.addEventListener("abort", onExternalAbort);

  let response;
  try {
    // Pedido HTTP em si; `credentials: "include"` manda sempre o cookie de sessao.
    response = await fetch(url, {
      ...fetchRest,
      credentials: "include",
      headers,
      signal: timeoutController.signal,
    });
  } catch (err) {
    // O fetch() falhou antes de haver resposta — ou por cancelamento (nosso timeout,
    // ou do chamador), ou por erro de rede a serio (backend em baixo, CORS, etc.).
    if (err?.name === "AbortError") {
      if (externalSignal?.aborted) {
        // Cancelamento pedido pelo utilizador (ex.: "Cancelar scan") — nao e um erro.
        const e = new Error("Pedido cancelado");
        e.name = "AbortError";
        throw e;
      }
      // Foi o NOSSO timeout que disparou: o servidor nao respondeu a tempo.
      throw new Error(
        `Sem resposta do servidor em ${Math.round(timeoutMs / 1000)}s. O backend pode estar sobrecarregado ou temporariamente sem rede — tenta outra vez daqui a pouco.`,
      );
    }
    // Erro de rede a serio (nao foi timeout): tenta dar uma dica util sobre a causa mais
    // provavel, distinguindo o caso normal (localhost) do caso de acesso por outro PC/IP.
    let baseHost = "";
    try {
      baseHost = new URL(base).hostname;
    } catch {
      /* base invalida/relativa; mantem hint generico abaixo */
    }
    const baseELoopback = baseHost === "localhost" || baseHost === "127.0.0.1";
    const hint = baseELoopback
      ? "Sem ligacao a API. Abre http://localhost:8000/docs no browser; se nao abrir, na pasta backend corre: " +
        ".venv\\Scripts\\python.exe -m uvicorn app.core.main:app --reload --host 127.0.0.1 --port 8000"
      : `Sem ligacao a API em ${base}. A pagina foi aberta por "${baseHost}" (nao localhost), por isso o ` +
        "backend tem de estar a escutar nesse endereco: corre com --host 0.0.0.0 em vez de --host 127.0.0.1 " +
        "(ou abre a app por http://localhost:5173 se so precisares de aceder neste PC).";
    throw new Error(`${hint} (URL usada: ${base})`);
  } finally {
    // Limpeza: cancela o temporizador pendente e remove o listener, quer o pedido
    // tenha tido sucesso, falhado, ou sido cancelado — evita fugas de memoria/timers.
    if (timeoutId) clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }

  if (response.status === 204) return null;

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (
      response.status === 401 &&
      typeof window !== "undefined" &&
      path !== "/auth/login" &&
      path !== "/auth/me"
    ) {
      window.dispatchEvent(new CustomEvent("inventario-session-expired"));
    }
    throw new Error(mensagemApiDetail(data));
  }
  return data;
}

// --- Objeto api: modulos por recurso ---

export const api = {
  login: (identificador, password) =>
    request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ identificador, palavra_passe: password }),
    }),
  logout: () => request("/auth/logout", { method: "POST" }),
  me: () => request("/auth/me"),
  registarHistorico: (payload) =>
    request("/auth/me/historico", { method: "POST", body: JSON.stringify(payload) }),
  historicoRecente: (limit = 20) => request(`/auth/historico/recente?limit=${encodeURIComponent(String(limit))}`),
  health: () => fetch(getApiBase(), { credentials: "include" }).then((r) => r.ok),

  inventarios: {
    listar: () => request("/inventarios/"),
    detalhes: (id) => request(`/inventarios/${id}/detalhes`),
    ativosPorInventario: () => request("/inventarios/ativos-por-inventario"),
    criar: (payload) => request("/inventarios", { method: "POST", body: JSON.stringify(payload) }),
    atualizar: (id, payload) =>
      request(`/inventarios/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
    apagar: (id, senhaConfirmacao) =>
      request(
        `/inventarios/${id}${senhaConfirmacao ? `?senha_confirmacao=${encodeURIComponent(senhaConfirmacao)}` : ""}`,
        { method: "DELETE" },
      ),
    // Scan de rede e recolha de logs Windows podem demorar bastante (varios hosts,
    // PowerShell remoto); usam um timeout bem maior que o pedido normal.
    scan: (id, payload, opts = {}) =>
      request(`/inventarios/${id}/scan`, {
        method: "POST",
        body: JSON.stringify(payload),
        signal: opts.signal,
        timeoutMs: 5 * 60 * 1000,
      }),
    ativos: (id) => request(`/inventarios/${id}/computadores`),
    pesquisarAtivos: (id, termo) =>
      request(`/inventarios/${id}/computadores/pesquisar?termo=${encodeURIComponent(termo || "")}`),
    logsDispositivos: (id, params, opts = {}) =>
      request(`/inventarios/${id}/logs/dispositivos-descobertos?${new URLSearchParams(params).toString()}`, {
        signal: opts.signal,
        timeoutMs: 5 * 60 * 1000,
      }),
    recolherLogsDispositivos: (id, payload) =>
      request(`/inventarios/${id}/logs/dispositivos-descobertos/recolher`, {
        method: "POST",
        body: JSON.stringify(payload),
        timeoutMs: 5 * 60 * 1000,
      }),
    atualizarDispositivo: (inventarioId, dispositivoId, payload) =>
      request(`/inventarios/${inventarioId}/dispositivos-descobertos/${dispositivoId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    apagarDispositivo: (inventarioId, dispositivoId) =>
      request(`/inventarios/${inventarioId}/dispositivos-descobertos/${dispositivoId}`, {
        method: "DELETE",
      }),
  },

  computadores: {
    listar: (opts = {}) => {
      const q = opts.comScan ? "?com_scan=true" : "";
      return request(`/computadores/${q}`);
    },
    /** Manuais + dispositivos do scan (mesmas regras de permissao que o painel). */
    vistaUnificada: () => request("/computadores/vista-unificada"),
    criar: (payload) => request("/computadores", { method: "POST", body: JSON.stringify(payload) }),
    atualizar: (id, payload) =>
      request(`/computadores/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
    patch: (id, payload) =>
      request(`/computadores/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
    apagar: (id) => request(`/computadores/${id}`, { method: "DELETE" }),
  },

  utilizadores: {
    listar: () => request("/utilizadores"),
    historico: (id) => request(`/utilizadores/${id}/historico`),
    criar: (payload) => request("/utilizadores", { method: "POST", body: JSON.stringify(payload) }),
    atualizar: (id, payload) =>
      request(`/utilizadores/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
    apagar: (id) => request(`/utilizadores/${id}`, { method: "DELETE" }),
  },

  perfis: {
    listar: () => request("/perfis"),
    criar: (payload) => request("/perfis", { method: "POST", body: JSON.stringify(payload) }),
    atualizar: (id, payload) =>
      request(`/perfis/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
    apagar: (id) => request(`/perfis/${id}`, { method: "DELETE" }),
  },

  localizacoes: {
    listar: () => request("/localizacoes"),
    criar: (payload) => request("/localizacoes", { method: "POST", body: JSON.stringify(payload) }),
    atualizar: (id, payload) =>
      request(`/localizacoes/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
    apagar: (id) => request(`/localizacoes/${id}`, { method: "DELETE" }),
  },

  pesquisa: {
    global: (termo) => request(`/pesquisar?pesquisa=${encodeURIComponent(termo)}`),
  },

  logs: {
    porComputador: (params) =>
      request(`/computadores/logs/dispositivo?${new URLSearchParams(params).toString()}`),
  },
};
