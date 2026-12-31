export type BuiltinModuleId =
  | 'logins'
  | 'pontos'
  | 'cameras'
  | 'macs'
  | 'impressoras'
  | 'equipamentos'
  | 'emails_celulares'
  | 'drives'
  | 'office'
  | 'ramais'
  | 'notebooks'
  | 'radios_comunicadores'
  | 'tablets';

export type ModuleId = string;

export type CategoryTheme = 'green' | 'blue' | 'amber';
export type RecordFieldKey = 'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8';

export interface ColumnDefinition {
  key: RecordFieldKey;
  label: string;
  placeholder?: string;
  mono?: boolean;
  secret?: boolean;
  url?: boolean;
  numeric?: boolean;
  required?: boolean;
  widthClass?: string;
}

export interface ModuleDefinition {
  id: ModuleId;
  title: string;
  menuDescription: string;
  headerTitle: string;
  headerSubtitle: string;
  theme: CategoryTheme;
  columnSide: 'left' | 'right';
  unitField?: RecordFieldKey;
  hasStatusSelector?: boolean;
  columns: ColumnDefinition[];
  notesLabel?: string;
  isCustom?: boolean;
  firestoreDocId?: string;
  createdAtMs?: number | null;
}

export const MODULES_CONFIG: ModuleDefinition[] = [
  // Left Column (7 modules matching Image 1)
  {
    id: 'logins',
    title: 'Logins e Senhas',
    menuDescription: 'Servidores, UniFi, Grandstream, MikroTik, Wi-Fi e E-mails',
    headerTitle: 'CREDENCIAIS, LOGINS E SENHAS DE SISTEMAS — MERI POBO',
    headerSubtitle: 'Servidores, controladoras UniFi e Grandstream, MikroTik, redes Wi-Fi e e-mails corporativos',
    theme: 'green',
    columnSide: 'left',
    columns: [
      { key: 'c1', label: 'Sistema / Equipamento', placeholder: 'Ex: Zabbix, GWM 7664', required: true },
      { key: 'c2', label: 'IP / URL / Acesso', placeholder: 'Ex: 192.168.1.7/zabbix', mono: true, url: true },
      { key: 'c3', label: 'Usuário / Login', placeholder: 'Ex: admin', mono: true },
      { key: 'c4', label: 'Senha', placeholder: 'Senha de acesso', mono: true, secret: true },
      { key: 'c5', label: 'Categoria', placeholder: 'Wi-Fi, Servidor, Grandstream...' },
      { key: 'c6', label: 'MAC / Porta / Extra', placeholder: 'Ex: C0:74:AD:AF:88:68', mono: true },
    ],
    notesLabel: 'Observações',
  },
  {
    id: 'pontos',
    title: 'Pontos Control iD',
    menuDescription: 'Tabela de Pontos Control iD, Local, IP, Login e Senha',
    headerTitle: 'CREDENCIAIS E ACESSOS DE PONTOS CONTROL iD — MERI POBO',
    headerSubtitle: 'Controle centralizado de relógios de ponto Control iD, locais de instalação, IPs, logins e senhas',
    theme: 'blue',
    columnSide: 'left',
    columns: [
      { key: 'c1', label: 'Pontos', placeholder: 'Ex: 1', numeric: true, mono: true, required: true },
      { key: 'c2', label: 'Local', placeholder: 'Ex: ENVASE', required: true },
      { key: 'c3', label: 'IP', placeholder: 'Ex: 192.168.2.27', mono: true },
      { key: 'c4', label: 'Login', placeholder: 'Ex: admin', mono: true },
      { key: 'c5', label: 'Senha', placeholder: 'Senha do ponto', mono: true, secret: true },
    ],
    notesLabel: 'Observações',
  },
  {
    id: 'cameras',
    title: 'Câmeras',
    menuDescription: 'DVRs/NVRs (JAG/LIM), canais, IPs e modelos CFTV',
    headerTitle: 'INVENTÁRIO DE DVRs, NVRs E CÂMERAS DE MONITORAMENTO',
    headerSubtitle: 'Mapeamento completo de gravadores, canais ativos/livres, IPs e modelos — Jaguaruana & Limoeiro/Russas',
    theme: 'blue',
    columnSide: 'left',
    unitField: 'c2',
    hasStatusSelector: true,
    columns: [
      { key: 'c1', label: 'DVR / NVR', placeholder: 'Ex: J01', mono: true, required: true },
      { key: 'c2', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
      { key: 'c3', label: 'Endereço IP', placeholder: 'Ex: 192.168.1.200', mono: true },
      { key: 'c4', label: 'Localização', placeholder: 'Ex: INDUSTRIA 1.200' },
      { key: 'c5', label: 'Total Canais', placeholder: 'Ex: 16', numeric: true, mono: true },
      { key: 'c6', label: 'Canais Livres', placeholder: 'Ex: 0', numeric: true, mono: true },
      { key: 'c7', label: 'Última Atualização', placeholder: 'Ex: 13/06/2025', mono: true },
      { key: 'c8', label: 'Modelo / Tipo', placeholder: 'Ex: Intelbras MHDX' },
    ],
    notesLabel: 'Observações / Status',
  },
  {
    id: 'macs',
    title: 'Lista de MACs',
    menuDescription: 'Endereços MAC por colaborador, unidade e setor',
    headerTitle: 'LISTA DE ENDEREÇOS MAC — CONTROLE DE ACESSO À REDE',
    headerSubtitle: 'Cadastro de dispositivos autorizados por colaborador, endereço físico MAC, unidade e setor',
    theme: 'green',
    columnSide: 'left',
    unitField: 'c4',
    columns: [
      { key: 'c1', label: 'Colaborador / Dispositivo', placeholder: 'Nome do colaborador ou host', required: true },
      { key: 'c2', label: 'Endereço MAC', placeholder: 'Ex: AA:BB:CC:DD:EE:FF', mono: true },
      { key: 'c3', label: 'Setor', placeholder: 'Ex: Administrativo, Indústria' },
      { key: 'c4', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
      { key: 'c5', label: 'Tipo de Dispositivo', placeholder: 'Notebook, Desktop, Celular...' },
      { key: 'c6', label: 'IP Reservado', placeholder: 'Ex: 192.168.1.55', mono: true },
    ],
    notesLabel: 'Observações',
  },
  {
    id: 'impressoras',
    title: 'Impressoras e Toners',
    menuDescription: 'Impressoras JAG/LIM, IPs, PINs e Estoque de Toners',
    headerTitle: 'IMPRESSORAS E ESTOQUE DE TONERS — MERI POBO',
    headerSubtitle: 'Gerenciamento por abas: Impressoras Jaguaruana, Impressoras Limoeiro e Estoque de Toners',
    theme: 'amber',
    columnSide: 'left',
    unitField: 'c4',
    hasStatusSelector: true,
    columns: [
      { key: 'c1', label: 'Modelo / Hostname', placeholder: 'Ex: Brother DCP-L5652DN', required: true },
      { key: 'c2', label: 'Endereço IP', placeholder: 'Ex: 192.168.1.210', mono: true },
      { key: 'c3', label: 'Setor / Local', placeholder: 'Ex: Faturamento, RH' },
      { key: 'c4', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
      { key: 'c5', label: 'PIN / Acesso', placeholder: 'PIN ou senha web', mono: true, secret: true },
      { key: 'c6', label: 'Toner / Cartucho', placeholder: 'Ex: TN-3472 / Cilindro DR-3440' },
      { key: 'c7', label: 'Última Recarga', placeholder: 'Ex: 10/11/2026', mono: true },
    ],
    notesLabel: 'Observações',
  },
  {
    id: 'equipamentos',
    title: 'Equipamentos',
    menuDescription: 'Roteadores MikroTik CCR, hAP, SXT, LHG e OmniTik',
    headerTitle: 'EQUIPAMENTOS DE REDE — MIKROTIK & ENLACES',
    headerSubtitle: 'Inventário de roteadores MikroTik CCR, hAP, SXT, LHG, OmniTik, switches e acessos',
    theme: 'blue',
    columnSide: 'left',
    unitField: 'c5',
    hasStatusSelector: true,
    columns: [
      { key: 'c1', label: 'Identificação / Hostname', placeholder: 'Ex: CCR-MATRIZ-JAG', required: true },
      { key: 'c2', label: 'Modelo', placeholder: 'Ex: CCR1009 / SXTsq / LHG 5' },
      { key: 'c3', label: 'Endereço IP', placeholder: 'Ex: 192.168.1.1', mono: true },
      { key: 'c4', label: 'Local / Torre', placeholder: 'Ex: Rack ADM / Torre Sede' },
      { key: 'c5', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
      { key: 'c6', label: 'Usuário', placeholder: 'Ex: MPadmin', mono: true },
      { key: 'c7', label: 'Senha', placeholder: 'Senha do equipamento', mono: true, secret: true },
    ],
    notesLabel: 'Observações / Portas',
  },
  {
    id: 'emails_celulares',
    title: 'E-mail Celulares MP',
    menuDescription: 'Contas Google dos celulares e Family Link',
    headerTitle: 'CONTAS GOOGLE DE CELULARES CORPORATIVOS & FAMILY LINK',
    headerSubtitle: 'Gerenciamento de e-mails Google vinculados aos smartphones corporativos e supervisão Family Link',
    theme: 'green',
    columnSide: 'left',
    unitField: 'c5',
    columns: [
      { key: 'c1', label: 'Conta Google / E-mail', placeholder: 'Ex: celular01.mp@gmail.com', mono: true, required: true },
      { key: 'c2', label: 'Senha', placeholder: 'Senha da conta Google', mono: true, secret: true },
      { key: 'c3', label: 'Colaborador / Setor', placeholder: 'Responsável pelo aparelho' },
      { key: 'c4', label: 'Modelo do Aparelho', placeholder: 'Ex: Samsung Galaxy A15' },
      { key: 'c5', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
      { key: 'c6', label: 'Líder Family Link', placeholder: 'Conta supervisora', mono: true },
    ],
    notesLabel: 'Observações',
  },
  {
    id: 'drives',
    title: 'Drives',
    menuDescription: 'E-mails institucionais e senhas dos Drives por setor',
    headerTitle: 'DRIVES — E-MAILS INSTITUCIONAIS MERI POBO',
    headerSubtitle: 'Contas institucionais e senhas de acesso dos Drives por setor',
    theme: 'green',
    columnSide: 'left',
    columns: [
      { key: 'c1', label: 'E-mail Institucional', placeholder: 'Ex: drivebr.irrigacao@meripobo.com', mono: true, required: true },
      { key: 'c2', label: 'Senha', placeholder: 'Senha do Drive', mono: true, secret: true },
      { key: 'c3', label: 'Setor / Departamento', placeholder: 'Ex: Irrigação, Agrícola, Indústria' },
    ],
    notesLabel: 'Observações',
  },
  // Right Column (6 modules matching Image 1)
  {
    id: 'office',
    title: 'Office',
    menuDescription: 'Assinaturas Microsoft 365 agrupadas por Família e Líder',
    headerTitle: 'LICENÇAS MICROSOFT 365 — ORGANIZADO POR FAMÍLIA',
    headerSubtitle: 'Controle de contas Microsoft 365 separadas por líder de família, e-mails vinculados e situação',
    theme: 'amber',
    columnSide: 'right',
    unitField: 'c5',
    columns: [
      { key: 'c1', label: 'Usuário / Colaborador', placeholder: 'Ex: Augusto, Fabiana', required: true },
      { key: 'c2', label: 'Conta / E-mail Microsoft', placeholder: 'Ex: nome@outlook.com', mono: true },
      { key: 'c3', label: 'Família / Líder', placeholder: 'Ex: Gessika, Rodrigo, Graça' },
      { key: 'c4', label: 'Senha', placeholder: 'Senha da conta', mono: true, secret: true },
      { key: 'c5', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
      { key: 'c6', label: 'Situação / Status', placeholder: 'Atualizado / Em uso / Disponível' },
    ],
    notesLabel: 'Observações',
  },
  {
    id: 'ramais',
    title: 'Ramais e Centrais',
    menuDescription: 'Ramais VoIP/FXS CIP850, números Vivo, IPs e portas',
    headerTitle: 'RAMAIS VOIP / FXS CIP850 E CHIPS VIVO — TELEFONIA',
    headerSubtitle: 'Mapeamento separado de ramais, números de telefone, IPs e portas da central telefônica',
    theme: 'amber',
    columnSide: 'right',
    unitField: 'c5',
    columns: [
      { key: 'c1', label: 'Ramal', placeholder: 'Ex: 201', mono: true, required: true },
      { key: 'c7', label: 'Número', placeholder: 'Ex: (88) 99999-0000', mono: true },
      { key: 'c2', label: 'Usuário / Setor', placeholder: 'Ex: Recepção, Portaria' },
      { key: 'c3', label: 'Tipo (VoIP / FXS / Vivo)', placeholder: 'VoIP / FXS CIP850 / Chip Vivo' },
      { key: 'c4', label: 'Base / Central', placeholder: 'Ex: CIP850 / Base GWM' },
      { key: 'c5', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
      { key: 'c6', label: 'IP / Porta', placeholder: 'Ex: 192.168.17.14 / Porta 5060', mono: true },
    ],
    notesLabel: 'Observações',
  },
  {
    id: 'notebooks',
    title: 'Notebooks e Periféricos',
    menuDescription: 'Notebooks de contingência, SSDs, HDs e periféricos em estoque',
    headerTitle: 'NOTEBOOKS RESERVA, SSDs, HDs E PERIFÉRICOS EM ESTOQUE TI',
    headerSubtitle: 'Controle de notebooks reserva, SSDs, HDs, peças e periféricos armazenados na TI',
    theme: 'green',
    columnSide: 'right',
    hasStatusSelector: true,
    columns: [
      { key: 'c1', label: 'Equipamento / Item', placeholder: 'Ex: Notebook Dell Latitude 3420, SSD 480GB', required: true },
      { key: 'c2', label: 'Nº de Série / Patrimônio', placeholder: 'Ex: SN-9X82K1', mono: true },
      { key: 'c3', label: 'Configuração / Capacidade', placeholder: 'Ex: i5 / 16GB / SSD 512GB ou SATA 1TB' },
      { key: 'c4', label: 'Local / Armazenamento', placeholder: 'Ex: Sala TI Matriz' },
      { key: 'c5', label: 'Disponibilidade', placeholder: 'Disponível / Emprestado / Manutenção' },
      { key: 'c6', label: 'Responsável Atual', placeholder: 'Em estoque ou colaborador' },
    ],
    notesLabel: 'Peças / Histórico / Observações',
  },
  {
    id: 'radios_comunicadores',
    title: 'Rádios Comunicadores',
    menuDescription: 'Inventário nominal Motorola e Baofeng por setor',
    headerTitle: 'INVENTÁRIO NOMINAL DE RÁDIOS COMUNICADORES',
    headerSubtitle: 'Controle individual de rádios Motorola e Baofeng entregues por colaborador e setor',
    theme: 'blue',
    columnSide: 'right',
    unitField: 'c6',
    hasStatusSelector: true,
    columns: [
      { key: 'c1', label: 'Nº / ID Rádio', placeholder: 'Ex: RAD-01', mono: true, required: true },
      { key: 'c2', label: 'Marca / Modelo', placeholder: 'Ex: Motorola DEP450 / Baofeng UV-9R' },
      { key: 'c3', label: 'Número de Série', placeholder: 'Nº Série do equipamento', mono: true },
      { key: 'c4', label: 'Colaborador / Portador', placeholder: 'Nome do responsável' },
      { key: 'c5', label: 'Setor', placeholder: 'Ex: Irrigação, Portaria, Campo' },
      { key: 'c6', label: 'Unidade', placeholder: 'JAG ou LIM', mono: true },
    ],
    notesLabel: 'Estado / Bateria / Antena',
  },
  {
    id: 'tablets',
    title: 'Nº série tabletes ind',
    menuDescription: 'Tablets da Indústria, logins e números de série',
    headerTitle: 'TABLETS DA INDÚSTRIA — NÚMEROS DE SÉRIE E LOGINS',
    headerSubtitle: 'Registro de tablets operacionais da indústria, contas de acesso e números de série de fábrica',
    theme: 'amber',
    columnSide: 'right',
    hasStatusSelector: true,
    columns: [
      { key: 'c1', label: 'Tablet / Identificação', placeholder: 'Ex: TAB-IND-01', mono: true, required: true },
      { key: 'c2', label: 'Modelo', placeholder: 'Ex: Samsung Galaxy Tab A9' },
      { key: 'c3', label: 'Número de Série', placeholder: 'Ex: R52W40ABCD', mono: true },
      { key: 'c4', label: 'Login / E-mail', placeholder: 'Conta vinculada', mono: true },
      { key: 'c5', label: 'Senha / PIN', placeholder: 'PIN de desbloqueio', mono: true, secret: true },
      { key: 'c6', label: 'Setor Indústria', placeholder: 'Ex: Envase, Laboratório, Caldeira' },
    ],
    notesLabel: 'Observações',
  },
];

export const TONER_STOCK_MODULE_DEF: ModuleDefinition = {
  id: 'estoque_toners',
  title: 'Estoque de Toners',
  menuDescription: 'Controle de quantidade, compatibilidade e reposição de toners e refis',
  headerTitle: 'ESTOQUE DE TONERS E REFIS — CENTRAL DE TI',
  headerSubtitle: 'Controle de estoque de toners, tintas e cilindros para impressoras de Jaguaruana e Limoeiro',
  theme: 'amber',
  columnSide: 'left',
  unitField: 'c4',
  hasStatusSelector: true,
  columns: [
    { key: 'c1', label: 'Modelo do Toner / Refil', placeholder: 'Ex: HP 26X (CF226X) ou Epson T504 Preto', required: true },
    { key: 'c2', label: 'Impressora Compatível', placeholder: 'Ex: HP LaserJet Pro M426 / Epson L14150' },
    { key: 'c3', label: 'Qtd. em Estoque', placeholder: 'Ex: 4', numeric: true, mono: true },
    { key: 'c4', label: 'Unidade', placeholder: 'JAG, LIM ou Central TI', mono: true },
    { key: 'c5', label: 'Estoque Mínimo', placeholder: 'Ex: 2', numeric: true, mono: true },
    { key: 'c6', label: 'Última Compra / Recarga', placeholder: 'Ex: 10/12/2026', mono: true },
  ],
  notesLabel: 'Fornecedor / Observações',
};

const FIELD_KEYS: RecordFieldKey[] = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];

export function inferColumnDefinition(
  key: RecordFieldKey,
  rawLabel: string,
  index: number
): ColumnDefinition {
  const label = rawLabel.trim() || `Coluna ${index + 1}`;
  const norm = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const isSecret = /\b(senha|pin|pass|password|chave|token)\b/.test(norm);
  const isUrl = /\b(url|link|site|endereco web)\b/.test(norm);
  const isNumeric = /\b(qtd|qtde|quantidade|total|livres|canais|pontos)\b/.test(norm);
  const isMono =
    isSecret ||
    isUrl ||
    /\b(ip|mac|porta|tag|serie|ramal|freq|frequencia|subtom|dvr|nvr|login|usuario|user|email|e-mail|id|host)\b/.test(
      norm
    );

  return {
    key,
    label,
    mono: isMono,
    secret: isSecret,
    url: isUrl,
    numeric: isNumeric,
    required: index === 0,
  };
}

export function buildCustomModuleDefinition(params: {
  firestoreDocId: string;
  moduleId: string;
  title: string;
  description: string;
  theme: CategoryTheme;
  columnLabels: string[];
  notesLabel?: string;
  createdAtMs?: number | null;
}): ModuleDefinition {
  const safeLabels =
    params.columnLabels.length > 0 ? params.columnLabels.slice(0, 8) : ['Item'];

  const columns: ColumnDefinition[] = safeLabels.map((label, idx) =>
    inferColumnDefinition(FIELD_KEYS[idx], label, idx)
  );

  const unitCol = columns.find((c) =>
    c.label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .includes('unidade')
  );

  return {
    id: params.moduleId,
    title: params.title,
    menuDescription:
      params.description || `Registros importados da aba ${params.title}`,
    headerTitle: `${params.title.toUpperCase()} — MERI POBO`,
    headerSubtitle:
      params.description ||
      `Módulo criado automaticamente a partir da aba "${params.title}" da planilha`,
    theme: params.theme,
    columnSide: 'right',
    unitField: unitCol?.key,
    hasStatusSelector: true,
    columns,
    notesLabel: params.notesLabel || 'Observações',
    isCustom: true,
    firestoreDocId: params.firestoreDocId,
    createdAtMs: params.createdAtMs ?? null,
  };
}

export function getModuleById(
  id: ModuleId,
  allModules: ModuleDefinition[] = MODULES_CONFIG
): ModuleDefinition {
  if (id === TONER_STOCK_MODULE_DEF.id) {
    return TONER_STOCK_MODULE_DEF;
  }
  return (
    allModules.find((m) => m.id === id) ||
    MODULES_CONFIG.find((m) => m.id === id) ||
    MODULES_CONFIG[0]
  );
}

export function getVisibleModules(
  allModules: ModuleDefinition[],
  records: { moduleId: string }[]
): ModuleDefinition[] {
  const counts: Record<string, number> = {};
  for (const r of records) {
    counts[r.moduleId] = (counts[r.moduleId] || 0) + 1;
  }

  const getCount = (id: ModuleId) =>
    id === 'impressoras'
      ? (counts['impressoras'] || 0) + (counts['estoque_toners'] || 0)
      : counts[id] || 0;

  const titleStats = new Map<string, { total: number; nonEmpty: number }>();
  for (const mod of allModules) {
    const key = mod.title.trim().toLowerCase();
    const cur = titleStats.get(key) || { total: 0, nonEmpty: 0 };
    cur.total += 1;
    if (getCount(mod.id) > 0) cur.nonEmpty += 1;
    titleStats.set(key, cur);
  }

  return allModules.filter((mod) => {
    const key = mod.title.trim().toLowerCase();
    const stats = titleStats.get(key);
    if (stats && stats.total > 1 && stats.nonEmpty > 0 && getCount(mod.id) === 0) {
      return false;
    }
    return true;
  });
}
