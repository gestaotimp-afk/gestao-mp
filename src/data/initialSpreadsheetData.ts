import type { ModuleId } from './modulesConfig';
import { compareLoginRecords } from '../utils/loginsOrganizer';

export interface SeedRecordInput {
  moduleId: ModuleId;
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  c5: string;
  c6: string;
  c7: string;
  c8: string;
  status: 'normal' | 'alerta' | 'desativado';
  notes: string;
  sortOrder: number;
}

function makeRow(
  moduleId: ModuleId,
  sortOrder: number,
  fields: Partial<Omit<SeedRecordInput, 'moduleId' | 'sortOrder'>>
): SeedRecordInput {
  return {
    moduleId,
    c1: fields.c1 || '-',
    c2: fields.c2 || '',
    c3: fields.c3 || '',
    c4: fields.c4 || '',
    c5: fields.c5 || '',
    c6: fields.c6 || '',
    c7: fields.c7 || '',
    c8: fields.c8 || '',
    status: fields.status || 'normal',
    notes: fields.notes || '',
    sortOrder,
  };
}

const RAW_LOGINS_ROWS: Partial<Omit<SeedRecordInput, 'moduleId' | 'sortOrder'>>[] = [
  { c1: 'MP_JAG', c4: 'mpj4g@p455!05t', c5: 'Wi-Fi' },
  { c1: 'MP_Operacional', c4: '@m3r1p0b00p10', c5: 'Wi-Fi' },
  { c1: 'MP_Office', c4: '@MPj@q####', c5: 'Wi-Fi' },
  { c1: 'MP_Corporate', c4: '@M3r1p0b0j@q', c5: 'Wi-Fi' },
  { c1: 'MP_Irrigacao', c4: 'semsenha', c5: 'Wi-Fi' },
  { c1: 'WiFi - Meri Pobo', c4: '@m3r1p0b00p10', c5: 'Wi-Fi' },
  { c1: 'MT CLOUD', c3: 'bruna.pereira@meripobo.com', c4: '@CPf0t9fP1Bqqoaj', c5: 'Cloud' },
  { c1: 'CONTROLADORA GRANDSTREAM', c2: 'gdmr.cloud/gwn', c3: 'itmeripobo', c4: '@8K93HWr717Hm', c5: 'Grandstream' },
  { c1: 'GWM 7664 - OFIC. INDUSTRIA', c2: '192.168.1.29', c5: 'Grandstream', c6: 'C0:74:AD:CC:88:6C' },
  { c1: 'GWM 7664 - LAB. INDUSTRIA', c2: '192.168.1.28', c5: 'Grandstream', c6: 'EC:74:D7:1C:80:18' },
  { c1: 'GWM 7664LR - ETA', c2: '192.168.1.27', c5: 'Grandstream', c6: 'C0:74:AD:FC:BD:24' },
  { c1: 'GWM 7664 - ESC. LIM', c2: '192.168.1.26', c5: 'Grandstream', c6: 'C0:74:AD:B8:7F:5C' },
  { c1: 'GWM 7664 - ESC. JAG UP', c2: '192.168.1.25', c5: 'Grandstream', c6: 'C0:74:AD:AF:88:88' },
  { c1: 'GWM 7664 MESTRE - ESC. JAG DOWN', c2: '192.168.1.24', c3: 'admin', c4: 'BykVaVu6', c5: 'Grandstream', c6: 'C0:74:AD:AF:88:68' },
  { c1: 'Login Cpanel', c2: 'https://meripobo.com.br:2083/', c3: 'meripobo', c4: 'DOrAD8rk18YTluf^', c5: 'Servidor / Web' },
  { c1: 'E-mail TI Teste cPanel', c2: 'https://meripobo.com.br:2096/', c3: 'teste.ti@meripobo.com.br', c4: 'J@guarmeri1022', c5: 'E-mail' },
  { c1: 'Email de relatórios Zabbix', c3: 'testreport20232@gmail.com', c4: 'J@guarmeri1022', c5: 'E-mail', notes: 'app psw: icjkloyodruyrqjr' },
  { c1: 'Painel Mimosa', c2: 'https://cloud.mimosa.co/app/index.html#/devices', c3: 'it@meripobo.com', c4: '@zPHbM8VXaE2C46B', c5: 'Enlace' },
  { c1: 'Zabbix', c2: '192.168.1.7/zabbix', c3: 'ITMeripobo', c4: 'Express@12583', c5: 'Monitoramento' },
  { c1: 'Grafana', c2: '192.168.1.7:3000', c3: 'ITMeripobo', c4: 'J@guarmeri1022', c5: 'Monitoramento' },
  { c1: 'Porteiro Eletrônico Bela Vista', c2: '192.168.1.100', c3: 'admin', c4: 'Merij@guar1022', c5: 'Controle Acesso' },
  { c1: 'Central ID', c2: '192.168.2.20:31', c3: 'MPadmin', c4: 'Express@15907', c5: 'Controle Acesso' },
  { c1: 'SERVIDOR E-MAIL .BR', c2: 'https://mail.tabindexmail.com.br/samb/email-address-list', c3: 'admin@meripobo.com.br', c4: 'G00p@p46n', c5: 'E-mail' },
  { c1: 'Cloud EX2 Ultra', c2: '192.168.1.13', c3: 'mpadmin', c4: '7BAbrNn$', c5: 'Servidor / NAS', notes: 'Acesso NAS Industria' },
  { c1: 'Servidor Conversores Industria', c3: 'admin', c4: '@m3r1p0b00p10', c5: 'Servidor', notes: 'Conexão Remota / ID Remoto: 712 739' },
  { c1: 'TCP485-INDUSTRIA', c2: '192.168.1.99', c5: 'Automação', c6: 'Porta: 8002' },
  { c1: 'GW 280 - CENTRAL TELEFÔNICA', c2: '192.168.1.239', c3: 'admin', c4: 'Express@12583', c5: 'Telefonia', notes: 'FireFox 40 ou abaixo' },
  { c1: 'RDP ADMIN TS SERVER', c2: '192.168.1.10', c3: 'aAdministrador', c4: 'mpbr@2050br', c5: 'Servidor' },
  { c1: 'Design WiFi e Câmeras', c2: 'design.ui.com', c3: 'it@meripobo.com', c4: 'uiT5h2QErl83', c5: 'UniFi' },
  { c1: 'Mimosa - Russas', c2: '192.168.1.50', c4: 'Express@12583', c5: 'Enlace' },
  { c1: 'Mimosa - Jaguaruana', c2: '192.168.1.49', c4: 'Express@12583', c5: 'Enlace' },
  { c1: 'RustDesk', c2: 'https://github.com/rustdesk/rustdesk/releases/tag/1.3.1', c5: 'Acesso Remoto' },
  { c1: 'VM IT Meripobo', c2: '192.168.1.7', c3: 'root', c4: 'Express@15907', c5: 'Servidor' },
  { c1: 'Gerador de voz', c2: 'https://speechgen.io/pt/', c5: 'Sistema', notes: 'Voz dos pontos: Francisca' },
  { c1: 'Roteadores RF301K Intelbras', c3: 'admin', c4: 'Express12583', c5: 'Rede', notes: 'Não aceita @' },
  { c1: 'CSS326 - Rack ADM', c2: '192.168.1.120', c3: 'admin', c4: 'Express@12583', c5: 'MikroTik', notes: 'Somente WebFig' },
  { c1: 'GWN7603P - Rack ADM', c2: '192.168.1.150', c3: 'admin', c4: 'JRrIdD6967m2', c5: 'Grandstream' },
  { c1: 'GWN Lab Industria', c2: '192.168.1.18', c3: 'admin', c4: '@Merij@guar1022', c5: 'Grandstream' },
  { c1: 'GWN Ref Campo', c2: '192.168.15.92', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'MPadmin ( LOGIN CCR )', c2: 'INTELYSYS ( LOGIN ROTEADORES MIKROTIK )', c3: 'MPadmin / INTELYSYS', c5: 'MikroTik' },
  { c1: 'SENHA CCR / MIKROTIK', c4: 'kj4MRGSxr196', c5: 'MikroTik', notes: 'Chave secundária: 5v6Cqu@*dJ?%P)' },
  { c1: 'BASE TELEFONE', c2: 'IP DA BASE', c3: 'admin', c5: 'Telefonia' },
  { c1: 'GWM CONTROLADORA ADM NOVO', c2: '192.168.9.185', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM OFICINA_ALMOXARIFADO', c2: '192.168.3.136', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM VILA - CASA BiBi', c2: '192.168.15.28', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM VILA - CASA MAGNO', c2: '192.168.9.115', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM VILA - CASA02 ( CHICO )', c2: '192.168.15.105', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'EAP PONTO ONIBUS_01', c2: '192.168.10.102', c3: 'ONIBUS', c4: 'J@guarmeri1022', c5: 'Access Point' },
  { c1: 'SWITCH GWM CSS326', c2: '192.168.1.75', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Switch' },
  { c1: 'SWITCH POE GWM LIMOEIRO', c2: '192.168.1.19', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Switch' },
  { c1: 'BASE VOIP GWM LIMOEIRO', c2: '192.168.17.14', c3: 'admin', c4: 'Express@15907', c5: 'Telefonia' },
  { c1: 'BASE 01 GWM ADM NOVO', c2: '192.168.17.12', c3: 'admin', c4: '3CY3j47X', c5: 'Telefonia' },
  { c1: 'GWM_CASA_05', c2: '192.168.15.174', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM_CALDEIRA_IND_JAG', c2: '192.168.15.45', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM_OFICINA_IND', c2: '192.168.1.102', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM_VILA_CASA_01', c2: '192.168.15.107', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'SENHA DOS RAMAIS DENTRO DA BASE', c4: 'J@guarmeri1022', c5: 'Telefonia' },
  { c1: 'GWM_VILA_DECK_CASA_10', c2: '192.168.15.59', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM_VILA_CASA_10', c2: '192.168.15.60', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'GWM_PACK_JAGUARUANA', c2: '192.168.15.110', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
  { c1: 'CAMERA IP ALMOXARIFADO', c2: '192.168.9.207', c3: 'admin', c4: 'Express@12583', c5: 'CFTV' },
  { c1: 'GWM_LP', c2: '192.168.20.25', c3: 'admin', c4: 'J@guarmeri1022', c5: 'Grandstream' },
];

const SORTED_LOGINS_RECORDS: SeedRecordInput[] = [...RAW_LOGINS_ROWS]
  .sort(compareLoginRecords)
  .map((row, idx) => makeRow('logins', idx + 1, row));

export const INITIAL_DRIVES_RECORDS: SeedRecordInput[] = [
  makeRow('drives', 1, {
    c1: 'drivebr.irrigacao@meripobo.com',
    c2: "lYPY'B9]q66]",
    c3: 'Irrigação',
  }),
  makeRow('drives', 2, {
    c1: 'drivebr.agricola@meripobo.com',
    c2: 'mtU5V1-]74[(',
    c3: 'Agrícola',
  }),
  makeRow('drives', 3, {
    c1: 'drivebr.almoxarifado@meripobo.com',
    c2: '6])Ro129cb)X',
    c3: 'Almoxarifado',
  }),
  makeRow('drives', 4, {
    c1: 'drivebr.segurancatrabalho@meripobo.com',
    c2: '150A}bu:z/Zk',
    c3: 'Segurança do Trabalho',
  }),
  makeRow('drives', 5, {
    c1: 'drivebr.laboratorio@meripobo.com',
    c2: '76dB9}2C.57"',
    c3: 'Laboratório',
  }),
  makeRow('drives', 6, {
    c1: 'drivebr.industria@meripobo.com',
    c2: '2H4HY2JE+,Tm',
    c3: 'Indústria',
  }),
];

export const INITIAL_SPREADSHEET_RECORDS: SeedRecordInput[] = [
  // ============================================================================
  // LOGINS E SENHAS (deduplicated & organized by category order)
  // ============================================================================
  ...SORTED_LOGINS_RECORDS,

  // ============================================================================
  // DRIVES (E-MAILS INSTITUCIONAIS)
  // ============================================================================
  ...INITIAL_DRIVES_RECORDS,

  // ============================================================================
  // PONTOS
  // ============================================================================
  makeRow('pontos', 1, { c1: '1', c2: 'ENVASE', c3: '192.168.2.27', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 2, { c1: '2', c2: 'SAIDA INDUSTRIA', c3: '192.168.2.32', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 3, { c1: '3', c2: 'ENTRADA INDUSTRIA', c3: '192.168.2.10', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 4, { c1: '4', c2: 'SALA GÁS', c3: '192.168.2.29', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 5, { c1: '5', c2: 'REGISTRO PONTO INDUSTRIA', c3: '192.168.2.22', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 6, { c1: '6', c2: 'SALA EMBALAGEM', c3: '192.168.2.33', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 7, { c1: '7', c2: 'ADM NOVO', c3: '192.168.2.34', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 8, { c1: '8', c2: 'SEDE', c3: '192.168.2.21', c4: 'admin', c5: 'Express@15907' }),
  makeRow('pontos', 9, { c1: '9', c2: 'SEDE', c3: '192.168.2.40', c4: 'admin', c5: 'Express@15907' }),

  // ============================================================================
  // CÂMERAS / DVRs & NVRs
  // ============================================================================
  makeRow('cameras', 1, { c1: 'J01', c2: 'JAG', c3: '192.168.1.200', c4: 'INDUSTRIA 1.200', c5: '16', c6: '0', c7: '13/06/2025' }),
  makeRow('cameras', 2, { c1: 'J02', c2: 'JAG', c3: '192.168.1.201', c4: 'INDUSTRIA 1.201', c5: '16', c6: '0', c7: '13/06/2025' }),
  makeRow('cameras', 3, { c1: 'J03', c2: 'JAG', c3: '192.168.77.88', c4: 'INDUSTRIA 77.88', c5: '8', c6: '6', c7: '13/06/2025' }),
  makeRow('cameras', 4, { c1: 'J04', c2: 'JAG', c3: '192.168.11.28', c4: 'DATA CENTER 11.28', c5: '16', c6: '3', c7: '13/06/2025' }),
  makeRow('cameras', 5, { c1: 'J05', c2: 'JAG', c3: '192.168.10.108', c4: 'DATA CENTER 10.108', c5: '24', c6: '3', c7: '13/06/2025' }),
  makeRow('cameras', 6, { c1: 'J06', c2: 'JAG', c3: '192.168.77.87', c4: 'ESTACIONAMENTO JAG 77.87', c5: '4', c6: '1', c7: '13/06/2025' }),
  makeRow('cameras', 7, { c1: 'J07', c2: 'JAG', c3: '192.168.77.78', c4: 'OFICINA JAG 77.78', c5: '4', c6: '0', c7: '13/06/2025' }),
  makeRow('cameras', 8, { c1: 'J08', c2: 'JAG', c3: '192.168.77.82', c4: 'DATA CENTER 77.82', c5: '32', c6: '3', c7: '13/06/2025' }),
  makeRow('cameras', 9, { c1: 'J09', c2: 'JAG', c3: '192.168.77.81', c4: 'LAB. INDUSTRIA 77.81', c5: '10', c6: '0', c7: '13/06/2025' }),
  makeRow('cameras', 10, { c1: 'J10', c2: 'JAG', c3: '192.168.77.80', c4: 'PORTARIA', c5: '6', c6: '0', c7: '30/10/2024' }),
  makeRow('cameras', 11, { c1: 'J11', c2: 'JAG', c3: '192.168.1.37', c4: 'BIOFÁBRICA 1.37', c5: '10', c6: '0', c7: '13/06/2025' }),
  makeRow('cameras', 12, { c1: 'J12', c2: 'JAG', c3: '192.168.15.119', c4: 'SALA RH 15.119', c5: '8', c6: '0', c7: '13/06/2025' }),
  makeRow('cameras', 13, {
    c1: 'J13',
    c2: 'JAG',
    c3: '192.168.1.31',
    c4: 'DATA CENTER 1.31',
    c5: '0',
    c6: '0',
    status: 'alerta',
    notes: 'DVR ANTIGO, VAI SER DESATIVADO (APENAS 1 CÂMERA)',
  }),
  makeRow('cameras', 14, { c1: 'J14', c2: 'JAG', c3: '192.168.15.150', c4: 'SALA MATTEO 15.150', c5: '8', c6: '0', c7: '13/06/2025' }),
  makeRow('cameras', 15, { c1: 'J15', c2: 'JAG', c3: '192.168.1.35', c4: 'RACK ADM NOVO', c5: '13', c6: '3', c7: '22/12/2025' }),
  makeRow('cameras', 16, { c1: 'L01', c2: 'LIM', c3: '192.168.20.30', c4: 'ADM LIMOEIRO 20.30', c5: '16', c6: '5', c7: '13/06/2025' }),
  makeRow('cameras', 17, { c1: 'L02', c2: 'LIM', c3: '192.168.20.35', c4: 'BIOCALDAS 20.35', c5: '16', c6: '16', c7: '03/03/2025' }),
  makeRow('cameras', 18, {
    c1: 'L03',
    c2: 'LIM',
    c3: '192.168.20.31',
    c4: 'russas',
    c5: '0',
    c6: '0',
    status: 'alerta',
    notes: 'SEM ACESSO',
  }),
  makeRow('cameras', 19, { c1: 'L04', c2: 'LIM', c3: '192.168.77.84', c4: 'CBR 11 77.84', c5: '8', c6: '2', c7: '13/06/2025' }),
  makeRow('cameras', 20, { c1: 'L05', c2: 'LIM', c3: '192.168.77.89', c4: 'CBR 10 77.89', c5: '0', c6: '0' }),
];
