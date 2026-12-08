/*
 * Utilitários de rede para a aba Scan: validação/normalização de IPv4, CIDR e
 * intervalos, e heurísticas para interpretar a resposta do scan.
 */

// Parse de IPv4 para array de 4 números; inválido => null.
export function parseIPv4(ip) {
  const txt = String(ip || "").trim();
  const parts = txt.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

// Compara dois IPv4 já parseados.
export function compareIPv4(a, b) {
  for (let i = 0; i < 4; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// Texto do campo rede do scan -> CIDR/rede aceite pela API ou erro.
export function normalizarRedeScan(rawValue) {
  // Aceita IP unico, CIDR ou alguns intervalos simples e devolve um alvo seguro para a API.
  const input = String(rawValue || "").trim();
  if (!input) {
    return { ok: true, rede: null, label: "rede padrão do inventário" };
  }

  const cidrMatch = input.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (cidrMatch) {
    const ip = parseIPv4(cidrMatch[1]);
    const prefix = Number(cidrMatch[2]);
    if (!ip || prefix < 0 || prefix > 32) {
      return { ok: false, message: "IP ou intervalo de rede inválido." };
    }
    return { ok: true, rede: `${ip.join(".")}/${prefix}`, label: `${ip.join(".")}/${prefix}` };
  }

  const singleIp = parseIPv4(input);
  if (singleIp) {
    const rede = `${singleIp.join(".")}/32`;
    return { ok: true, rede, label: rede };
  }

  const rangeMatch = input.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s*-\s*(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (rangeMatch) {
    const start = parseIPv4(rangeMatch[1]);
    const end = parseIPv4(rangeMatch[2]);
    if (!start || !end || compareIPv4(start, end) > 0) {
      return { ok: false, message: "IP ou intervalo de rede inválido." };
    }
    if (start[0] === end[0] && start[1] === end[1] && start[2] === end[2] && start[3] === 1 && end[3] === 254) {
      const rede = `${start[0]}.${start[1]}.${start[2]}.0/24`;
      return { ok: true, rede, label: `${start.join(".")}-${end.join(".")} (${rede})` };
    }
    if (compareIPv4(start, end) === 0) {
      const rede = `${start.join(".")}/32`;
      return { ok: true, rede, label: rede };
    }
    return {
      ok: false,
      message: "Intervalo válido, mas não suportado neste modo. Usa CIDR (ex.: 192.168.1.0/24).",
    };
  }

  return { ok: false, message: "IP ou intervalo de rede inválido." };
}

/** Resposta do scan: todos os hosts sem marca/modelo/SO → provável falta de acesso WMI remoto. */
export function heuristicaScanSemWmiCompleto(out) {
  // Se todos os hosts vierem sem enriquecimento tecnico, sugerimos repetir com credenciais explicitas.
  const disps = out?.dispositivos_descobertos;
  if (!Array.isArray(disps) || disps.length === 0) return false;
  return disps.every(
    (d) =>
      !String(d?.marca || "").trim() &&
      !String(d?.modelo || "").trim() &&
      !String(d?.sistema_operativo || "").trim(),
  );
}

/** Mensagens de erro da API que sugerem problema de autenticação Windows/rede (domínio). */
export function erroRespostaSugereCredenciaisDominio(msg) {
  const m = String(msg || "").toLowerCase();
  return /acesso negado|access denied|autentic|authentication|credencial|credential|logon|logón|wmi|cim|rpc|forbidden|negad|unauthorized|winrm|negotiate|logon failure|falha de inicio|falha de início/.test(
    m,
  );
}
