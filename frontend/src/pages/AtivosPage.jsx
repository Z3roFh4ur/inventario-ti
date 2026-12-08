/*
 * Scan de rede — seleção de inventário, execução do scan e lista de dispositivos descobertos.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Backdrop,
  Box,
  Button,
  Checkbox,
  Chip,
  Collapse,
  Divider,
  FormControl,
  FormControlLabel,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import EmptyState from "../components/EmptyState";
import FormModal from "../components/FormModal";
import SectionCard from "../components/SectionCard";
import Panel from "../components/ui/Panel";
import {
  linhasDetalheEquipamento,
  origemDispositivo,
  txtBd,
} from "../utils/detalheEquipamento";
import { estadoChipMuiColor } from "../utils/estadoMuiColor";
import { tableCellMono, tableSxSemQuebra } from "../utils/tableCellSx";

// --- Helpers: export CSV, chaves de linha, resumo do scan ---

function semDadosCompleto(a) {
  // Marca linhas com dados demasiado incompletos para analise ou reconciliacao.
  const semNome = !(a?.nome || a?.hostname)?.toString()?.trim();
  const semMac = !(a?.mac_address || "").toString().trim();
  return semNome && semMac;
}

function extrairUltimaMarcacao(scanInfoStr) {
  // O backend envia varias marcacoes entre []; aqui mostramos so a mais recente no resumo.
  if (!scanInfoStr) return "—";
  const matches = [...String(scanInfoStr).matchAll(/\[[^\]\n]+\]/g)];
  if (!matches.length) return "—";
  return matches[matches.length - 1][0].replace(/^\[|\]$/g, "").trim();
}

function textoResumoUltimoScan(scanInfo, loading, erro) {
  if (loading) return "Em execução…";
  if (!scanInfo) return "—";
  if (erro) return "Ver log";
  return extrairUltimaMarcacao(scanInfo);
}

function linhaScanKey(a, idx) {
  if (a?.id != null && a.id !== "") return `id:${a.id}`;
  if (a?.ip != null && String(a.ip).trim() !== "") return `ip:${a.ip}`;
  return `idx:${idx}`;
}

function exportCsvRows(rows, filename = "ativos-scan.csv") {
  // Exporta exatamente a vista atual, preservando campos vazios e escapando aspas.
  const headers = [
    "Id",
    "Inventario_id",
    "Nome",
    "Hostname",
    "IP",
    "MAC",
    "Marca",
    "Modelo",
    "Serie",
    "SO",
    "Estado",
    "Criado_em",
    "Ultima_vista",
    "Origem_registo",
  ];
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const lines = [
    headers.join(";"),
    ...rows.map((a) =>
      [
        a?.id ?? "",
        a?.inventario_id ?? "",
        q(a?.nome || ""),
        q(a?.hostname || ""),
        a?.ip || "",
        a?.mac_address || "",
        q(a?.marca || ""),
        q(a?.modelo || ""),
        q(a?.numero_serie || ""),
        q(a?.sistema_operativo || ""),
        a?.estado || "",
        a?.criado_em != null ? String(a.criado_em) : "",
        a?.ultima_vez_ativo_em != null ? String(a.ultima_vez_ativo_em) : "",
        q(a?.origem_registo || ""),
      ].join(";"),
    ),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Convenção partilhada com o Dashboard para caixas de ícone (38x38, borda neutra). */
const ICON_BOX_SX = {
  width: 38,
  height: 38,
  borderRadius: 1.5,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  bgcolor: "#f8fafc",
  border: "1px solid #e5e7eb",
  color: "#475569",
  flexShrink: 0,
};

