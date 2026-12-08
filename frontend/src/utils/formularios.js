/*
 * Estados iniciais dos formulários e normalização de payloads enviados à API.
 */

export function emptyComputerForm() {
  return {
    id: "",
    nome: "",
    marca: "",
    modelo: "",
    numero_serie: "",
    estado: "ativo",
    inventario_id: "",
    localizacao_id: "",
    utilizador_responsavel_id: "",
    hostname: "",
    endereco_ip: "",
    mac_address: "",
    sistema_operativo: "",
  };
}

// Corpo JSON para criar/atualizar computador a partir do form.
export function payloadComputadorRegisto(form) {
  // Normaliza o form partilhado num payload consistente para create/update completo.
  return {
    nome: form.nome.trim(),
    marca: form.marca.trim(),
    modelo: form.modelo.trim(),
    numero_serie: form.numero_serie.trim(),
    estado: (form.estado && form.estado.trim()) || "ativo",
    inventario_id: Number(form.inventario_id),
    localizacao_id: form.localizacao_id ? Number(form.localizacao_id) : null,
    utilizador_responsavel_id: form.utilizador_responsavel_id
      ? Number(form.utilizador_responsavel_id)
      : null,
    hostname: form.hostname?.trim() || null,
    endereco_ip: form.endereco_ip?.trim() || null,
    mac_address: form.mac_address?.trim() || null,
    sistema_operativo: form.sistema_operativo?.trim() || null,
  };
}

// Form utilizador vazio.
export function emptyUserForm() {
  return { id: "", nome: "", username: "", email: "", perfil_id: "", palavra_passe: "" };
}

// Form inventário vazio.
export function emptyInventarioForm() {
  return { id: "", nome: "", tipo_inventario: "normal", ip_rede: "", descricao: "" };
}

// Remove chaves com string vazia ou null (útil em query strings de logs).
export function limparQueryVazia(params) {
  // Evita enviar filtros vazios que poderiam alterar o comportamento do backend.
  return Object.fromEntries(
    Object.entries(params || {}).filter(([, value]) => {
      if (value == null) return false;
      if (typeof value === "string" && value.trim() === "") return false;
      return true;
    }),
  );
}