export default function AtivosPage({
  inventarios,
  selectedInventarioId,
  setSelectedInventarioId,
  ativoPesquisa,
  setAtivoPesquisa,
  onPesquisar,
  onRecarregarLista,
  isAdmin,
  scanRede,
  setScanRede,
  scanUser,
  setScanUser,
  scanPass,
  setScanPass,
  scanLogsRdp,
  setScanLogsRdp,
  scanLogsSeguranca,
  setScanLogsSeguranca,
  onScan,
  onCreateInventarioFromScan,
  scanInfo,
  ativos,
  loading,
}) {
  // --- Estado local: modais, filtros e inventário novo ---

  const [modal, setModal] = useState(null);
  const [scanTab, setScanTab] = useState("existente");
  const [tabLista, setTabLista] = useState("todos");
  const [selectedAtivo, setSelectedAtivo] = useState(null);
  const [selectedRowKey, setSelectedRowKey] = useState(null);
  const [logExpanded, setLogExpanded] = useState(false);
  const [filtrosOpen, setFiltrosOpen] = useState(false);
  /** Overlay compacto durante o pedido de scan (progresso visual + cancelar). */
  const [scanProgress, setScanProgress] = useState(null);
  /** Modal a sugerir credenciais de domínio/rede (WMI remoto). */
  const [dominioCredOpen, setDominioCredOpen] = useState(false);
  const [credModalErro, setCredModalErro] = useState("");
  const scanAbortRef = useRef(null);
  const scanFaseTimerRef = useRef(null);

  const SCAN_FASES = [
    "A descobrir hosts na rede (ping)…",
    "A contactar equipamentos ativos…",
    "A enriquecer dados WMI/CIM remotos…",
    "A guardar resultados no inventário…",
  ];

  const [novoInventario, setNovoInventario] = useState({
    nome: "",
    tipo_inventario: "sub_rede",
    rede: "",
    descricao: "",
  });

  async function handleScan() {
    if (!selectedInventarioId || !scanPodeExecutar) return;
    const ctrl = new AbortController();
    scanAbortRef.current = ctrl;
    setModal(null);
    setDominioCredOpen(false);
    setScanProgress({ label: SCAN_FASES[0], step: 0 });
    let fase = 0;
    // O progresso e apenas visual: roda mensagens enquanto o pedido principal decorre.
    scanFaseTimerRef.current = window.setInterval(() => {
      fase = (fase + 1) % SCAN_FASES.length;
      setScanProgress({ label: SCAN_FASES[fase], step: fase });
    }, 2800);
    try {
      const res = await onScan?.({ signal: ctrl.signal });
      if (res?.sugestaoCredenciais) {
        setCredModalErro("");
        setDominioCredOpen(true);
      }
    } catch {
      /* erros já tratados em App (status); AbortError incluído */
    } finally {
      if (scanFaseTimerRef.current) {
        window.clearInterval(scanFaseTimerRef.current);
        scanFaseTimerRef.current = null;
      }
      scanAbortRef.current = null;
      setScanProgress(null);
    }
  }

  function cancelarScanEmCurso() {
    scanAbortRef.current?.abort();
  }

  async function repetirScanComCredenciaisDominio() {
    const u = String(scanUser || "").trim();
    const p = String(scanPass || "").trim();
    if (!u || !p) {
      setCredModalErro("Preenche o utilizador e a palavra-passe da conta de rede / domínio.");
      return;
    }
    setCredModalErro("");
    setDominioCredOpen(false);
    await handleScan();
  }

  async function handleCriarInventarioNoScan() {
    const nome = String(novoInventario.nome || "").trim();
    if (!nome) return;
    const createdId = await onCreateInventarioFromScan?.({
      nome,
      tipo_inventario: novoInventario.tipo_inventario || "sub_rede",
      rede: String(novoInventario.rede || "").trim() || null,
      descricao: String(novoInventario.descricao || "").trim() || null,
    });
    if (createdId) {
      setSelectedInventarioId(String(createdId));
      setScanTab("existente");
      setNovoInventario({ nome: "", tipo_inventario: "sub_rede", rede: "", descricao: "" });
    }
  }

  const inventariosSubRede = (inventarios || []).filter(
    (inv) => String(inv?.tipo_inventario || "").toLowerCase() === "sub_rede",
  );
  const inventarioScanValido = inventariosSubRede.some((inv) => String(inv.id) === String(selectedInventarioId || ""));
  const scanPodeExecutar = Boolean(inventarioScanValido && scanTab === "existente");

  useEffect(() => {
    // Garante limpeza de timer e pedido pendente se a pagina sair do ecra.
    return () => {
      if (scanFaseTimerRef.current) {
        window.clearInterval(scanFaseTimerRef.current);
        scanFaseTimerRef.current = null;
      }
      scanAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    // Trocar de inventario invalida a selecao anterior da lista.
    setSelectedAtivo(null);
    setSelectedRowKey(null);
  }, [selectedInventarioId]);

  useEffect(() => {
    setTabLista((prev) =>
      ["manual", "por_scan", "primeira_vez", "atualizado"].includes(prev) ? "todos" : prev,
    );
  }, []);

  const listaScan = useMemo(
    // A pagina trabalha apenas sobre dispositivos descobertos por scan, nao registos manuais.
    () => (ativos || []).filter((a) => origemDispositivo(a) === "scan"),
    [ativos],
  );

  const contagens = useMemo(() => {
    // Resume qualidade e estado do ultimo conjunto descoberto para os cards superiores.
    const base = listaScan;
    const totalScan = base.length;
    const comMac = base.filter((a) => String(a?.mac_address || "").trim()).length;
    const semHost = base.filter((a) => !(a?.nome || a?.hostname)?.toString()?.trim()).length;
    const inativos = base.filter((a) =>
      String(a?.estado || "")
        .toLowerCase()
        .includes("inativ"),
    ).length;
    const semInfo = base.filter(semDadosCompleto).length;

    return { totalScan, comMac, semHost, inativos, semInfo };
  }, [listaScan]);

  const listaFiltrada = useMemo(() => {
    // Aplica primeiro filtros rapidos por estado/tipo e depois a pesquisa textual local.
    let out = [...listaScan];

    switch (tabLista) {
      case "sem_dados":
        out = out.filter(semDadosCompleto);
        break;
      case "inativos":
        out = out.filter((a) =>
          String(a?.estado || "")
            .toLowerCase()
            .includes("inativ"),
        );
        break;
      default:
        break;
    }

    const q = String(ativoPesquisa || "")
      .trim()
      .toLowerCase();
    if (q) {
      out = out.filter((a) => {
        const blob = `${a?.nome || ""} ${a?.hostname || ""} ${a?.ip || ""} ${a?.mac_address || ""} ${a?.numero_serie || ""} ${a?.marca || ""} ${a?.modelo || ""} ${a?.sistema_operativo || ""}`.toLowerCase();
        return blob.includes(q);
      });
    }

    return out;
  }, [listaScan, tabLista, ativoPesquisa]);

  const nomeInventario = useMemo(() => {
    // Resolve o nome no momento do render para manter o cabecalho sincronizado com o id selecionado.
    const inv = (inventarios || []).find((x) => String(x.id) === String(selectedInventarioId || ""));
    return inv?.nome || "—";
  }, [inventarios, selectedInventarioId]);

  const scanInfoErro =
    typeof scanInfo === "string" && (scanInfo.toLowerCase().includes("erro") || scanInfo.toLowerCase().includes("error"));

  const loadingOuScan = loading || Boolean(scanProgress);
  const estadoResumo = loadingOuScan ? "a_correr" : scanInfoErro ? "erro" : scanInfo?.includes?.("concluíd") ? "ok" : scanInfo ? "ok" : "neutro";

  const ultimoScanLinha = textoResumoUltimoScan(scanInfo, loadingOuScan, scanInfoErro);

  return (
    <SectionCard
      title="Scan de rede"
      subtitle="Descobre dispositivos e associa-os ao inventário selecionado."
      rightAction={
        isAdmin ? (
          <Button
            type="button"
            variant="contained"
            startIcon={
              <span className="material-symbols-outlined" style={{ fontSize: 18 }} aria-hidden>
                play_circle
              </span>
            }
            onClick={() => {
              setScanUser("");
              setScanPass("");
              setScanTab("existente");
              setModal("scan");
            }}
            sx={{ py: 1, px: 2, borderRadius: 2 }}
          >
            Iniciar scan
          </Button>
        ) : null
      }
    >
      <Stack spacing={2.5}>
        {isAdmin === false ? (
          <Typography variant="body2" color="text.secondary">
            Apenas administradores podem iniciar um scan de rede.
          </Typography>
        ) : null}

        {/* Linha superior: config + resumo */}
        <Stack direction={{ xs: "column", lg: "row" }} spacing={2} sx={{ alignItems: "stretch" }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Panel title="Configuração do scan">
              <Stack spacing={2}>
                <FormControl fullWidth size="small">
                  <InputLabel id="ativos-inv-label">Inventário</InputLabel>
                  <Select
                    labelId="ativos-inv-label"
                    label="Inventário"
                    value={selectedInventarioId || ""}
                    onChange={(e) => setSelectedInventarioId(e.target.value)}
                  >
                    <MenuItem value="">Selecionar…</MenuItem>
                    {(inventarios || []).map((inv) => (
                      <MenuItem key={inv.id} value={String(inv.id)}>
                        {inv.nome}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                <TextField
                  label="Intervalo IP / rede"
                  value={scanRede}
                  onChange={(e) => setScanRede(e.target.value)}
                  placeholder="Ex.: 192.168.1.0/24 ou intervalo definido pela rede"
                  size="small"
                  helperText={nomeInventario !== "—" ? `Inventário: ${nomeInventario}` : "Escolhe o inventário primeiro."}
                />
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <span className="material-symbols-outlined" style={{ fontSize: 18, color: "#64748b", marginTop: 2 }}>
                    info
                  </span>
                  <Typography variant="body2" color="text.secondary">
                    Os dispositivos encontrados serão associados ao inventário selecionado. As credenciais de rede só são pedidas ao premir «Iniciar scan».
                  </Typography>
                </Stack>
              </Stack>
            </Panel>
          </Box>

          <Box sx={{ flex: 1, minWidth: 0, maxWidth: { lg: 520 } }}>
            <Panel title="Resumo do último scan">
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0,1fr))",
                  gap: 1.5,
                  mb: 2,
                }}
              >
                {[
                  { k: "scanBd", label: "Dispositivos (scan)", v: contagens.totalScan, icon: "radar" },
                  { k: "mac", label: "Com MAC", v: contagens.comMac, icon: "fingerprint" },
                  { k: "sh", label: "Sem hostname", v: contagens.semHost, icon: "help" },
                  { k: "in", label: "Inativos", v: contagens.inativos, icon: "bedtime" },
                  { k: "sd", label: "Sem dados", v: contagens.semInfo, icon: "help_outline" },
                  { k: "ult", label: "Último scan", v: ultimoScanLinha, icon: "schedule" },
                ].map((c) => (
                  <Stack key={c.k} direction="row" spacing={1.2} alignItems="center">
                    <Box sx={ICON_BOX_SX}>
                      <span className="material-symbols-outlined" style={{ fontSize: 18 }} aria-hidden>
                        {c.icon}
                      </span>
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {c.label}
                      </Typography>
                      <Typography fontWeight={800} sx={{ wordBreak: "break-word", fontSize: c.k === "ult" ? "0.9rem" : "1rem" }}>
                        {typeof c.v === "number" ? c.v : c.v || "—"}
                      </Typography>
                    </Box>
                  </Stack>
                ))}
              </Box>

              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                <Chip
                  size="small"
                  label={loadingOuScan ? "Em execução" : estadoResumo === "erro" ? "Erro" : scanInfo ? "Concluído" : "Aguardando scan"}
                  color={loadingOuScan ? "warning" : estadoResumo === "erro" ? "error" : scanInfo ? "success" : "default"}
                  variant={scanInfo || loadingOuScan ? "filled" : "outlined"}
                />
                <Button size="small" variant="text" onClick={() => setLogExpanded((x) => !x)}>
                  {logExpanded ? "Ocultar log" : "Ver log"}
                </Button>
              </Stack>

              <Collapse in={logExpanded}>
                <Divider sx={{ my: 1.5 }} />
                {scanInfo ? (
                  <Typography
                    component="pre"
                    sx={{
                      m: 0,
                      p: 1.5,
                      borderRadius: 1,
                      bgcolor: "#0f172a",
                      color: "#e2e8f0",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      fontFamily: '"JetBrains Mono", "Consolas", monospace',
                      fontSize: 11,
                      maxHeight: 220,
                      overflow: "auto",
                    }}
                  >
                    {scanInfo}
                  </Typography>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    Ainda não há log de execução.
                  </Typography>
                )}
              </Collapse>
            </Panel>
          </Box>
        </Stack>

        {/* Tabela + detalhes */}
        <Stack direction={{ xs: "column", lg: "row" }} spacing={2} sx={{ alignItems: "stretch" }}>
        <Box sx={{ flex: { lg: 2 }, minWidth: 0 }}>
        <Panel
          title="Dispositivos encontrados"
          action={<Chip label={`${listaFiltrada.length} ${listaFiltrada.length === 1 ? "item" : "itens"}`} size="small" variant="outlined" />}
        >
          <Tabs
            value={tabLista}
            onChange={(_, v) => setTabLista(v)}
            variant="scrollable"
            scrollButtons="auto"
            sx={{
              mb: 2,
              minHeight: 40,
              "& .MuiTab-root": { minHeight: 40, py: 0.5, textTransform: "none", fontWeight: 600, fontSize: 13 },
            }}
          >
            <Tab value="todos" label={`Todos (${contagens.totalScan})`} />
            <Tab value="sem_dados" label={`Sem dados (${contagens.semInfo})`} />
            <Tab value="inativos" label={`Inativos (${contagens.inativos})`} />
          </Tabs>

          <Collapse in={filtrosOpen}>
            <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderRadius: 2, bgcolor: "#f8fafc" }}>
              <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" sx={{ mb: 1 }}>
                Pesquisar na lista (filtro rápido)
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Corre na lista já carregada. Usa Limpar para repor texto e volta a sincronizar com o servidor quando precisares.
              </Typography>
            </Paper>
          </Collapse>

          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 2 }}>
            <TextField
              size="small"
              fullWidth
              placeholder="Pesquisar dispositivo..."
              value={ativoPesquisa}
              onChange={(e) => setAtivoPesquisa(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onPesquisar?.()}
              InputProps={{
                startAdornment: (
                  <span className="material-symbols-outlined" style={{ marginRight: 8, fontSize: 20, color: "#94a3b8" }} aria-hidden>
                    search
                  </span>
                ),
              }}
            />
            <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ justifyContent: { xs: "stretch", sm: "flex-end" } }}>
              <Button variant="outlined" size="small" onClick={() => setFiltrosOpen((x) => !x)}>
                Filtros
              </Button>
              <Button variant="contained" size="small" onClick={() => onPesquisar?.()} disabled={loadingOuScan}>
                Pesquisar
              </Button>
              <Button variant="outlined" size="small" onClick={() => onRecarregarLista?.()} disabled={loadingOuScan}>
                Limpar
              </Button>
              <Button
                variant="outlined"
                size="small"
                startIcon={
                  <span className="material-symbols-outlined" style={{ fontSize: 18 }} aria-hidden>
                    upload_file
                  </span>
                }
                disabled={!listaFiltrada.length}
                onClick={() => exportCsvRows(listaFiltrada)}
              >
                Exportar
              </Button>
            </Stack>
          </Stack>

          <TableContainer
            sx={{
              borderRadius: 2,
              border: "1px solid #e4e4e7",
              maxHeight: { xs: 480, lg: "min(560px, 55vh)" },
              overflowX: "auto",
            }}
          >
            <Table
              size="small"
              stickyHeader
              sx={{ minWidth: 1000, ...tableSxSemQuebra, "& .MuiTableCell-root": { fontSize: 13 } }}
            >
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Nome</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Hostname</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>IP</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>MAC</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Marca</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Modelo</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Nº série</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>SO</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Estado</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {loadingOuScan ? (
                  <TableRow>
                    <TableCell colSpan={9}>
                      <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: "center" }}>
                        A carregar…
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : listaFiltrada.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} sx={{ border: 0, p: 0 }}>
                      <Box sx={{ p: 1.5 }}>
                        <EmptyState
                          title="Sem dispositivos"
                          description="Não há dispositivos para mostrar nesta vista."
                        />
                      </Box>
                    </TableCell>
                  </TableRow>
                ) : (
                  listaFiltrada.map((a, idx) => {
                    const id = linhaScanKey(a, idx);
                    const selected = selectedRowKey === id;
                    const cellWrap = {
                      verticalAlign: "top",
                      maxWidth: 220,
                      wordBreak: "break-word",
                      overflowWrap: "break-word",
                    };
                    const cellMono = (minW) => ({ ...tableCellMono(minW), verticalAlign: "top" });
                    return (
                      <TableRow
                        key={id}
                        hover
                        selected={selected}
                        onClick={() => {
                          setSelectedAtivo(a);
                          setSelectedRowKey(id);
                        }}
                        sx={{ cursor: "pointer", "&:last-child td": { borderBottom: 0 } }}
                      >
                        <TableCell sx={{ ...cellWrap, verticalAlign: "middle" }}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <span className="material-symbols-outlined" style={{ fontSize: 20, color: "#64748b" }} aria-hidden>
                              computer
                            </span>
                            <Typography fontWeight={600}>{txtBd(a.nome || a.hostname)}</Typography>
                          </Stack>
                        </TableCell>
                        <TableCell sx={cellMono(120)}>{txtBd(a.hostname)}</TableCell>
                        <TableCell sx={cellMono(118)}>{txtBd(a.ip)}</TableCell>
                        <TableCell sx={cellMono(132)}>{txtBd(a.mac_address)}</TableCell>
                        <TableCell sx={cellWrap}>{txtBd(a.marca)}</TableCell>
                        <TableCell sx={cellWrap}>{txtBd(a.modelo)}</TableCell>
                        <TableCell sx={{ ...cellMono(100), fontSize: "0.75rem" }}>{txtBd(a.numero_serie)}</TableCell>
                        <TableCell sx={cellWrap}>{txtBd(a.sistema_operativo)}</TableCell>
                        <TableCell sx={{ verticalAlign: "middle" }}>
                          <Chip size="small" label={txtBd(a.estado)} color={estadoChipMuiColor(a.estado)} />
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Panel>
        </Box>

        <Box sx={{ flex: { lg: 1 }, minWidth: { lg: 300 }, maxWidth: { lg: 420 }, alignSelf: { lg: "flex-start" } }}>
        <Panel>
          {!selectedAtivo ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
              Seleciona um dispositivo na lista para ver detalhes.
            </Typography>
          ) : (
            <>
              <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1} sx={{ mb: 2 }}>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                  <Box sx={ICON_BOX_SX}>
                    <span className="material-symbols-outlined" style={{ fontSize: 20 }} aria-hidden>
                      computer
                    </span>
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontWeight={800} fontSize={16} sx={{ wordBreak: "break-word" }}>
                      {txtBd(selectedAtivo.nome || selectedAtivo.hostname)}
                    </Typography>
                  </Box>
                </Stack>
                <Chip size="small" label={txtBd(selectedAtivo.estado)} color={estadoChipMuiColor(selectedAtivo.estado)} />
              </Stack>
              <Divider sx={{ mb: 2 }} />
              <Stack spacing={1.25}>
                {linhasDetalheEquipamento(selectedAtivo, { nomeInventario }).map(([label, val]) => (
                  <Stack key={label} direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
                    <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0, width: 150 }}>
                      {label}
                    </Typography>
                    <Typography variant="body2" sx={{ textAlign: "right", wordBreak: "break-word", minWidth: 0 }}>
                      {val}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </>
          )}
        </Panel>
        </Box>
        </Stack>

      {isAdmin ? (
        <>
        <FormModal
          open={modal === "scan"}
          onClose={() => setModal(null)}
          wide
          titleId="modal-scan-rede-title"
          title="Scan de rede"
          subtitle={<>Credenciais de rede são opcionais: vazio usa a conta do serviço (CIM / logs com permissões locais).</>}
          footer={
            <>
              <Button type="button" variant="outlined" onClick={() => setModal(null)}>
                Cancelar
              </Button>
              {scanTab === "criar" ? (
                <Button type="button" onClick={handleCriarInventarioNoScan} disabled={!novoInventario.nome.trim()}>
                  Criar inventário
                </Button>
              ) : (
                <Button type="button" onClick={handleScan} disabled={!scanPodeExecutar}>
                  Executar scan
                </Button>
              )}
            </>
          }
        >
          <Stack spacing={1}>
            <Tabs
              value={scanTab}
              onChange={(_, v) => setScanTab(v)}
              sx={{ "& .MuiTab-root": { fontWeight: 700 }, "& .MuiTabs-indicator": { bgcolor: "primary.main" } }}
            >
              <Tab value="existente" label="Inventário existente" />
              <Tab value="criar" label="Criar inventário" />
            </Tabs>

            {scanTab === "existente" ? (
              <Stack spacing={1}>
                <Alert severity="info" variant="outlined">
                  Indica inventário de rede, intervalo/IP e, se quiseres, utilizador e palavra-passe de rede para WMI/CIM
                  remoto. Se deixares credenciais vazias, o backend usa a identidade do processo (útil na mesma máquina ou
                  com delegação Kerberos). Os tipos de log (RDP / Segurança) são opcionais: sem nenhum marcado, o scan
                  descobre e atualiza equipamentos mas não recolhe eventos Windows.
                </Alert>

                <Box
                  sx={{
                    display: "grid",
                    gap: 1,
                    gridTemplateColumns: { xs: "1fr", md: "repeat(2,minmax(0,1fr))" },
                    alignItems: "start",
                  }}
                >
                  <FormControl fullWidth size="small" sx={{ gridColumn: { md: "1 / -1" } }}>
                    <InputLabel id="scan-inv-label">Inventário para scan</InputLabel>
                    <Select
                      labelId="scan-inv-label"
                      label="Inventário para scan"
                      value={selectedInventarioId || ""}
                      onChange={(e) => setSelectedInventarioId(e.target.value)}
                    >
                      <MenuItem value="">Seleciona inventário</MenuItem>
                      {inventariosSubRede.map((inv) => (
                        <MenuItem key={inv.id} value={String(inv.id)}>
                          {inv.nome}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>

                  <TextField
                    label="IP/rede para scan"
                    value={scanRede}
                    onChange={(e) => setScanRede(e.target.value)}
                    placeholder="Ex.: 192.168.1.0/24 ou intervalo"
                    helperText="Formatos: CIDR, IP único ou intervalo definido pela app."
                    size="small"
                    fullWidth
                    sx={{ gridColumn: { md: "1 / -1" } }}
                  />

                  <Paper variant="outlined" sx={{ p: 0.8, borderRadius: 2 }}>
                    <Typography variant="body2" fontWeight={700} mb={0.4}>
                      Logs após scan (opcional)
                    </Typography>
                    <FormControlLabel
                      control={<Checkbox checked={Boolean(scanLogsRdp)} onChange={(e) => setScanLogsRdp?.(e.target.checked)} />}
                      label="RDP"
                    />
                    <FormControlLabel
                      control={
                        <Checkbox checked={Boolean(scanLogsSeguranca)} onChange={(e) => setScanLogsSeguranca?.(e.target.checked)} />
                      }
                      label="Segurança"
                    />
                  </Paper>

                  <Stack spacing={0.9}>
                    <TextField
                      label="Utilizador (rede)"
                      value={scanUser}
                      onChange={(e) => setScanUser(e.target.value)}
                      placeholder="Opcional — vazio = conta do serviço"
                      autoComplete="username"
                      size="small"
                      fullWidth
                    />
                    <TextField
                      label="Palavra-passe (rede)"
                      value={scanPass}
                      onChange={(e) => setScanPass(e.target.value)}
                      type="password"
                      placeholder="Opcional — preenche em conjunto com o utilizador"
                      autoComplete="current-password"
                      size="small"
                      fullWidth
                    />
                  </Stack>
                </Box>

                {inventariosSubRede.length === 0 ? (
                  <Typography variant="caption" color="error.main">
                    Não existem inventários do tipo Rede (sub-rede). Cria um na tab ao lado.
                  </Typography>
                ) : null}
                {!selectedInventarioId ? (
                  <Typography variant="caption" color="error.main">
                    Seleciona ou cria um inventário para começar o scan.
                  </Typography>
                ) : null}
                {selectedInventarioId && !inventarioScanValido ? (
                  <Typography variant="caption" color="error.main">
                    O inventário selecionado não é do tipo Rede (sub-rede).
                  </Typography>
                ) : null}
              </Stack>
            ) : (
              <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "1fr", md: "repeat(2,minmax(0,1fr))" } }}>
                <TextField
                  label="Nome do inventário"
                  value={novoInventario.nome}
                  onChange={(e) => setNovoInventario((p) => ({ ...p, nome: e.target.value }))}
                  placeholder="Ex.: Rede Porto Piso 1"
                  required
                  size="small"
                  fullWidth
                  sx={{ gridColumn: { md: "1 / -1" } }}
                />
                <TextField
                  select
                  label="Tipo"
                  value={novoInventario.tipo_inventario}
                  onChange={(e) => setNovoInventario((p) => ({ ...p, tipo_inventario: e.target.value }))}
                  size="small"
                  fullWidth
                >
                  <MenuItem value="sub_rede">Rede (sub-rede)</MenuItem>
                  <MenuItem value="normal">Normal</MenuItem>
                </TextField>
                <TextField
                  label="IP/rede base"
                  value={novoInventario.rede}
                  onChange={(e) => setNovoInventario((p) => ({ ...p, rede: e.target.value }))}
                  placeholder="Ex.: 192.168.1.0/24"
                  size="small"
                  fullWidth
                />
                <TextField
                  label="Descrição"
                  value={novoInventario.descricao}
                  onChange={(e) => setNovoInventario((p) => ({ ...p, descricao: e.target.value }))}
                  placeholder="Opcional"
                  size="small"
                  fullWidth
                  sx={{ gridColumn: { md: "1 / -1" } }}
                />
              </Box>
            )}
          </Stack>
        </FormModal>

        <Backdrop
          open={Boolean(scanProgress)}
          sx={{
            zIndex: 1400,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            backdropFilter: "blur(5px)",
            backgroundColor: "rgba(15, 23, 42, 0.42)",
          }}
        >
          <Paper
            elevation={10}
            sx={{
              p: 2.75,
              width: "min(440px, 92vw)",
              borderRadius: 2,
              border: "1px solid #dbe5f2",
              boxShadow: "0 20px 50px rgba(15, 23, 42, 0.2)",
            }}
          >
            <Typography variant="subtitle1" fontWeight={800} sx={{ mb: 0.5, color: "#0f172a" }}>
              Scan em curso
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.75, minHeight: 44 }}>
              {scanProgress?.label || "A processar…"}
            </Typography>
            <LinearProgress sx={{ mb: 2, borderRadius: 1, height: 7 }} />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.75, lineHeight: 1.45 }}>
              O trabalho continua no servidor até terminar; cancelar só interrompe a espera neste browser (podes voltar a
              lançar o scan se precisares).
            </Typography>
            <Button fullWidth variant="outlined" color="error" onClick={cancelarScanEmCurso} sx={{ fontWeight: 600 }}>
              Cancelar scan
            </Button>
          </Paper>
        </Backdrop>

        <FormModal
          open={dominioCredOpen}
          onClose={() => {
            setDominioCredOpen(false);
            setCredModalErro("");
          }}
          titleId="modal-cred-dominio-title"
          title="Credenciais da rede (domínio)"
          subtitle={
            <>
              O scan não obteve dados WMI com a conta do serviço, ou a API indicou falha de acesso. Usa uma conta de{" "}
              <strong>Windows / Active Directory</strong> com permissão nos PCs — não são as credenciais de login do
              site.
            </>
          }
          footer={
            <Stack direction="row" spacing={1.25} justifyContent="flex-end" width="100%" flexWrap="wrap">
              <Button
                type="button"
                variant="outlined"
                onClick={() => {
                  setDominioCredOpen(false);
                  setCredModalErro("");
                }}
              >
                Fechar
              </Button>
              <Button type="button" variant="contained" onClick={() => void repetirScanComCredenciaisDominio()}>
                Guardar e repetir scan
              </Button>
            </Stack>
          }
        >
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            {credModalErro ? (
              <Alert severity="warning" sx={{ borderRadius: 2 }}>
                {credModalErro}
              </Alert>
            ) : null}
            <TextField
              label="Utilizador (domínio / rede)"
              value={scanUser}
              onChange={(e) => setScanUser?.(e.target.value)}
              placeholder="ex.: DOMINIO\\tecnico"
              size="small"
              fullWidth
            />
            <TextField
              label="Palavra-passe"
              type="password"
              value={scanPass}
              onChange={(e) => setScanPass?.(e.target.value)}
              size="small"
              fullWidth
            />
          </Stack>
        </FormModal>
        </>
      ) : null}
      </Stack>
    </SectionCard>
  );
}
