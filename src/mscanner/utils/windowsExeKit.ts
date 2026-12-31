import JSZip from 'jszip';
import { BASE_OUI_DATABASE } from '../data/ouiDatabase';
import { UpdateManifest } from '../types';

export interface KitFilePreview {
  path: string;
  label: string;
  language: string;
  description: string;
  content: string;
}

export const CURRENT_APP_VERSION = '2.5.5';
export const APP_ICON_URL = '/src/assets/images/mscanner_icon_bright_1798475475887.jpg';

function buildPythonSource(version: string): string {
  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
MScanner IP v${version} - Scanner de Rede Profissional para Windows
Visual idêntico ao Studio: botões arredondados, mesmas cores, grade compacta
com linhas separando cada célula, autodetecção de faixa/barramento (/16, /24, etc.),
histórico persistente, banco OUI offline, varredura de portas e atualizador ZIP.
"""

from __future__ import annotations

import concurrent.futures
import ipaddress
import json
import os
import queue
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

try:
    import tkinter as tk
    from tkinter import filedialog, font as tkfont, messagebox, ttk
except ImportError as exc:
    raise SystemExit(f"Tkinter indisponível neste ambiente Python: {exc}")

try:
    import customtkinter as ctk
    HAS_CTK = True
except ImportError:
    HAS_CTK = False

try:
    from PIL import Image, ImageTk
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

APP_NAME = "MScanner IP"
APP_AUTHOR = "Sistema Criado por James Oliveira"
APP_VERSION = "${version}"
UPDATE_PASSWORD = "1022"
IS_FROZEN = bool(getattr(sys, "frozen", False))
BASE_DIR = Path(sys.executable).resolve().parent if IS_FROZEN else Path(__file__).resolve().parent

if IS_FROZEN:
    if os.name == "nt":
        USER_DATA_DIR = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "MScannerIP"
    else:
        USER_DATA_DIR = Path.home() / ".mscanner_ip"
else:
    USER_DATA_DIR = BASE_DIR

DATA_DIR = USER_DATA_DIR / "dados"
BACKUP_DIR = USER_DATA_DIR / "backups"
OUI_FILE = USER_DATA_DIR / "oui_database.json"
VERSION_FILE = USER_DATA_DIR / "version.json"
HISTORY_FILE = DATA_DIR / "historico.json"
ICON_PNG_NAME = "mscanner_icon.png"
ICON_ICO_NAME = "mscanner_icon.ico"

USER_DATA_DIR.mkdir(parents=True, exist_ok=True)
DATA_DIR.mkdir(parents=True, exist_ok=True)
BACKUP_DIR.mkdir(parents=True, exist_ok=True)

# Paleta oficial idêntica ao Studio
BG_ROOT = "#0b1120"       # Fundo principal
BG_BAR = "#0d1424"        # Header e rodapé
BG_TOOLBAR = "#0f172a"    # Barra de controle
BG_TABLE = "#0b1120"      # Corpo da grade
BG_HEADER = "#111827"     # Cabeçalho da grade
BG_ROW_ALT = "#0d1424"    # Linha alternada sutil
BG_ROW_HOVER = "#152036"  # Hover na linha
BG_SELECTED = "#123458"   # Linha selecionada (sky-600/25)
BORDER_SUBTLE = "#1e293b" # Linhas das células e divisórias (slate-800)
BORDER_INPUT = "#334155"  # Borda de inputs e botões outline (slate-700)
TXT_PRIMARY = "#f1f5f9"   # slate-100
TXT_BODY = "#cbd5e1"      # slate-300
TXT_MUTED = "#94a3b8"     # slate-400
TXT_DIM = "#64748b"       # slate-500
TXT_FREE = "#475569"      # slate-600
CLR_EMERALD = "#10b981"   # emerald-500
CLR_EMERALD_H = "#34d399" # emerald-400
CLR_EMERALD_TXT = "#34d399"
CLR_DARK_TXT = "#020617"  # slate-950
CLR_SKY = "#0284c7"       # sky-600
CLR_SKY_H = "#0ea5e9"     # sky-500
CLR_SKY_TXT = "#bae6fd"   # sky-200
CLR_ROSE = "#e11d48"      # rose-600
CLR_ROSE_H = "#f43f5e"    # rose-500
CLR_ROSE_TXT = "#f43f5e"  # rose-500 (texto IP/status usado)
CLR_ROSE_SEL = "#fb7185"  # rose-400 (texto usado selecionado)
CLR_SLATE_BTN = "#1e293b" # slate-800
CLR_SLATE_H = "#334155"   # slate-700

COMMON_PORTS: List[Tuple[int, str]] = [
    (22, "SSH"),
    (80, "HTTP"),
    (443, "HTTPS"),
    (445, "SMB"),
    (554, "RTSP"),
    (3389, "RDP"),
    (8080, "HTTP-Alt"),
    (8443, "HTTPS-Alt"),
    (9100, "RAW-Print"),
    (37777, "Intelbras"),
]

CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def resource_path(filename: str) -> Path:
    """Resolve arquivos embutidos tanto em .py quanto no .EXE compilado (PyInstaller)."""
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        bundled = Path(meipass) / filename
        if bundled.exists():
            return bundled
    return BASE_DIR / filename


def _parse_ver_tuple(ver: str) -> Tuple[int, ...]:
    nums = re.findall(r"\\d+", str(ver))
    return tuple(int(n) for n in nums[:4]) if nums else (0,)


def _decode_bytes(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp850", "latin-1"):
        try:
            return data.decode(enc)
        except Exception:
            continue
    return data.decode("utf-8", errors="replace")


def load_version() -> str:
    if VERSION_FILE.exists():
        try:
            data = json.loads(_decode_bytes(VERSION_FILE.read_bytes()))
            file_ver = str(data.get("version", APP_VERSION)).strip() or APP_VERSION
            # Nunca deixa um version.json antigo mascarar um .EXE recém-compilado mais novo
            if _parse_ver_tuple(APP_VERSION) >= _parse_ver_tuple(file_ver):
                return APP_VERSION
            return file_ver
        except Exception:
            pass
    return APP_VERSION


def load_oui_database() -> Dict[str, str]:
    default_oui = {
        "78:2B:CB": "Dell Inc.",
        "98:E7:43": "Dell Inc.",
        "6C:2B:59": "Dell Inc.",
        "A4:BA:DB": "Dell Inc.",
        "44:3B:32": "Intelbras",
        "58:10:8C": "Intelbras",
        "EC:74:D7": "Intelbras",
        "C0:74:AD": "Grandstream Networks",
        "78:45:58": "Ubiquiti Inc.",
        "FC:EC:DA": "Ubiquiti Inc.",
        "04:01:A1": "MikroTik / Gateway",
        "CC:2D:E0": "MikroTik",
        "50:C7:BF": "TP-Link",
        "BC:AD:28": "Hikvision",
        "3C:EF:8C": "Dahua Technology",
        "00:1A:A1": "Cisco Systems",
        "3C:D9:2B": "HP Inc.",
        "F0:18:98": "Apple, Inc.",
        "84:25:DB": "Samsung Electronics",
        "00:E0:4C": "Realtek Semiconductor",
        "00:1B:21": "Intel Corporate",
        "00:11:32": "Synology Inc.",
        "24:6F:28": "Espressif (IoT)",
        "00:0C:29": "VMware, Inc.",
    }
    # Carrega o banco OUI embutido dentro do próprio .EXE (não depende de arquivos externos)
    bundled_oui = resource_path("oui_database.json")
    if bundled_oui.exists():
        try:
            loaded_bundled = json.loads(_decode_bytes(bundled_oui.read_bytes()))
            if isinstance(loaded_bundled, dict):
                normalized = {str(k).upper().replace("-", ":"): str(v) for k, v in loaded_bundled.items()}
                default_oui.update(normalized)
        except Exception:
            pass
    # Aplica eventuais atualizações de fabricantes salvas pelo usuário em %LOCALAPPDATA%\\MScannerIP
    if OUI_FILE.exists() and OUI_FILE.resolve() != bundled_oui.resolve():
        try:
            loaded = json.loads(_decode_bytes(OUI_FILE.read_bytes()))
            if isinstance(loaded, dict):
                normalized = {str(k).upper().replace("-", ":"): str(v) for k, v in loaded.items()}
                default_oui.update(normalized)
        except Exception:
            pass
    return default_oui


def lookup_vendor(mac: str, oui_db: Dict[str, str]) -> str:
    if not mac or mac == "-":
        return "-"
    clean = mac.upper().replace("-", ":")
    for length in (11, 8):
        prefix = clean[:length]
        if prefix in oui_db:
            return oui_db[prefix]
    try:
        first_byte = int(clean[:2], 16)
        if first_byte & 0x02:
            return "MAC Privado / Aleatório"
    except ValueError:
        pass
    return "Fabricante Desconhecido"


def _net_to_info(local_ip: str, mask: str) -> Dict[str, str]:
    net = ipaddress.IPv4Network(f"{local_ip}/{mask}", strict=False)
    prefix = net.prefixlen
    start_int = int(net.network_address) + (1 if net.num_addresses > 2 else 0)
    end_int = int(net.broadcast_address) - (1 if net.num_addresses > 2 else 0)
    start_ip = str(ipaddress.IPv4Address(start_int))
    end_ip = str(ipaddress.IPv4Address(end_int))
    return {
        "local_ip": local_ip,
        "mask": mask,
        "prefix": f"/{prefix}",
        "cidr": str(net),
        "range": f"{start_ip}-{end_ip}",
    }


def detect_primary_network() -> Dict[str, str]:
    """Detecta automaticamente o IP local, máscara e faixa real com barramento (/16, /24, etc.)."""
    outbound_ip = ""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            outbound_ip = s.getsockname()[0]
    except Exception:
        pass

    candidates: List[Dict[str, str]] = []

    # Método 1: psutil (preciso em qualquer adaptador Windows)
    try:
        import psutil  # type: ignore

        stats = psutil.net_if_stats()
        for iface_name, addrs in psutil.net_if_addrs().items():
            if iface_name in stats and not stats[iface_name].isup:
                continue
            for addr in addrs:
                if addr.family == socket.AF_INET and addr.address and addr.netmask:
                    if addr.address.startswith("127.") or addr.address.startswith("169.254."):
                        continue
                    try:
                        info = _net_to_info(addr.address, addr.netmask)
                        if addr.address == outbound_ip:
                            return info
                        candidates.append(info)
                    except Exception:
                        continue
    except ImportError:
        pass

    # Método 2: ipconfig no Windows
    if os.name == "nt":
        try:
            raw = subprocess.check_output(
                ["ipconfig"],
                stderr=subprocess.DEVNULL,
                creationflags=CREATE_NO_WINDOW,
            ).decode("cp850", errors="ignore")
            cur_ip = None
            for line in raw.splitlines():
                m = re.search(r"(\\d{1,3}(?:\\.\\d{1,3}){3})", line)
                if not m:
                    continue
                val = m.group(1)
                low = line.lower()
                if "ipv4" in low or "endereço ip" in low:
                    if not val.startswith("127.") and not val.startswith("169.254."):
                        cur_ip = val
                elif ("máscara" in low or "mascara" in low or "subnet mask" in low) and cur_ip:
                    try:
                        info = _net_to_info(cur_ip, val)
                        if cur_ip == outbound_ip:
                            return info
                        candidates.append(info)
                    except Exception:
                        pass
                    cur_ip = None
        except Exception:
            pass

    if candidates:
        return candidates[0]

    if outbound_ip:
        return _net_to_info(outbound_ip, "255.255.255.0")

    return _net_to_info("192.168.1.1", "255.255.255.0")


def parse_ip_range(text: str) -> Tuple[List[str], str]:
    """Suporta 192.168.1.1-192.168.1.254, 192.168.1.1-254, 192.168.0.1/16, ou IP único."""
    raw = text.strip()
    if not raw:
        raise ValueError("Informe uma faixa de IP.")

    if "/" in raw:
        net = ipaddress.IPv4Network(raw, strict=False)
        prefix = f"/{net.prefixlen}"
        start_int = int(net.network_address) + (1 if net.num_addresses > 2 else 0)
        end_int = int(net.broadcast_address) - (1 if net.num_addresses > 2 else 0)
        if end_int - start_int + 1 > 65536:
            raise ValueError("Limite máximo de 65.536 endereços (/16) por varredura.")
        return [str(ipaddress.IPv4Address(i)) for i in range(start_int, end_int + 1)], prefix

    if "-" in raw:
        start_str, end_str = [p.strip() for p in raw.split("-", 1)]
        start_ip = ipaddress.IPv4Address(start_str)
        if re.fullmatch(r"\\d{1,3}", end_str):
            octets = start_str.split(".")
            octets[3] = end_str
            end_ip = ipaddress.IPv4Address(".".join(octets))
        else:
            end_ip = ipaddress.IPv4Address(end_str)
        if int(end_ip) < int(start_ip):
            raise ValueError("O IP final deve ser maior ou igual ao IP inicial.")
        count = int(end_ip) - int(start_ip) + 1
        if count > 65536:
            raise ValueError("Limite máximo de 65.536 endereços (/16) por varredura.")
        # Estima barramento aproximado para exibir ao usuário
        prefix = "/24"
        if count > 32768:
            prefix = "/16"
        elif count > 16384:
            prefix = "/17"
        elif count > 8192:
            prefix = "/18"
        elif count > 4096:
            prefix = "/19"
        elif count > 2048:
            prefix = "/20"
        elif count > 1024:
            prefix = "/21"
        elif count > 512:
            prefix = "/22"
        elif count > 256:
            prefix = "/23"
        elif count <= 128 and count > 64:
            prefix = "/25"
        elif count <= 64 and count > 32:
            prefix = "/26"
        elif count <= 32:
            prefix = "/27"
        return [str(ipaddress.IPv4Address(i)) for i in range(int(start_ip), int(end_ip) + 1)], prefix

    single = ipaddress.IPv4Address(raw)
    return [str(single)], "/32"


def read_arp_table() -> Dict[str, str]:
    table: Dict[str, str] = {}
    try:
        raw = subprocess.check_output(
            ["arp", "-a"],
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
        ).decode("cp850", errors="ignore")
        pattern = re.compile(
            r"(\\d{1,3}(?:\\.\\d{1,3}){3})\\s+([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})"
        )
        for line in raw.splitlines():
            m = pattern.search(line)
            if m:
                ip = m.group(1)
                mac = m.group(2).replace("-", ":").upper()
                if mac != "FF:FF:FF:FF:FF:FF":
                    table[ip] = mac
    except Exception:
        pass
    return table


def lookup_single_mac(ip: str) -> str:
    try:
        cmd = ["arp", "-a", ip] if os.name == "nt" else ["arp", "-n", ip]
        raw = subprocess.check_output(
            cmd,
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
        ).decode("cp850", errors="ignore")
        m = re.search(
            r"\\b" + re.escape(ip) + r"\\s+([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})",
            raw,
        )
        if m:
            mac = m.group(1).replace("-", ":").upper()
            if mac != "FF:FF:FF:FF:FF:FF":
                return mac
    except Exception:
        pass
    return "-"


def ping_ip(ip: str, timeout_ms: int = 380) -> bool:
    if os.name == "nt":
        cmd = ["ping", "-n", "1", "-w", str(timeout_ms), ip]
    else:
        cmd = ["ping", "-c", "1", "-W", str(max(1, int(timeout_ms / 1000))), ip]
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
            timeout=(timeout_ms / 1000.0) + 1.2,
        )
        output = res.stdout.decode("cp850", errors="ignore")
        return res.returncode == 0 and ("ttl=" in output.lower())
    except Exception:
        return False


def resolve_hostname(ip: str) -> str:
    try:
        host, _, _ = socket.gethostbyaddr(ip)
        return host
    except Exception:
        return "-"


def scan_tcp_ports(ip: str, timeout: float = 0.2) -> List[str]:
    found: List[str] = []
    for port, label in COMMON_PORTS:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.settimeout(timeout)
                if s.connect_ex((ip, port)) == 0:
                    found.append(f"{port}/{label}")
        except Exception:
            pass
    return found


def send_wake_on_lan(mac: str) -> None:
    clean = mac.replace(":", "").replace("-", "").strip()
    if len(clean) != 12:
        raise ValueError("Endereço MAC inválido para Wake-on-LAN.")
    packet = bytes.fromhex("FF" * 6 + clean * 16)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        s.sendto(packet, ("255.255.255.255", 9))


def safe_extract_zip(zip_path: Path, dest_dir: Path) -> List[str]:
    extracted: List[str] = []
    dest_resolved = dest_dir.resolve()
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            norm_name = member.filename.replace("\\\\", "/").lstrip("/")
            if not norm_name or norm_name.endswith("/") or norm_name.startswith("__MACOSX/"):
                continue
            parts = [p for p in norm_name.split("/") if p and p != "."]
            if not parts or any(p == ".." for p in parts):
                raise ValueError(f"Arquivo inseguro bloqueado no ZIP: {member.filename}")
            target = (dest_resolved / Path(*parts)).resolve()
            if dest_resolved not in target.parents and target != dest_resolved:
                raise ValueError(f"Arquivo inseguro bloqueado no ZIP: {member.filename}")
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member, "r") as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst)
            extracted.append("/".join(parts))
    return extracted


def _extract_version_from_text(text: str) -> Optional[str]:
    m = re.search(r"(?:^|[vV_\\-\\s])(\\d+\\.\\d+(?:\\.\\d+)?)", text)
    return m.group(1) if m else None


class CompactGridTable(tk.Frame):
    """Grade compacta com linhas 1px separando cada célula e coluna (idêntica ao Studio)."""

    COLUMNS = [
        ("ip", "Endereço IP", 120),
        ("status", "Status", 62),
        ("hostname", "Nome / Hostname", 148),
        ("mac", "Endereço MAC", 168),
        ("vendor", "Fabricante", 215),
        ("ports", "Portas / Serviços", 320),
    ]
    HEADER_H = 27
    ROW_H = 23

    def __init__(
        self,
        master: tk.Misc,
        on_select: Callable[[Optional[Dict[str, str]]], None],
        on_double_click: Callable[[Dict[str, str]], None],
        on_sort: Callable[[str], None],
        on_right_click: Callable[[tk.Event, Dict[str, str]], None],
    ) -> None:
        super().__init__(master, bg=BG_TABLE, highlightthickness=1, highlightbackground=BORDER_SUBTLE)
        self.on_select = on_select
        self.on_double_click = on_double_click
        self.on_sort = on_sort
        self.on_right_click = on_right_click

        self.rows: List[Dict[str, str]] = []
        self.selected_ip: Optional[str] = None
        self.hover_idx: Optional[int] = None
        self.sort_key: str = "ip"
        self.sort_asc: bool = True

        self.col_widths = [w for _, _, w in self.COLUMNS]
        self._font_cache: Dict[Tuple, tkfont.Font] = {}

        self.header_canvas = tk.Canvas(
            self,
            height=self.HEADER_H,
            bg=BG_HEADER,
            highlightthickness=0,
            bd=0,
        )
        self.body_frame = tk.Frame(self, bg=BG_TABLE)
        self.canvas = tk.Canvas(
            self.body_frame,
            bg=BG_TABLE,
            highlightthickness=0,
            bd=0,
        )
        self.vbar = ttk.Scrollbar(self.body_frame, orient="vertical", command=self._on_vscroll)
        self.hbar = ttk.Scrollbar(self, orient="horizontal", command=self._on_hscroll)

        self.header_canvas.pack(fill="x", side="top")
        self.body_frame.pack(fill="both", expand=True, side="top")
        self.vbar.pack(side="right", fill="y")
        self.canvas.pack(side="left", fill="both", expand=True)
        self.hbar.pack(fill="x", side="bottom")

        self.canvas.configure(yscrollcommand=self.vbar.set, xscrollcommand=self._sync_hscroll)
        self.header_canvas.bind("<Button-1>", self._on_header_click)
        self.canvas.bind("<Button-1>", self._on_body_click)
        self.canvas.bind("<Double-Button-1>", self._on_body_double_click)
        self.canvas.bind("<Button-3>", self._on_body_right_click)
        self.canvas.bind("<Motion>", self._on_motion)
        self.canvas.bind("<Leave>", self._on_leave)
        self.canvas.bind("<Configure>", lambda _e: self._redraw())
        self.canvas.bind("<MouseWheel>", self._on_mousewheel)
        self.canvas.bind("<Button-4>", lambda _e: self.canvas.yview_scroll(-3, "units"))
        self.canvas.bind("<Button-5>", lambda _e: self.canvas.yview_scroll(3, "units"))

    def _on_vscroll(self, *args) -> None:
        self.canvas.yview(*args)

    def _on_hscroll(self, *args) -> None:
        self.canvas.xview(*args)
        self.header_canvas.xview(*args)

    def _sync_hscroll(self, first: str, last: str) -> None:
        self.hbar.set(first, last)
        self.header_canvas.xview_moveto(float(first))

    def _on_mousewheel(self, event: tk.Event) -> None:
        delta = -1 if event.delta > 0 else 1
        self.canvas.yview_scroll(delta * 3, "units")

    def _compute_widths(self) -> List[int]:
        base = [w for _, _, w in self.COLUMNS]
        total_base = sum(base)
        avail = max(self.canvas.winfo_width(), total_base)
        if avail > total_base:
            extra = avail - total_base
            base[-1] += extra  # expande última coluna (Portas / Serviços)
        return base

    def _get_font(self, font_spec: Tuple) -> tkfont.Font:
        f = self._font_cache.get(font_spec)
        if f is None:
            family = font_spec[0]
            size = font_spec[1]
            weight = font_spec[2] if len(font_spec) > 2 else "normal"
            f = tkfont.Font(family=family, size=size, weight=weight)
            self._font_cache[font_spec] = f
        return f

    def _fit_text(self, text: str, max_px: int, font_spec: Tuple) -> str:
        if not text or max_px <= 12:
            return ""
        f = self._get_font(font_spec)
        if f.measure(text) <= max_px:
            return text
        ellipsis = "…"
        lo, hi = 0, len(text)
        best = ellipsis
        while lo <= hi:
            mid = (lo + hi) // 2
            cand = text[:mid] + ellipsis
            if f.measure(cand) <= max_px:
                best = cand
                lo = mid + 1
            else:
                hi = mid - 1
        return best

    def set_rows(self, rows: List[Dict[str, str]], sort_key: str, sort_asc: bool) -> None:
        self.rows = rows
        self.sort_key = sort_key
        self.sort_asc = sort_asc
        self._redraw()

    def _redraw(self) -> None:
        self.col_widths = self._compute_widths()
        total_w = sum(self.col_widths)
        total_h = max(len(self.rows) * self.ROW_H, 1)

        # Cabeçalho
        self.header_canvas.delete("all")
        self.header_canvas.configure(scrollregion=(0, 0, total_w, self.HEADER_H))
        self.header_canvas.create_rectangle(0, 0, total_w, self.HEADER_H, fill=BG_HEADER, outline="")
        x = 0
        for (key, title, _), w in zip(self.COLUMNS, self.col_widths):
            arrow = ""
            if key == self.sort_key:
                arrow = " ▲" if self.sort_asc else " ▼"
            self.header_canvas.create_text(
                x + 9,
                self.HEADER_H // 2,
                text=f"{title}{arrow}",
                anchor="w",
                fill=TXT_BODY if key != self.sort_key else TXT_PRIMARY,
                font=("Segoe UI", 9, "bold"),
            )
            # Linha vertical entre cabeçalhos
            self.header_canvas.create_line(x + w, 0, x + w, self.HEADER_H, fill=BORDER_SUBTLE)
            x += w
        self.header_canvas.create_line(0, self.HEADER_H - 1, total_w, self.HEADER_H - 1, fill=BORDER_INPUT)

        # Corpo
        self.canvas.delete("all")
        self.canvas.configure(scrollregion=(0, 0, total_w, total_h))

        if not self.rows:
            self.canvas.create_text(
                max(total_w // 2, 200),
                60,
                text="Nenhum endereço encontrado.",
                fill=TXT_DIM,
                font=("Segoe UI", 10),
            )
            return

        for idx, row in enumerate(self.rows):
            y1 = idx * self.ROW_H
            y2 = y1 + self.ROW_H
            is_sel = row["ip"] == self.selected_ip
            is_used = row["status"] == "USED"

            if is_sel:
                bg = BG_SELECTED
            elif idx == self.hover_idx:
                bg = BG_ROW_HOVER
            else:
                bg = BG_TABLE if idx % 2 == 0 else BG_ROW_ALT

            self.canvas.create_rectangle(0, y1, total_w, y2, fill=bg, outline="")

            values = [
                row["ip"],
                "Usado" if is_used else "Livre",
                row["hostname"],
                row["mac"],
                row["vendor"],
                row["ports"],
            ]
            x = 0
            for c_idx, (val, w) in enumerate(zip(values, self.col_widths)):
                if c_idx == 1:
                    if is_used:
                        color = CLR_ROSE_SEL if is_sel else CLR_ROSE_TXT
                    else:
                        color = CLR_EMERALD_TXT if is_sel else CLR_EMERALD
                    font_spec = ("Segoe UI", 9, "bold")
                elif c_idx == 0:
                    if is_used:
                        color = CLR_ROSE_SEL if is_sel else CLR_ROSE_TXT
                    else:
                        color = CLR_EMERALD_TXT if is_sel else CLR_EMERALD
                    font_spec = ("Consolas", 9, "bold")
                elif c_idx in (3, 5):
                    color = TXT_PRIMARY if (is_sel and is_used) else (TXT_BODY if is_used else TXT_FREE)
                    font_spec = ("Consolas", 9)
                else:
                    color = TXT_PRIMARY if (is_sel and is_used) else (TXT_BODY if is_used else TXT_FREE)
                    font_spec = ("Segoe UI", 9)

                # Trunca apenas se ultrapassar a largura real em pixels da célula
                shown = self._fit_text(val, w - 16, font_spec)
                self.canvas.create_text(
                    x + 9,
                    (y1 + y2) // 2,
                    text=shown,
                    anchor="w",
                    fill=color,
                    font=font_spec,
                )
                # Linha vertical separando cada célula/coluna
                self.canvas.create_line(x + w, y1, x + w, y2, fill=BORDER_SUBTLE)
                x += w

            # Linha horizontal separando cada linha
            self.canvas.create_line(0, y2 - 1, total_w, y2 - 1, fill=BORDER_SUBTLE)

    def _row_at_event(self, event: tk.Event) -> Optional[int]:
        y = self.canvas.canvasy(event.y)
        idx = int(y // self.ROW_H)
        if 0 <= idx < len(self.rows):
            return idx
        return None

    def _on_header_click(self, event: tk.Event) -> None:
        click_x = self.header_canvas.canvasx(event.x)
        x = 0
        for (key, _, _), w in zip(self.COLUMNS, self.col_widths):
            if x <= click_x < x + w:
                self.on_sort(key)
                return
            x += w

    def _on_body_click(self, event: tk.Event) -> None:
        idx = self._row_at_event(event)
        if idx is None:
            return
        self.selected_ip = self.rows[idx]["ip"]
        self._redraw()
        self.on_select(self.rows[idx])

    def _on_body_double_click(self, event: tk.Event) -> None:
        idx = self._row_at_event(event)
        if idx is None:
            return
        self.selected_ip = self.rows[idx]["ip"]
        self._redraw()
        self.on_double_click(self.rows[idx])

    def _on_body_right_click(self, event: tk.Event) -> None:
        idx = self._row_at_event(event)
        if idx is None:
            return
        self.selected_ip = self.rows[idx]["ip"]
        self._redraw()
        self.on_select(self.rows[idx])
        self.on_right_click(event, self.rows[idx])

    def _on_motion(self, event: tk.Event) -> None:
        idx = self._row_at_event(event)
        if idx != self.hover_idx:
            self.hover_idx = idx
            self._redraw()

    def _on_leave(self, _event: tk.Event) -> None:
        if self.hover_idx is not None:
            self.hover_idx = None
            self._redraw()

    def get_selected(self) -> Optional[Dict[str, str]]:
        if not self.selected_ip:
            return None
        return next((r for r in self.rows if r["ip"] == self.selected_ip), None)


class MScannerApp:
    def __init__(self) -> None:
        if HAS_CTK:
            ctk.set_appearance_mode("dark")
            ctk.set_default_color_theme("dark-blue")
            self.root = ctk.CTk()
            self.root.configure(fg_color=BG_ROOT)
        else:
            self.root = tk.Tk()
            self.root.configure(bg=BG_ROOT)

        if os.name == "nt":
            try:
                import ctypes
                ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("MScannerIP.App")
            except Exception:
                pass

        self.version = load_version()
        self.root.title(f"{APP_NAME} v{self.version}")
        self.root.geometry("1480x800")
        self.root.minsize(1160, 640)
        self._last_panel_w = 0
        self._window_icon_ref = None
        self._header_logo_ref = None
        self._apply_window_icon()

        self.oui_db = load_oui_database()
        self.history: List[Dict] = self._load_history()
        self.detected = detect_primary_network()
        self.current_prefix = self.detected["prefix"]
        self.results: List[Dict[str, str]] = []
        self._scan_row_map: Dict[str, Dict[str, str]] = {}
        self._last_filter_counts: Tuple[int, int, int] = (-1, -1, -1)
        self._last_live_status: str = ""
        self._pwd_overlay: Optional[tk.Frame] = None
        self._pwd_done_var: Optional[tk.BooleanVar] = None
        self.filter_mode = "all"
        self.sort_key = "ip"
        self.sort_asc = True
        self.active_tab = "scanner"
        self.stop_event = threading.Event()
        self.ui_queue: queue.Queue = queue.Queue()
        self.is_scanning = False

        # Estado do Ping CMD embutido no painel direito
        self.selected_row: Optional[Dict[str, str]] = None
        self.ping_proc: Optional[subprocess.Popen] = None
        self.ping_stop_event = threading.Event()
        self.ping_active_ip: Optional[str] = None
        self.ping_stats: Dict[str, float] = {"sent": 0, "received": 0, "total_ms": 0.0}

        self.root.protocol("WM_DELETE_WINDOW", self._on_close)
        self._build_ui()
        self._maximize_window()
        # Reforça maximização após inicialização do CustomTkinter no Windows
        self.root.after(80, self._maximize_window)
        self._process_queue()

    def _maximize_window(self) -> None:
        try:
            if os.name == "nt":
                self.root.state("zoomed")
            else:
                self.root.attributes("-zoomed", True)
        except Exception:
            try:
                w = self.root.winfo_screenwidth()
                h = self.root.winfo_screenheight()
                self.root.geometry(f"{w}x{h}+0+0")
            except Exception:
                pass

    def _on_close(self) -> None:
        self.stop_event.set()
        self._stop_embedded_ping(wait=True)
        if self._pwd_done_var is not None:
            try:
                self._pwd_done_var.set(False)
            except Exception:
                pass
        self._window_icon_ref = None
        self._header_logo_ref = None
        try:
            self.root.quit()
            self.root.destroy()
        except Exception:
            pass

    def _apply_window_icon(self) -> None:
        ico_path = resource_path(ICON_ICO_NAME)
        png_path = resource_path(ICON_PNG_NAME)
        if os.name == "nt" and ico_path.exists():
            try:
                self.root.iconbitmap(str(ico_path))
            except Exception:
                pass
        if png_path.exists():
            try:
                if HAS_PIL:
                    with Image.open(png_path) as raw_img:
                        img = raw_img.convert("RGBA").copy()
                    self._window_icon_ref = ImageTk.PhotoImage(img)
                else:
                    self._window_icon_ref = tk.PhotoImage(file=str(png_path))
                self.root.iconphoto(True, self._window_icon_ref)
            except Exception:
                pass

    def _load_history(self) -> List[Dict]:
        if HISTORY_FILE.exists():
            try:
                data = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    return data
            except Exception:
                pass
        return []

    def _save_history(self) -> None:
        try:
            HISTORY_FILE.write_text(
                json.dumps(self.history[:25], ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass

    def _mk_btn(
        self,
        parent,
        text: str,
        command,
        fg: str,
        hover: str,
        text_color: str,
        border: str = "",
        height: int = 32,
        width: int = 0,
        font_weight: str = "bold",
    ):
        if HAS_CTK:
            kw = dict(
                master=parent,
                text=text,
                command=command,
                fg_color=fg,
                hover_color=hover,
                text_color=text_color,
                corner_radius=6,
                height=height,
                font=ctk.CTkFont(family="Segoe UI", size=12, weight=font_weight),
                cursor="hand2",
            )
            if width > 0:
                kw["width"] = width
            if border:
                kw["border_width"] = 1
                kw["border_color"] = border
            return ctk.CTkButton(**kw)
        return tk.Button(
            parent,
            text=text,
            command=command,
            bg=fg,
            fg=text_color,
            activebackground=hover,
            activeforeground=text_color,
            relief="flat",
            font=("Segoe UI", 9, font_weight),
            padx=12,
            pady=5,
            cursor="hand2",
        )

    def _build_ui(self) -> None:
        # ============================
        # TOP BAR (idêntica ao Studio)
        # ============================
        topbar = tk.Frame(self.root, bg=BG_BAR, height=56, padx=20)
        topbar.pack(fill="x", side="top")
        topbar.pack_propagate(False)

        # Zona 1: Ícone + Nome
        brand_frame = tk.Frame(topbar, bg=BG_BAR)
        brand_frame.pack(side="left", fill="y")

        png_path = resource_path(ICON_PNG_NAME)
        if png_path.exists() and HAS_PIL:
            try:
                with Image.open(png_path) as raw_logo:
                    logo_img = raw_logo.convert("RGBA").resize((28, 28), Image.Resampling.LANCZOS)
                self._header_logo_ref = ImageTk.PhotoImage(logo_img)
                logo_lbl = tk.Label(brand_frame, image=self._header_logo_ref, bg=BG_BAR)
                logo_lbl.pack(side="left", padx=(0, 10), pady=14)
            except Exception:
                pass

        brand_text = tk.Frame(brand_frame, bg=BG_BAR)
        brand_text.pack(side="left", pady=8)

        tk.Label(
            brand_text,
            text=APP_NAME,
            font=("Segoe UI", 12, "bold"),
            fg=TXT_PRIMARY,
            bg=BG_BAR,
            anchor="w",
        ).pack(anchor="w")

        tk.Label(
            brand_text,
            text=APP_AUTHOR,
            font=("Segoe UI", 8),
            fg=TXT_MUTED,
            bg=BG_BAR,
            anchor="w",
        ).pack(anchor="w")

        # Zona 2: Abas centrais com linha emerald embaixo da ativa
        nav_frame = tk.Frame(topbar, bg=BG_BAR)
        nav_frame.place(relx=0.5, rely=0.5, anchor="center", height=56)

        self.tab_widgets: Dict[str, Tuple[tk.Label, tk.Frame]] = {}
        for tab_id, label in [("scanner", "Scanner"), ("history", "Histórico")]:
            holder = tk.Frame(nav_frame, bg=BG_BAR)
            holder.pack(side="left", padx=14, fill="y")
            lbl = tk.Label(
                holder,
                text=label,
                font=("Segoe UI", 10, "bold" if tab_id == "scanner" else "normal"),
                fg=TXT_PRIMARY if tab_id == "scanner" else TXT_MUTED,
                bg=BG_BAR,
                cursor="hand2",
            )
            lbl.pack(expand=True, pady=(4, 0))
            underline = tk.Frame(holder, bg=CLR_EMERALD if tab_id == "scanner" else BG_BAR, height=2)
            underline.pack(fill="x", side="bottom")
            lbl.bind("<Button-1>", lambda _e, t=tab_id: self._switch_tab(t))
            self.tab_widgets[tab_id] = (lbl, underline)

        # Zona 3: Botão Atualizar ZIP (Sky-600 arredondado)
        right_zone = tk.Frame(topbar, bg=BG_BAR)
        right_zone.pack(side="right", fill="y")
        btn_update = self._mk_btn(
            right_zone,
            text="Atualizar ZIP",
            command=self.open_zip_updater,
            fg=CLR_SKY,
            hover=CLR_SKY_H,
            text_color="#ffffff",
            height=32,
        )
        btn_update.pack(side="right", pady=12)

        # Hairline inferior do TopBar
        tk.Frame(self.root, bg=BORDER_SUBTLE, height=1).pack(fill="x")

        # Container das views
        self.view_scanner = tk.Frame(self.root, bg=BG_ROOT)
        self.view_history = tk.Frame(self.root, bg=BG_ROOT)
        self.view_scanner.pack(fill="both", expand=True)

        self._build_scanner_view()
        self._build_history_view()

    def _switch_tab(self, tab_id: str) -> None:
        self.active_tab = tab_id
        for tid, (lbl, underline) in self.tab_widgets.items():
            active = tid == tab_id
            lbl.config(
                fg=TXT_PRIMARY if active else TXT_MUTED,
                font=("Segoe UI", 10, "bold" if active else "normal"),
            )
            underline.config(bg=CLR_EMERALD if active else BG_BAR)

        if tab_id == "scanner":
            self.view_history.pack_forget()
            self.view_scanner.pack(fill="both", expand=True)
        else:
            self.view_scanner.pack_forget()
            self._refresh_history_view()
            self.view_history.pack(fill="both", expand=True)

    def _build_scanner_view(self) -> None:
        # Barra de controle (somente Faixa de IP auto-detectada + barramento)
        toolbar = tk.Frame(self.view_scanner, bg=BG_TOOLBAR, padx=20, pady=12)
        toolbar.pack(fill="x")

        row1 = tk.Frame(toolbar, bg=BG_TOOLBAR)
        row1.pack(fill="x")

        range_box = tk.Frame(row1, bg=BG_TOOLBAR)
        range_box.pack(side="left", fill="x", expand=True)

        self.range_label = tk.Label(
            range_box,
            text=f"Faixa de IP  {self.current_prefix}",
            bg=BG_TOOLBAR,
            fg=TXT_MUTED,
            font=("Segoe UI", 9),
        )
        self.range_label.pack(anchor="w", pady=(0, 4))

        self.range_var = tk.StringVar(value=self.detected["range"])
        if HAS_CTK:
            self.range_entry = ctk.CTkEntry(
                range_box,
                textvariable=self.range_var,
                fg_color=BG_ROOT,
                border_color=BORDER_INPUT,
                border_width=1,
                text_color=TXT_PRIMARY,
                corner_radius=6,
                height=34,
                font=ctk.CTkFont(family="Consolas", size=12),
            )
            self.range_entry.pack(fill="x", padx=(0, 12))
            self.range_entry.bind("<Return>", lambda _e: self.start_scan())
        else:
            self.range_entry = tk.Entry(
                range_box,
                textvariable=self.range_var,
                bg=BG_ROOT,
                fg=TXT_PRIMARY,
                insertbackground=CLR_SKY_H,
                relief="flat",
                font=("Consolas", 11),
            )
            self.range_entry.pack(fill="x", ipady=5, padx=(0, 12))
            self.range_entry.bind("<Return>", lambda _e: self.start_scan())

        btn_group = tk.Frame(row1, bg=BG_TOOLBAR)
        btn_group.pack(side="right", anchor="s")

        self.btn_scan = self._mk_btn(
            btn_group,
            text="Verificar",
            command=self.start_scan,
            fg=CLR_EMERALD,
            hover=CLR_EMERALD_H,
            text_color=CLR_DARK_TXT,
            height=34,
            width=96,
        )
        self.btn_scan.pack(side="left", padx=(0, 8))

        self.btn_stop = self._mk_btn(
            btn_group,
            text="Parar",
            command=self.stop_scan,
            fg=CLR_ROSE,
            hover=CLR_ROSE_H,
            text_color="#ffffff",
            height=34,
            width=76,
        )
        if HAS_CTK:
            self.btn_stop.configure(state="disabled")
        else:
            self.btn_stop.config(state="disabled")
        self.btn_stop.pack(side="left", padx=(0, 8))

        btn_detect = self._mk_btn(
            btn_group,
            text="Detectar Rede",
            command=self.redetect_network,
            fg=BG_TOOLBAR,
            hover=CLR_SLATE_BTN,
            text_color=TXT_BODY,
            border=BORDER_INPUT,
            height=34,
            font_weight="normal",
        )
        btn_detect.pack(side="left")

        # Segunda linha: Filtro fixo sem piscar + Portas + Status
        row2 = tk.Frame(toolbar, bg=BG_TOOLBAR)
        row2.pack(fill="x", pady=(10, 0))

        self.filter_btns: Dict[str, object] = {}
        if HAS_CTK:
            filter_bar = ctk.CTkFrame(
                row2,
                fg_color=BG_ROOT,
                border_color=BORDER_SUBTLE,
                border_width=1,
                corner_radius=6,
            )
            filter_bar.pack(side="left")
            for mode, label, w in [("all", "Todos (0)", 96), ("used", "Usados (0)", 98), ("free", "Livres (0)", 96)]:
                active = mode == self.filter_mode
                btn = ctk.CTkButton(
                    filter_bar,
                    text=label,
                    width=w,
                    height=26,
                    corner_radius=5,
                    border_width=0,
                    fg_color=CLR_SLATE_BTN if active else "transparent",
                    hover_color=CLR_SLATE_H if active else "#111827",
                    text_color="#ffffff" if active else TXT_MUTED,
                    font=ctk.CTkFont(family="Segoe UI", size=11, weight="bold"),
                    command=lambda m=mode: self._set_filter(m),
                )
                btn.pack(side="left", padx=2, pady=2)
                self.filter_btns[mode] = btn
        else:
            filter_holder = tk.Frame(row2, bg=BG_ROOT, bd=1, relief="solid", padx=2, pady=2)
            filter_holder.pack(side="left")
            for mode, label in [("all", "Todos (0)"), ("used", "Usados (0)"), ("free", "Livres (0)")]:
                active = mode == self.filter_mode
                btn = tk.Button(
                    filter_holder,
                    text=label,
                    width=11,
                    relief="flat",
                    bd=0,
                    cursor="hand2",
                    bg=CLR_SLATE_BTN if active else BG_ROOT,
                    fg="#ffffff" if active else TXT_MUTED,
                    activebackground=CLR_SLATE_H,
                    activeforeground="#ffffff",
                    font=("Segoe UI", 9, "bold"),
                    command=lambda m=mode: self._set_filter(m),
                )
                btn.pack(side="left", padx=1)
                self.filter_btns[mode] = btn

        # Checkbox Portas antes do texto de status para nunca pular ou piscar
        self.port_scan_var = tk.BooleanVar(value=True)
        if HAS_CTK:
            ctk.CTkCheckBox(
                row2,
                text="Portas",
                variable=self.port_scan_var,
                checkbox_width=16,
                checkbox_height=16,
                corner_radius=4,
                fg_color=CLR_EMERALD,
                hover_color=CLR_EMERALD_H,
                border_color=BORDER_INPUT,
                text_color=TXT_MUTED,
                font=ctk.CTkFont(family="Segoe UI", size=11),
            ).pack(side="left", padx=(14, 0))
        else:
            tk.Checkbutton(
                row2,
                text="Portas",
                variable=self.port_scan_var,
                bg=BG_TOOLBAR,
                fg=TXT_MUTED,
                selectcolor=BG_ROOT,
                activebackground=BG_TOOLBAR,
                activeforeground=TXT_PRIMARY,
                font=("Segoe UI", 9),
            ).pack(side="left", padx=(14, 0))

        self.status_lbl = tk.Label(
            row2,
            text=f"Pronto · Seu IP {self.detected['local_ip']} · v{self.version}",
            bg=BG_TOOLBAR,
            fg=TXT_MUTED,
            font=("Segoe UI", 9),
            anchor="w",
        )
        self.status_lbl.pack(side="left", padx=(14, 0), fill="x", expand=True)

        # Barra de progresso fina (3px, idêntica ao Studio)
        if HAS_CTK:
            self.progress = ctk.CTkProgressBar(
                self.view_scanner,
                height=3,
                corner_radius=0,
                fg_color="#0f172a",
                progress_color=CLR_EMERALD,
            )
            self.progress.set(0)
            self.progress.pack(fill="x")
        else:
            self.progress = ttk.Progressbar(self.view_scanner, orient="horizontal", mode="determinate")
            self.progress.pack(fill="x")

        # Área principal dividida: tabela compacta à esquerda + painel de ações & Ping CMD à direita
        content_row = tk.Frame(self.view_scanner, bg=BG_ROOT)
        content_row.pack(fill="both", expand=True)

        self.grid = CompactGridTable(
            content_row,
            on_select=self._on_row_selected,
            on_double_click=lambda _r: self.open_web("http"),
            on_sort=self.sort_by,
            on_right_click=self._show_context_menu,
        )
        self.grid.pack(side="left", fill="both", expand=True)

        # Divisória vertical 1px
        tk.Frame(content_row, bg=BORDER_SUBTLE, width=1).pack(side="left", fill="y")

        # Painel direito fixo (botões de ação + Ping CMD direto no sistema)
        self._build_side_panel(content_row)
        content_row.bind("<Configure>", self._on_content_resize)

        # Menu de contexto
        self.ctx_menu = tk.Menu(self.root, tearoff=0, bg=CLR_SLATE_BTN, fg=TXT_PRIMARY, activebackground=CLR_SKY)
        self.ctx_menu.add_command(label="Abrir na Web (HTTP)", command=lambda: self.open_web("http"))
        self.ctx_menu.add_command(label="Abrir na Web (HTTPS)", command=lambda: self.open_web("https"))
        self.ctx_menu.add_command(label="Pingar IP no Painel", command=self.ping_in_cmd)
        self.ctx_menu.add_separator()
        self.ctx_menu.add_command(label="Copiar IP", command=self.copy_ip)
        self.ctx_menu.add_command(label="Copiar MAC", command=self.copy_mac)
        self.ctx_menu.add_command(label="Copiar Linha Completa", command=self.copy_row)
        self.ctx_menu.add_separator()
        self.ctx_menu.add_command(label="Conexão Remota", command=self.open_rdp)

    def _on_content_resize(self, event: tk.Event) -> None:
        total_w = event.width
        if total_w < 800:
            return
        # Mantém ~37% da janela para o painel de ações/Ping (entre 440px e 720px),
        # sem espremer as colunas principais da tabela.
        desired = max(440, min(720, int(total_w * 0.37)))
        if abs(desired - self._last_panel_w) > 4:
            self._last_panel_w = desired
            self.side_panel.config(width=desired)
            self.sp_title_lbl.config(wraplength=max(360, desired - 40))

    def _build_side_panel(self, parent: tk.Misc) -> None:
        panel = tk.Frame(parent, bg=BG_BAR, width=540)
        panel.pack(side="right", fill="y")
        panel.pack_propagate(False)
        self.side_panel = panel
        self._last_panel_w = 540

        # Cabeçalho do dispositivo selecionado
        header = tk.Frame(panel, bg=BG_BAR, padx=16, pady=14)
        header.pack(fill="x")

        self.sp_title_lbl = tk.Label(
            header,
            text="Selecione um IP",
            font=("Segoe UI", 13, "bold"),
            fg=TXT_PRIMARY,
            bg=BG_BAR,
            anchor="w",
            justify="left",
            wraplength=500,
        )
        self.sp_title_lbl.pack(fill="x")

        self.sp_sub_lbl = tk.Label(
            header,
            text="Clique em uma linha da tabela para acessar e pingar",
            font=("Consolas", 9),
            fg=TXT_DIM,
            bg=BG_BAR,
            anchor="w",
        )
        self.sp_sub_lbl.pack(fill="x", pady=(3, 0))

        self.sp_mac_lbl = tk.Label(
            header,
            text="",
            font=("Consolas", 9),
            fg=TXT_MUTED,
            bg=BG_BAR,
            anchor="w",
        )
        self.sp_mac_lbl.pack(fill="x", pady=(2, 0))

        tk.Frame(panel, bg=BORDER_SUBTLE, height=1).pack(fill="x")

        body = tk.Frame(panel, bg=BG_BAR, padx=14, pady=12)
        body.pack(fill="both", expand=True)

        # Card 1: Acessar via Navegador + Copiar IP / MAC
        web_card = tk.Frame(
            body,
            bg=BG_ROOT,
            highlightthickness=1,
            highlightbackground=BORDER_SUBTLE,
            padx=12,
            pady=10,
        )
        web_card.pack(fill="x")

        tk.Label(
            web_card,
            text="Acessar via Navegador",
            font=("Segoe UI", 9, "bold"),
            fg=CLR_SKY_H,
            bg=BG_ROOT,
            anchor="w",
        ).pack(fill="x", pady=(0, 8))

        web_btns = tk.Frame(web_card, bg=BG_ROOT)
        web_btns.pack(fill="x")
        web_btns.columnconfigure(0, weight=1, uniform="wb")
        web_btns.columnconfigure(1, weight=1, uniform="wb")

        self._mk_btn(
            web_btns, "Acessar HTTP", lambda: self.open_web("http"),
            fg=CLR_SKY, hover=CLR_SKY_H, text_color="#ffffff", height=33
        ).grid(row=0, column=0, sticky="ew", padx=(0, 5))

        self._mk_btn(
            web_btns, "Acessar HTTPS", lambda: self.open_web("https"),
            fg=BG_ROOT, hover=CLR_SLATE_BTN, text_color=TXT_PRIMARY, border=BORDER_INPUT, height=33
        ).grid(row=0, column=1, sticky="ew", padx=(5, 0))

        copy_btns = tk.Frame(web_card, bg=BG_ROOT)
        copy_btns.pack(fill="x", pady=(8, 0))
        copy_btns.columnconfigure(0, weight=1, uniform="cb")
        copy_btns.columnconfigure(1, weight=1, uniform="cb")

        self._mk_btn(
            copy_btns, "Copiar IP", self.copy_ip,
            fg=CLR_EMERALD, hover=CLR_EMERALD_H, text_color=CLR_DARK_TXT, height=32
        ).grid(row=0, column=0, sticky="ew", padx=(0, 5))

        self._mk_btn(
            copy_btns, "Copiar MAC", self.copy_mac,
            fg=BG_ROOT, hover=CLR_SLATE_BTN, text_color=TXT_BODY, border=BORDER_INPUT, height=32, font_weight="normal"
        ).grid(row=0, column=1, sticky="ew", padx=(5, 0))

        rdp_row = tk.Frame(web_card, bg=BG_ROOT)
        rdp_row.pack(fill="x", pady=(8, 0))
        self._mk_btn(
            rdp_row, "Conexão Remota", self.open_rdp,
            fg=CLR_SLATE_BTN, hover=CLR_SLATE_H, text_color=TXT_PRIMARY, border=BORDER_INPUT, height=32
        ).pack(fill="x")

        # Card 2: Ping Direto no Sistema (CMD embutido igual ao Studio)
        ping_card = tk.Frame(
            body,
            bg=BG_ROOT,
            highlightthickness=1,
            highlightbackground=BORDER_SUBTLE,
            padx=12,
            pady=10,
        )
        ping_card.pack(fill="both", expand=True, pady=(12, 0))

        phead = tk.Frame(ping_card, bg=BG_ROOT)
        phead.pack(fill="x", pady=(0, 8))
        tk.Label(
            phead,
            text="Ping Direto no Sistema",
            font=("Segoe UI", 9, "bold"),
            fg=CLR_EMERALD_TXT,
            bg=BG_ROOT,
        ).pack(side="left")

        self.sp_ping_ip_lbl = tk.Label(
            phead,
            text="IP: —",
            font=("Consolas", 9),
            fg=TXT_MUTED,
            bg=BG_ROOT,
        )
        self.sp_ping_ip_lbl.pack(side="right")

        pctrl = tk.Frame(ping_card, bg=BG_ROOT)
        pctrl.pack(fill="x", pady=(0, 10))

        self.sp_ping_btn = self._mk_btn(
            pctrl, "Iniciar Ping", self._toggle_embedded_ping,
            fg=CLR_EMERALD, hover=CLR_EMERALD_H, text_color=CLR_DARK_TXT, height=32, width=116
        )
        self.sp_ping_btn.pack(side="left", padx=(0, 6))

        self._mk_btn(
            pctrl, "Limpar", self._clear_embedded_ping,
            fg=CLR_SLATE_BTN, hover=CLR_SLATE_H, text_color=TXT_BODY, border=BORDER_INPUT, height=32, width=74, font_weight="normal"
        ).pack(side="left")

        self.sp_ping_status_lbl = tk.Label(
            pctrl,
            text="Pronto",
            font=("Segoe UI", 9, "bold"),
            fg=TXT_DIM,
            bg=BG_ROOT,
        )
        self.sp_ping_status_lbl.pack(side="right")

        # Barra de 4 estatísticas (Enviados | Recebidos | Perda | Média)
        stats_box = tk.Frame(
            ping_card,
            bg=BG_TOOLBAR,
            highlightthickness=1,
            highlightbackground=BORDER_SUBTLE,
            pady=7,
        )
        stats_box.pack(fill="x", pady=(0, 10))
        for i in range(4):
            stats_box.columnconfigure(i, weight=1, uniform="st")

        def _make_stat(col: int, title: str, fg_val: str) -> tk.Label:
            tk.Label(stats_box, text=title, font=("Segoe UI", 8), fg=TXT_MUTED, bg=BG_TOOLBAR).grid(row=0, column=col)
            lbl = tk.Label(stats_box, text="0" if col < 2 else ("0%" if col == 2 else "—"), font=("Consolas", 10, "bold"), fg=fg_val, bg=BG_TOOLBAR)
            lbl.grid(row=1, column=col, pady=(2, 0))
            return lbl

        self.stat_sent_lbl = _make_stat(0, "Enviados", TXT_PRIMARY)
        self.stat_recv_lbl = _make_stat(1, "Recebidos", CLR_EMERALD_TXT)
        self.stat_loss_lbl = _make_stat(2, "Perda", TXT_PRIMARY)
        self.stat_avg_lbl = _make_stat(3, "Média", CLR_SKY_H)

        # Console escuro do CMD embutido
        term_wrap = tk.Frame(
            ping_card,
            bg="#070b14",
            highlightthickness=1,
            highlightbackground=BORDER_SUBTLE,
        )
        term_wrap.pack(fill="both", expand=True)

        term_scroll = ttk.Scrollbar(term_wrap, orient="vertical")
        self.ping_text = tk.Text(
            term_wrap,
            bg="#070b14",
            fg=TXT_BODY,
            insertbackground=CLR_EMERALD,
            relief="flat",
            font=("Consolas", 9),
            wrap="word",
            padx=8,
            pady=8,
            state="disabled",
            yscrollcommand=term_scroll.set,
        )
        term_scroll.config(command=self.ping_text.yview)
        term_scroll.pack(side="right", fill="y")
        self.ping_text.pack(side="left", fill="both", expand=True)

        self.ping_text.tag_configure("ts", foreground=TXT_DIM)
        self.ping_text.tag_configure("ok", foreground=CLR_EMERALD_TXT)
        self.ping_text.tag_configure("warn", foreground="#fbbf24")
        self.ping_text.tag_configure("err", foreground="#f87171")
        self.ping_text.tag_configure("info", foreground=TXT_MUTED)
        self._append_ping_line("Selecione um IP e clique em Iniciar Ping.", "info", timestamp=False)

    def _build_history_view(self) -> None:
        wrapper = tk.Frame(self.view_history, bg=BG_ROOT, padx=24, pady=20)
        wrapper.pack(fill="both", expand=True)

        head = tk.Frame(wrapper, bg=BG_ROOT)
        head.pack(fill="x", pady=(0, 12))
        tk.Label(
            head,
            text="Histórico de varreduras",
            font=("Segoe UI", 14, "bold"),
            fg=TXT_PRIMARY,
            bg=BG_ROOT,
        ).pack(side="left")

        self._mk_btn(
            head, "Limpar histórico", self._clear_history,
            fg=BG_ROOT, hover="#3f1d27", text_color="#fda4af", border="#7f1d1d", height=30, font_weight="normal"
        ).pack(side="right")

        self.hist_list = tk.Listbox(
            wrapper,
            bg=BG_BAR,
            fg=TXT_BODY,
            selectbackground=BG_SELECTED,
            selectforeground=TXT_PRIMARY,
            relief="flat",
            highlightthickness=1,
            highlightbackground=BORDER_SUBTLE,
            font=("Consolas", 10),
        )
        self.hist_list.pack(fill="both", expand=True)
        self.hist_list.bind("<Double-1>", self._load_selected_history)

    def _refresh_history_view(self) -> None:
        self.hist_list.delete(0, "end")
        if not self.history:
            self.hist_list.insert("end", "Nenhuma varredura registrada ainda.")
            return
        for entry in self.history:
            self.hist_list.insert(
                "end",
                f"  {entry['timestamp']}  |  {entry['range']}  |  {entry['used']} usados  ·  {entry['free']} livres",
            )

    def _load_selected_history(self, _event=None) -> None:
        sel = self.hist_list.curselection()
        if not sel or sel[0] >= len(self.history):
            return
        entry = self.history[sel[0]]
        self.results = entry.get("rows", [])
        self.range_var.set(entry.get("range", ""))
        self.status_lbl.config(text=f"Carregado do histórico ({entry['timestamp']})")
        self._update_filter_counts()
        self.refresh_table()
        self._switch_tab("scanner")

    def _clear_history(self) -> None:
        self.history = []
        self._save_history()
        self._refresh_history_view()

    def _set_filter(self, mode: str) -> None:
        self.filter_mode = mode
        for m, btn in self.filter_btns.items():
            active = m == mode
            if HAS_CTK:
                btn.configure(
                    fg_color=CLR_SLATE_BTN if active else "transparent",
                    hover_color=CLR_SLATE_H if active else "#111827",
                    text_color="#ffffff" if active else TXT_MUTED,
                )
            else:
                btn.config(
                    bg=CLR_SLATE_BTN if active else BG_ROOT,
                    fg="#ffffff" if active else TXT_MUTED,
                )
        self.refresh_table()

    def _update_filter_counts(self) -> None:
        total = len(self.results)
        used = sum(1 for r in self.results if r["status"] == "USED")
        free = total - used
        counts = (total, used, free)
        if counts == self._last_filter_counts:
            return
        self._last_filter_counts = counts
        labels = {
            "all": f"Todos ({total})",
            "used": f"Usados ({used})",
            "free": f"Livres ({free})",
        }
        for mode, text in labels.items():
            btn = self.filter_btns.get(mode)
            if btn is None:
                continue
            if HAS_CTK:
                btn.configure(text=text)
            else:
                btn.config(text=text)

    def _on_row_selected(self, row: Optional[Dict[str, str]]) -> None:
        prev_ip = self.selected_row["ip"] if self.selected_row else None
        self.selected_row = row
        if not row:
            self.sp_title_lbl.config(text="Selecione um IP")
            self.sp_sub_lbl.config(text="Clique em uma linha da tabela", fg=TXT_DIM)
            self.sp_mac_lbl.config(text="")
            self.sp_ping_ip_lbl.config(text="IP: —")
            return

        ip = row["ip"]
        is_used = row["status"] == "USED"
        title = row["hostname"] if row["hostname"] not in ("", "-") else (
            row["vendor"] if row["vendor"] not in ("", "-") else ip
        )
        self.sp_title_lbl.config(text=title)
        self.sp_sub_lbl.config(
            text=f"{ip}  ·  {'Usado' if is_used else 'Livre'}",
            fg=CLR_ROSE_TXT if is_used else CLR_EMERALD,
        )
        mac_parts = []
        if row["mac"] not in ("", "-"):
            mac_parts.append(f"MAC {row['mac']}")
        if row["vendor"] not in ("", "-"):
            mac_parts.append(row["vendor"])
        self.sp_mac_lbl.config(text=" · ".join(mac_parts) if mac_parts else "Sem MAC registrado")
        self.sp_ping_ip_lbl.config(text=f"IP: {ip}")

        if prev_ip and prev_ip != ip and self.ping_active_ip:
            self._stop_embedded_ping()
            self._clear_embedded_ping(reset_msg=f"Pronto para pingar {ip}.")

    def redetect_network(self) -> None:
        self.detected = detect_primary_network()
        self.current_prefix = self.detected["prefix"]
        self.range_var.set(self.detected["range"])
        self.range_label.config(text=f"Faixa de IP  {self.current_prefix}")
        self.status_lbl.config(
            text=f"Detectado: {self.detected['cidr']} · Seu IP {self.detected['local_ip']}"
        )

    def start_scan(self) -> None:
        if self.is_scanning:
            return
        try:
            ips, prefix = parse_ip_range(self.range_var.get())
        except Exception as exc:
            messagebox.showerror(APP_NAME, f"Faixa de IP inválida:\\n{exc}")
            return

        if len(ips) > 4096:
            proceed = messagebox.askyesno(
                APP_NAME,
                f"Esta faixa ({prefix}) contém {len(ips):,} endereços IP e pode demorar alguns minutos.\\nDeseja continuar mesmo assim?",
            )
            if not proceed:
                return

        self.current_prefix = prefix
        self.range_label.config(text=f"Faixa de IP  {prefix}")
        self.stop_event.clear()
        self.is_scanning = True
        self.results = []
        self._scan_row_map = {}
        self._update_filter_counts()
        self.refresh_table()

        if HAS_CTK:
            self.btn_scan.configure(state="disabled")
            self.btn_stop.configure(state="normal")
            self.progress.set(0)
        else:
            self.btn_scan.config(state="disabled")
            self.btn_stop.config(state="normal")
            self.progress.config(maximum=len(ips), value=0)

        self.status_lbl.config(text=f"Verificando 0 de {len(ips)} endereços...")
        threading.Thread(target=self._run_scan_worker, args=(ips, self.range_var.get()), daemon=True).start()

    def stop_scan(self) -> None:
        self.stop_event.set()
        self.status_lbl.config(text="Interrompendo varredura...")

    def _run_scan_worker(self, ips: List[str], range_text: str) -> None:
        do_ports = self.port_scan_var.get()
        done_count = 0
        used_count = 0
        total = len(ips)
        temp_results: List[Dict[str, str]] = []
        pending_rows: List[Dict[str, str]] = []
        last_flush = time.monotonic()
        workers = 80 if total > 512 else 48

        def probe(ip: str) -> Dict[str, str]:
            if self.stop_event.is_set():
                return {"ip": ip, "status": "FREE", "hostname": "-", "mac": "-", "vendor": "-", "ports": "-"}
            if not ping_ip(ip):
                return {"ip": ip, "status": "FREE", "hostname": "-", "mac": "-", "vendor": "-", "ports": "-"}
            mac = lookup_single_mac(ip)
            vendor = lookup_vendor(mac, self.oui_db) if mac != "-" else "-"
            hostname = resolve_hostname(ip)
            ports = scan_tcp_ports(ip) if do_ports else []
            return {
                "ip": ip,
                "status": "USED",
                "hostname": hostname,
                "mac": mac,
                "vendor": vendor,
                "ports": ", ".join(ports) if ports else "-",
            }

        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(probe, ip): ip for ip in ips}
            for fut in concurrent.futures.as_completed(futures):
                if self.stop_event.is_set():
                    break
                row = fut.result()
                temp_results.append(row)
                pending_rows.append(row)
                done_count += 1
                if row["status"] == "USED":
                    used_count += 1
                now = time.monotonic()
                if row["status"] == "USED" or (now - last_flush) >= 0.12 or done_count == total:
                    self.ui_queue.put(("rows", list(pending_rows), done_count, total, used_count))
                    pending_rows.clear()
                    last_flush = now

        if pending_rows:
            self.ui_queue.put(("rows", list(pending_rows), done_count, total, used_count))

        # Varredura final da tabela ARP para capturar dispositivos silenciosos sem ICMP
        arp_map = read_arp_table()
        for row in temp_results:
            ip = row["ip"]
            if row["status"] == "USED" or ip in arp_map:
                mac = arp_map.get(ip, row["mac"])
                if mac != "-":
                    row["status"] = "USED"
                    row["mac"] = mac
                    row["vendor"] = lookup_vendor(mac, self.oui_db)

        temp_results.sort(key=lambda r: tuple(int(p) for p in r["ip"].split(".")))
        self.ui_queue.put(("done", temp_results, self.stop_event.is_set(), range_text))

    def _process_queue(self) -> None:
        needs_live_refresh = False
        latest_progress: Optional[Tuple[int, int, int]] = None
        try:
            while True:
                msg = self.ui_queue.get_nowait()
                kind = msg[0]
                if kind == "rows":
                    _, batch, done, total, used_so_far = msg
                    for row in batch:
                        self._scan_row_map[row["ip"]] = row
                    latest_progress = (done, total, used_so_far)
                    needs_live_refresh = True
                elif kind == "progress":
                    _, done, total = msg
                    if HAS_CTK:
                        self.progress.set(done / max(total, 1))
                    else:
                        self.progress.config(value=done)
                    self.status_lbl.config(text=f"Verificando {done} de {total} endereços...")
                elif kind == "done":
                    _, rows, cancelled, range_text = msg
                    needs_live_refresh = False
                    latest_progress = None
                    self._scan_row_map = {r["ip"]: r for r in rows}
                    self.results = rows
                    self.is_scanning = False
                    if HAS_CTK:
                        self.btn_scan.configure(state="normal")
                        self.btn_stop.configure(state="disabled")
                        self.progress.set(1)
                    else:
                        self.btn_scan.config(state="normal")
                        self.btn_stop.config(state="disabled")
                    used = sum(1 for r in rows if r["status"] == "USED")
                    free = len(rows) - used
                    label = "Varredura interrompida" if cancelled else "Varredura concluída"
                    self.status_lbl.config(text=f"{label} · Seu IP {self.detected['local_ip']} · v{self.version}")
                    self._update_filter_counts()
                    self.refresh_table()

                    self.history.insert(0, {
                        "timestamp": datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
                        "range": range_text,
                        "used": used,
                        "free": free,
                        "rows": rows[:512],
                    })
                    self._save_history()
                elif kind == "ping_line":
                    _, text_line, tag, sample_ok, sample_ms, show_ts = msg
                    self._append_ping_line(text_line, tag, timestamp=show_ts)
                    if sample_ok is True:
                        self.ping_stats["sent"] += 1
                        self.ping_stats["received"] += 1
                        if sample_ms is not None:
                            self.ping_stats["total_ms"] += sample_ms
                            self.sp_ping_status_lbl.config(text=f"Online · {int(round(sample_ms))}ms", fg=CLR_EMERALD_TXT)
                        else:
                            self.sp_ping_status_lbl.config(text="Online", fg=CLR_EMERALD_TXT)
                        self._update_ping_stats()
                    elif sample_ok is False:
                        self.ping_stats["sent"] += 1
                        self.sp_ping_status_lbl.config(text="Sem resposta", fg="#fbbf24")
                        self._update_ping_stats()
                elif kind == "ping_done":
                    _, stopped_ip = msg
                    if self.ping_active_ip == stopped_ip or self.ping_active_ip is None:
                        self.ping_active_ip = None
                        self._set_ping_button_running(False)
        except queue.Empty:
            pass

        if needs_live_refresh and self.is_scanning:
            self.results = list(self._scan_row_map.values())
            if latest_progress is not None:
                done, total, used_so_far = latest_progress
                if HAS_CTK:
                    self.progress.set(done / max(total, 1))
                else:
                    self.progress.config(value=done)
                new_status = f"Verificando {done} de {total} · {used_so_far} usados encontrados..."
                if new_status != self._last_live_status:
                    self._last_live_status = new_status
                    self.status_lbl.config(text=new_status)
            self._update_filter_counts()
            self.refresh_table()

        self.root.after(70, self._process_queue)

    def _set_ping_button_running(self, running: bool) -> None:
        if HAS_CTK:
            if running:
                self.sp_ping_btn.configure(text="Parar Ping", fg_color=CLR_ROSE, hover_color=CLR_ROSE_H, text_color="#ffffff")
            else:
                self.sp_ping_btn.configure(text="Iniciar Ping", fg_color=CLR_EMERALD, hover_color=CLR_EMERALD_H, text_color=CLR_DARK_TXT)
        else:
            if running:
                self.sp_ping_btn.config(text="Parar Ping", bg=CLR_ROSE, fg="#ffffff")
            else:
                self.sp_ping_btn.config(text="Iniciar Ping", bg=CLR_EMERALD, fg=CLR_DARK_TXT)

    def _update_ping_stats(self) -> None:
        sent = int(self.ping_stats["sent"])
        recv = int(self.ping_stats["received"])
        loss = int(round(((sent - recv) / sent) * 100)) if sent > 0 else 0
        avg = f"{int(round(self.ping_stats['total_ms'] / recv))}ms" if recv > 0 else "—"
        self.stat_sent_lbl.config(text=str(sent))
        self.stat_recv_lbl.config(text=str(recv))
        self.stat_loss_lbl.config(text=f"{loss}%", fg="#f87171" if loss > 0 else TXT_PRIMARY)
        self.stat_avg_lbl.config(text=avg)

    def _append_ping_line(self, text: str, tag: str = "info", timestamp: bool = True) -> None:
        self.ping_text.config(state="normal")
        if timestamp:
            ts = datetime.now().strftime("[%H:%M:%S] ")
            self.ping_text.insert("end", ts, "ts")
        self.ping_text.insert("end", f"{text}\\n", tag)
        # Mantém console leve (máximo ~300 linhas)
        line_count = int(self.ping_text.index("end-1c").split(".")[0])
        if line_count > 300:
            self.ping_text.delete("1.0", f"{line_count - 250}.0")
        self.ping_text.see("end")
        self.ping_text.config(state="disabled")

    def _clear_embedded_ping(self, reset_msg: str = "Console limpo.") -> None:
        self.ping_stats = {"sent": 0, "received": 0, "total_ms": 0.0}
        self._update_ping_stats()
        self.sp_ping_status_lbl.config(text="Pronto", fg=TXT_DIM)
        self.ping_text.config(state="normal")
        self.ping_text.delete("1.0", "end")
        self.ping_text.config(state="disabled")
        self._append_ping_line(reset_msg, "info", timestamp=False)

    def _toggle_embedded_ping(self) -> None:
        if self.ping_active_ip:
            self._stop_embedded_ping()
        else:
            self._start_embedded_ping()

    def _start_embedded_ping(self) -> None:
        row = self._get_selected_row()
        if not row:
            return
        ip = row["ip"].strip()
        try:
            ipaddress.ip_address(ip)
        except ValueError:
            messagebox.showerror(APP_NAME, f"Endereço IP inválido: {ip}")
            return

        self._stop_embedded_ping()
        self.ping_stats = {"sent": 0, "received": 0, "total_ms": 0.0}
        self._update_ping_stats()
        self.ping_text.config(state="normal")
        self.ping_text.delete("1.0", "end")
        self.ping_text.config(state="disabled")
        self._append_ping_line(f"Disparando {ip} com 32 bytes de dados:", "info", timestamp=False)

        self.ping_active_ip = ip
        self.ping_stop_event.clear()
        self._set_ping_button_running(True)
        self.sp_ping_status_lbl.config(text="Pingando...", fg=CLR_SKY_H)

        threading.Thread(target=self._ping_worker, args=(ip,), daemon=True).start()

    def _stop_embedded_ping(self, wait: bool = False) -> None:
        self.ping_stop_event.set()
        proc = self.ping_proc
        self.ping_proc = None
        if proc and proc.poll() is None:
            try:
                proc.terminate()
                if wait:
                    try:
                        proc.wait(timeout=0.5)
                    except Exception:
                        proc.kill()
                        proc.wait(timeout=0.3)
            except Exception:
                pass
        if proc is not None and proc.stdout is not None:
            try:
                proc.stdout.close()
            except Exception:
                pass
        if self.ping_active_ip:
            self.ping_active_ip = None
            if not wait:
                self._set_ping_button_running(False)
                self.sp_ping_status_lbl.config(text="Parado", fg=TXT_DIM)

    def _ping_worker(self, ip: str) -> None:
        cmd = ["ping", "-t", ip] if os.name == "nt" else ["ping", ip]
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                close_fds=True,
                creationflags=CREATE_NO_WINDOW,
            )
            self.ping_proc = proc
            if proc.stdout is not None:
                for raw in iter(proc.stdout.readline, b""):
                    if self.ping_stop_event.is_set():
                        break
                    line = _decode_bytes(raw).strip()
                    if not line:
                        continue
                    low = line.lower()
                    # Ignora cabeçalho padrão já exibido
                    if low.startswith("disparando ") or low.startswith("pinging "):
                        continue
                    ms_match = re.search(r"(?:tempo|time)\\s*[=<]\\s*([\\d.,]+)\\s*ms", low)
                    ms_val = float(ms_match.group(1).replace(",", ".")) if ms_match else None
                    if "ttl=" in low or low.startswith("resposta de") or "bytes from" in low:
                        self.ui_queue.put(("ping_line", line, "ok", True, ms_val, True))
                    elif (
                        "esgotado" in low
                        or "timed out" in low
                        or "inacess" in low
                        or "unreachable" in low
                        or "falha" in low
                        or "100% de perda" in low
                        or "failure" in low
                    ):
                        self.ui_queue.put(("ping_line", line, "warn", False, None, True))
                    else:
                        self.ui_queue.put(("ping_line", line, "info", None, None, False))
        except Exception as exc:
            self.ui_queue.put(("ping_line", f"Erro ao executar ping: {exc}", "err", None, None, True))
        finally:
            proc_end = self.ping_proc
            self.ping_proc = None
            if proc_end is not None:
                if proc_end.poll() is None:
                    try:
                        proc_end.terminate()
                    except Exception:
                        pass
                if proc_end.stdout is not None:
                    try:
                        proc_end.stdout.close()
                    except Exception:
                        pass
            self.ui_queue.put(("ping_done", ip))

    def refresh_table(self) -> None:
        filtered: List[Dict[str, str]] = []
        for row in self.results:
            if self.filter_mode == "used" and row["status"] != "USED":
                continue
            if self.filter_mode == "free" and row["status"] != "FREE":
                continue
            filtered.append(row)

        if self.sort_key == "ip":
            filtered.sort(key=lambda r: tuple(int(p) for p in r["ip"].split(".")), reverse=not self.sort_asc)
        else:
            filtered.sort(key=lambda r: r.get(self.sort_key, ""), reverse=not self.sort_asc)

        self.grid.set_rows(filtered, self.sort_key, self.sort_asc)
        sel = self.grid.get_selected()
        self._on_row_selected(sel)

    def sort_by(self, key: str) -> None:
        if self.sort_key == key:
            self.sort_asc = not self.sort_asc
        else:
            self.sort_key = key
            self.sort_asc = True
        self.refresh_table()

    def _get_selected_row(self) -> Optional[Dict[str, str]]:
        row = self.grid.get_selected()
        if not row:
            messagebox.showinfo(APP_NAME, "Selecione um endereço IP na tabela primeiro.")
            return None
        return row

    def _show_context_menu(self, event: tk.Event, _row: Dict[str, str]) -> None:
        self.ctx_menu.tk_popup(event.x_root, event.y_root)

    def open_web(self, scheme: str = "http") -> None:
        row = self._get_selected_row()
        if not row:
            return
        webbrowser.open(f"{scheme}://{row['ip']}")

    def ping_in_cmd(self) -> None:
        self._start_embedded_ping()

    def open_external_cmd(self) -> None:
        row = self._get_selected_row()
        if not row:
            return
        ip = row["ip"].strip()
        try:
            ipaddress.ip_address(ip)
        except ValueError:
            messagebox.showerror(APP_NAME, f"Endereço IP inválido: {ip}")
            return
        if os.name == "nt":
            subprocess.Popen(["cmd", "/k", f"ping -t {ip}"])
        else:
            messagebox.showinfo(APP_NAME, f"Execute no terminal: ping {ip}")

    def copy_ip(self) -> None:
        row = self._get_selected_row()
        if not row:
            return
        self.root.clipboard_clear()
        self.root.clipboard_append(row["ip"])
        self.status_lbl.config(text=f"IP copiado: {row['ip']}")

    def copy_mac(self) -> None:
        row = self._get_selected_row()
        if not row or row["mac"] == "-":
            return
        self.root.clipboard_clear()
        self.root.clipboard_append(row["mac"])
        self.status_lbl.config(text=f"MAC copiado: {row['mac']}")

    def copy_row(self) -> None:
        row = self._get_selected_row()
        if not row:
            return
        line = f"{row['ip']} | {row['status']} | {row['hostname']} | {row['mac']} | {row['vendor']}"
        self.root.clipboard_clear()
        self.root.clipboard_append(line)
        self.status_lbl.config(text="Linha copiada para a área de transferência.")

    def open_rdp(self) -> None:
        row = self._get_selected_row()
        if not row:
            return
        if os.name == "nt":
            subprocess.Popen(["mstsc", f"/v:{row['ip']}"])

    def open_smb(self) -> None:
        row = self._get_selected_row()
        if not row:
            return
        if os.name == "nt":
            subprocess.Popen(["explorer", f"\\\\\\\\{row['ip']}"])

    def wake_device(self) -> None:
        row = self._get_selected_row()
        if not row:
            return
        if row["mac"] == "-":
            messagebox.showwarning(APP_NAME, "Este dispositivo não possui endereço MAC registrado.")
            return
        try:
            send_wake_on_lan(row["mac"])
            self.status_lbl.config(text=f"Pacote Wake-on-LAN enviado para {row['mac']}")
        except Exception as exc:
            messagebox.showerror(APP_NAME, str(exc))

    def _prompt_update_password(self) -> bool:
        if self._pwd_overlay is not None:
            try:
                self._pwd_overlay.lift()
            except Exception:
                pass
            return False

        result = {"ok": False}
        done_var = tk.BooleanVar(value=False)
        self._pwd_done_var = done_var

        # Modal centralizado 100% opaco dentro da janela principal (evita erro de transparência/monitor no Windows)
        shadow = tk.Frame(self.root, bg="#020617", padx=3, pady=3)
        border = tk.Frame(shadow, bg="#38bdf8", padx=1, pady=1)
        border.pack(fill="both", expand=True)

        card = tk.Frame(border, bg="#0f172a")
        card.pack(fill="both", expand=True)
        self._pwd_overlay = shadow

        def close_modal(ok: bool) -> None:
            result["ok"] = ok
            try:
                self.root.unbind("<Escape>")
            except Exception:
                pass
            try:
                shadow.destroy()
            except Exception:
                pass
            self._pwd_overlay = None
            self._pwd_done_var = None
            done_var.set(True)

        # Cabeçalho sólido com alto contraste
        header = tk.Frame(card, bg="#111827", padx=20, pady=12)
        header.pack(fill="x")

        if self._header_logo_ref is not None:
            tk.Label(header, image=self._header_logo_ref, bg="#111827").pack(side="left", padx=(0, 10))

        tk.Label(
            header,
            text="Acesso Restrito — Atualização",
            bg="#111827",
            fg="#f8fafc",
            font=("Segoe UI", 11, "bold"),
            anchor="w",
        ).pack(side="left")

        close_lbl = tk.Label(
            header,
            text="✕",
            bg="#111827",
            fg="#94a3b8",
            font=("Segoe UI", 11, "bold"),
            cursor="hand2",
            padx=4,
        )
        close_lbl.pack(side="right")
        close_lbl.bind("<Button-1>", lambda _e: close_modal(False))
        close_lbl.bind("<Enter>", lambda _e: close_lbl.config(fg="#ffffff"))
        close_lbl.bind("<Leave>", lambda _e: close_lbl.config(fg="#94a3b8"))

        tk.Frame(card, bg="#1e293b", height=1).pack(fill="x")

        # Corpo
        body = tk.Frame(card, bg="#0f172a", padx=24, pady=18)
        body.pack(fill="both", expand=True)

        tk.Label(
            body,
            text="Digite a senha para acessar o menu de atualização do sistema:",
            bg="#0f172a",
            fg="#cbd5e1",
            font=("Segoe UI", 10),
            anchor="w",
            justify="left",
        ).pack(fill="x", pady=(0, 12))

        pwd_var = tk.StringVar()
        entry_wrap = tk.Frame(body, bg="#475569", padx=1, pady=1)
        entry_wrap.pack(fill="x")

        entry = tk.Entry(
            entry_wrap,
            textvariable=pwd_var,
            show="•",
            width=36,
            bg="#020617",
            fg="#f8fafc",
            insertbackground="#38bdf8",
            selectbackground="#0284c7",
            selectforeground="#ffffff",
            relief="flat",
            bd=8,
            font=("Consolas", 13),
        )
        entry.pack(fill="x")

        err_lbl = tk.Label(
            body,
            text="",
            bg="#0f172a",
            fg="#fb7185",
            font=("Segoe UI", 9, "bold"),
            anchor="w",
        )
        err_lbl.pack(fill="x", pady=(8, 0))

        btn_row = tk.Frame(body, bg="#0f172a")
        btn_row.pack(fill="x", pady=(14, 0))

        def confirm(_e=None) -> None:
            if pwd_var.get().strip() == UPDATE_PASSWORD:
                close_modal(True)
            else:
                err_lbl.config(text="Senha incorreta. Tente novamente.")
                pwd_var.set("")
                entry_wrap.config(bg="#f43f5e")
                entry.focus_set()

        def cancel(_e=None) -> None:
            close_modal(False)

        btn_ok = self._mk_btn(
            btn_row,
            text="Entrar",
            command=confirm,
            fg=CLR_SKY,
            hover=CLR_SKY_H,
            text_color="#ffffff",
            height=34,
            width=104,
        )
        btn_ok.pack(side="right")

        btn_cancel = self._mk_btn(
            btn_row,
            text="Cancelar",
            command=cancel,
            fg="#1e293b",
            hover=CLR_SLATE_BTN,
            text_color="#e2e8f0",
            border="#475569",
            height=34,
            width=96,
            font_weight="normal",
        )
        btn_cancel.pack(side="right", padx=(0, 10))

        shadow.place(relx=0.5, rely=0.5, anchor="center")
        shadow.lift()
        self.root.update_idletasks()

        entry.bind("<Return>", confirm)
        entry.bind("<Key>", lambda _e: entry_wrap.config(bg="#38bdf8"))
        self.root.bind("<Escape>", cancel)
        self.root.after(20, lambda: (shadow.lift(), entry.focus_force()))
        self.root.wait_variable(done_var)
        return result["ok"]

    def _choose_update_source(self) -> Optional[Path]:
        choice = {"mode": None}
        done_var = tk.BooleanVar(value=False)

        shadow = tk.Frame(self.root, bg="#020617", padx=3, pady=3)
        border = tk.Frame(shadow, bg="#38bdf8", padx=1, pady=1)
        border.pack(fill="both", expand=True)
        card = tk.Frame(border, bg="#0f172a")
        card.pack(fill="both", expand=True)

        def finish(mode: Optional[str]) -> None:
            choice["mode"] = mode
            try:
                self.root.unbind("<Escape>")
            except Exception:
                pass
            try:
                shadow.destroy()
            except Exception:
                pass
            done_var.set(True)

        header = tk.Frame(card, bg="#111827", padx=20, pady=12)
        header.pack(fill="x")
        if self._header_logo_ref is not None:
            tk.Label(header, image=self._header_logo_ref, bg="#111827").pack(side="left", padx=(0, 10))
        tk.Label(
            header,
            text="Atualizar MScanner IP",
            bg="#111827",
            fg="#f8fafc",
            font=("Segoe UI", 11, "bold"),
            anchor="w",
        ).pack(side="left")
        close_lbl = tk.Label(
            header, text="✕", bg="#111827", fg="#94a3b8",
            font=("Segoe UI", 11, "bold"), cursor="hand2", padx=4,
        )
        close_lbl.pack(side="right")
        close_lbl.bind("<Button-1>", lambda _e: finish(None))
        close_lbl.bind("<Enter>", lambda _e: close_lbl.config(fg="#ffffff"))
        close_lbl.bind("<Leave>", lambda _e: close_lbl.config(fg="#94a3b8"))

        tk.Frame(card, bg="#1e293b", height=1).pack(fill="x")

        body = tk.Frame(card, bg="#0f172a", padx=24, pady=18)
        body.pack(fill="both", expand=True)
        tk.Label(
            body,
            text="Escolha o arquivo .ZIP (sem extrair) ou a pasta já extraída:",
            bg="#0f172a",
            fg="#e2e8f0",
            font=("Segoe UI", 10, "bold"),
            anchor="w",
        ).pack(fill="x")
        tk.Label(
            body,
            text="Dica: para atualizar o programa inteiro, use MScannerIP_Windows_vX.Y.Z.zip ou o Setup .exe.\\nArquivos MScannerIP_Patch_OUI atualizam apenas o banco de fabricantes MAC.",
            bg="#0f172a",
            fg="#94a3b8",
            font=("Segoe UI", 9),
            anchor="w",
            justify="left",
        ).pack(fill="x", pady=(6, 16))

        btn_zip = self._mk_btn(
            body,
            text="Selecionar arquivo .ZIP",
            command=lambda: finish("zip"),
            fg=CLR_SKY,
            hover=CLR_SKY_H,
            text_color="#ffffff",
            height=36,
            width=360,
        )
        btn_zip.pack(fill="x", pady=(0, 8))

        btn_dir = self._mk_btn(
            body,
            text="Selecionar pasta já extraída",
            command=lambda: finish("dir"),
            fg="#1e293b",
            hover=CLR_SLATE_BTN,
            text_color="#f1f5f9",
            border="#475569",
            height=36,
            width=360,
        )
        btn_dir.pack(fill="x", pady=(0, 8))

        btn_cancel = self._mk_btn(
            body,
            text="Cancelar",
            command=lambda: finish(None),
            fg="#0f172a",
            hover="#1e293b",
            text_color="#94a3b8",
            border="#334155",
            height=32,
            width=360,
            font_weight="normal",
        )
        btn_cancel.pack(fill="x")

        shadow.place(relx=0.5, rely=0.5, anchor="center")
        shadow.lift()
        self.root.bind("<Escape>", lambda _e: finish(None))
        self.root.wait_variable(done_var)

        mode = choice["mode"]
        if mode == "zip":
            p = filedialog.askopenfilename(
                title="Selecionar arquivo ZIP ou instalador de atualização",
                filetypes=[("Pacote ZIP ou Instalador EXE", "*.zip *.exe"), ("Todos os arquivos", "*.*")],
            )
            return Path(p) if p else None
        if mode == "dir":
            d = filedialog.askdirectory(title="Selecionar pasta já extraída da atualização")
            return Path(d) if d else None
        return None

    def open_zip_updater(self) -> None:
        if not self._prompt_update_password():
            return
        selected_path = self._choose_update_source()
        if selected_path is None or not selected_path.exists():
            return

        # Se o usuário escolheu diretamente um instalador Setup (.exe)
        if selected_path.is_file() and selected_path.suffix.lower() == ".exe":
            if messagebox.askyesno(
                f"Atualizar {APP_NAME}",
                f"Executar o instalador selecionado?\\n\\n{selected_path.name}\\n\\n"
                "O programa atual será fechado automaticamente para concluir a instalação.",
            ):
                self._stop_embedded_ping()
                args = [str(selected_path)]
                if "setup" in selected_path.name.lower():
                    args.append("/CLOSEAPPLICATIONS")
                subprocess.Popen(args)
                try:
                    self.root.quit()
                    self.root.destroy()
                except Exception:
                    pass
                os._exit(0)
            return

        temp_dir_zip: Optional[Path] = None
        zip_path = selected_path
        try:
            if selected_path.is_dir():
                USER_DATA_DIR.mkdir(parents=True, exist_ok=True)
                temp_dir_zip = USER_DATA_DIR / "_temp_folder_update.zip"
                skip_dirs = {"backups", "dist_installer", "__pycache__", "build", ".git"}
                file_count = 0
                with zipfile.ZipFile(temp_dir_zip, "w", zipfile.ZIP_DEFLATED) as zout:
                    for item in selected_path.rglob("*"):
                        if item.is_dir():
                            continue
                        rel_parts = {p.lower() for p in item.relative_to(selected_path).parts[:-1]}
                        if rel_parts & skip_dirs:
                            continue
                        zout.write(item, arcname=str(item.relative_to(selected_path)))
                        file_count += 1
                if file_count == 0:
                    messagebox.showerror(APP_NAME, "A pasta selecionada não contém arquivos de atualização.")
                    return
                zip_path = temp_dir_zip

            with zipfile.ZipFile(zip_path, "r") as zf:
                entries: List[Tuple[str, str]] = []
                for raw_name in zf.namelist():
                    norm = raw_name.replace("\\\\", "/").lstrip("/")
                    if not norm or norm.endswith("/") or norm.startswith("__MACOSX/"):
                        continue
                    entries.append((raw_name, norm))

                if not entries:
                    messagebox.showerror(APP_NAME, "O pacote selecionado está vazio.")
                    return

                def _find_by_basename(target_name: str) -> Optional[Tuple[str, str]]:
                    tgt = target_name.lower()
                    for raw_n, norm_n in entries:
                        if norm_n.rsplit("/", 1)[-1].lower() == tgt:
                            return (raw_n, norm_n)
                    return None

                manifest_entry = _find_by_basename("manifest.json")
                version_entry = _find_by_basename("version.json")
                oui_entry = _find_by_basename("oui_database.json")
                exe_candidates = [
                    (r, n) for r, n in entries
                    if n.lower().endswith(".exe") and "setup" not in n.lower()
                ]
                setup_entry = next(
                    ((r, n) for r, n in entries if n.lower().endswith(".exe") and "setup" in n.lower()),
                    None,
                )
                exe_entry = next(
                    ((r, n) for r, n in exe_candidates if "mscanner" in n.lower()),
                    exe_candidates[0] if exe_candidates else None,
                )
                py_entry = next(((r, n) for r, n in entries if n.lower().endswith(".py")), None)

                manifest: Dict = {}
                if manifest_entry:
                    raw_text = _decode_bytes(zf.read(manifest_entry[0])).strip()
                    manifest = json.loads(raw_text)
                    if not isinstance(manifest, dict):
                        raise ValueError("manifest.json não contém um objeto JSON válido.")
                elif version_entry:
                    raw_text = _decode_bytes(zf.read(version_entry[0])).strip()
                    vdata = json.loads(raw_text)
                    if isinstance(vdata, dict):
                        manifest = {
                            "appName": vdata.get("appName", APP_NAME),
                            "version": vdata.get("version", self.version),
                            "changelog": ["Atualização detectada via version.json."],
                        }
                elif exe_entry or py_entry or oui_entry or setup_entry:
                    inferred = (
                        _extract_version_from_text(selected_path.stem)
                        or (_extract_version_from_text(exe_entry[1]) if exe_entry else None)
                        or self.version
                    )
                    found_items = []
                    if exe_entry:
                        found_items.append(f"Executável: {exe_entry[1].rsplit('/', 1)[-1]}")
                    if py_entry:
                        found_items.append(f"Código-fonte: {py_entry[1].rsplit('/', 1)[-1]}")
                    if oui_entry:
                        found_items.append("Banco de fabricantes OUI (oui_database.json)")
                    manifest = {
                        "appName": APP_NAME,
                        "version": inferred,
                        "changelog": found_items,
                    }
                else:
                    messagebox.showerror(
                        APP_NAME,
                        "O ZIP selecionado não contém arquivos reconhecidos de atualização "
                        "(manifest.json, version.json, oui_database.json, .exe ou .py).",
                    )
                    return

            is_frozen = bool(getattr(sys, "frozen", False))
            has_exe_in_zip = exe_entry is not None
            has_py_in_zip = py_entry is not None
            has_setup_in_zip = (not has_exe_in_zip) and (setup_entry is not None)
            python_cmd = shutil.which("python") or shutil.which("py")
            py_exec = "py" if (python_cmd and Path(python_cmd).name.lower().startswith("py.exe")) else "python"

            new_version = str(manifest.get("version", self.version)).strip() or self.version
            changelog_raw = manifest.get("changelog", [])
            if isinstance(changelog_raw, list):
                changelog = "\\n".join(f"• {item}" for item in changelog_raw)
            else:
                changelog = f"• {changelog_raw}"

            extra_note = ""
            can_auto_compile = bool(is_frozen and not has_exe_in_zip and not has_setup_in_zip and has_py_in_zip and os.name == "nt" and python_cmd)
            if has_setup_in_zip:
                extra_note = (
                    "\\n\\nO programa atual será fechado e o novo instalador oficial será aberto automaticamente."
                )
            elif is_frozen and not has_exe_in_zip:
                if can_auto_compile:
                    extra_note = (
                        "\\n\\nO programa atual será fechado, os novos arquivos serão compilados "
                        "automaticamente em uma janela de progresso e o novo MScanner IP.exe abrirá sozinho."
                    )
                elif has_py_in_zip:
                    extra_note = (
                        "\\n\\nATENÇÃO: Este pacote contém código-fonte (.py), mas o Python não foi encontrado no PATH."
                    )
                else:
                    extra_note = (
                        "\\n\\nObs.: Este pacote atualiza apenas dados (ex: banco OUI de fabricantes) "
                        "e não substitui o arquivo executável (.exe)."
                    )

            confirm = messagebox.askyesno(
                f"Atualizar {APP_NAME}",
                f"Atualização encontrada: v{new_version}\\n"
                f"Versão atual: v{self.version}\\n\\n"
                f"Conteúdo:\\n{changelog or 'Correções e melhorias.'}"
                f"{extra_note}\\n\\n"
                "Deseja criar backup e aplicar agora?",
            )
            if not confirm:
                return

            launch_bat: Optional[Path] = None
            launch_visible = False

            with tempfile.TemporaryDirectory() as tmp:
                tmp_dir = Path(tmp)
                safe_extract_zip(zip_path, tmp_dir)

                # Se todos os arquivos vierem dentro de uma única pasta raiz no ZIP, usa essa pasta
                root_items = [p for p in tmp_dir.iterdir() if p.name != "__MACOSX"]
                source_root = root_items[0] if len(root_items) == 1 and root_items[0].is_dir() else tmp_dir

                stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
                BACKUP_DIR.mkdir(parents=True, exist_ok=True)
                backup_target = BACKUP_DIR / f"backup_v{self.version}_{stamp}"
                backup_target.mkdir(parents=True, exist_ok=True)
                backed_up: List[str] = []
                for fn, src in (
                    ("oui_database.json", OUI_FILE),
                    ("version.json", VERSION_FILE),
                    ("mscanner_ip.py", USER_DATA_DIR / "mscanner_ip.py"),
                    ("mscanner_icon.png", USER_DATA_DIR / "mscanner_icon.png"),
                    ("mscanner_icon.ico", USER_DATA_DIR / "mscanner_icon.ico"),
                ):
                    if src.exists():
                        shutil.copy2(src, backup_target / fn)
                        backed_up.append(fn)

                if is_frozen and (has_exe_in_zip or can_auto_compile):
                    current_exe_bak = Path(sys.executable).resolve()
                    if current_exe_bak.exists():
                        shutil.copy2(current_exe_bak, backup_target / current_exe_bak.name)
                        backed_up.append(current_exe_bak.name)

                merged_oui = load_oui_database()
                before_oui_count = len(merged_oui)
                oui_changed = False

                extra_oui = manifest.get("extraOui")
                if isinstance(extra_oui, dict) and extra_oui:
                    merged_oui.update({str(k).upper().replace("-", ":"): str(v) for k, v in extra_oui.items()})
                    oui_changed = True

                exe_replacement: Optional[Path] = None
                applied_files: List[str] = []
                copied_build_bat = False
                stage_dir = USER_DATA_DIR / "atualizacao_src"
                if is_frozen and has_py_in_zip:
                    if stage_dir.exists():
                        shutil.rmtree(stage_dir, ignore_errors=True)
                    stage_dir.mkdir(parents=True, exist_ok=True)
                target_extract_root = stage_dir if (is_frozen and has_py_in_zip) else USER_DATA_DIR

                preferred_exe_rel = exe_entry[1].rsplit("/", 1)[-1].lower() if exe_entry else ""

                for item in source_root.rglob("*"):
                    if item.is_dir():
                        continue
                    rel = item.relative_to(source_root)
                    fname_low = item.name.lower()

                    if fname_low == "manifest.json":
                        continue
                    if fname_low == "oui_database.json":
                        try:
                            new_oui = json.loads(_decode_bytes(item.read_bytes()))
                            if isinstance(new_oui, dict):
                                merged_oui.update({str(k).upper().replace("-", ":"): str(v) for k, v in new_oui.items()})
                                oui_changed = True
                                applied_files.append(str(rel))
                        except Exception:
                            pass
                        if is_frozen and has_py_in_zip:
                            dest_s = target_extract_root / rel
                            dest_s.parent.mkdir(parents=True, exist_ok=True)
                            shutil.copy2(item, dest_s)
                        continue
                    if fname_low == "version.json":
                        if is_frozen and has_py_in_zip:
                            dest_s = target_extract_root / rel
                            dest_s.parent.mkdir(parents=True, exist_ok=True)
                            shutil.copy2(item, dest_s)
                        continue
                    if fname_low.endswith(".exe") and is_frozen and (not preferred_exe_rel or fname_low == preferred_exe_rel):
                        exe_replacement = USER_DATA_DIR / f"{Path(sys.executable).stem}_update.exe"
                        shutil.copy2(item, exe_replacement)
                        applied_files.append(str(rel))
                        continue

                    dest = target_extract_root / rel
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(item, dest)
                    applied_files.append(str(rel))
                    if fname_low == "build_exe.bat":
                        copied_build_bat = True

                added_vendors = 0
                if oui_changed:
                    added_vendors = max(0, len(merged_oui) - before_oui_count)
                    OUI_FILE.write_text(json.dumps(merged_oui, ensure_ascii=False, indent=2), encoding="utf-8")

                should_bump_version = (not is_frozen) or bool(exe_replacement) or can_auto_compile
                if should_bump_version:
                    VERSION_FILE.write_text(
                        json.dumps({"appName": APP_NAME, "version": new_version, "updatedAt": stamp}, ensure_ascii=False, indent=2),
                        encoding="utf-8",
                    )

                (backup_target / "atualizacao.log").write_text(
                    json.dumps(
                        {
                            "fromVersion": self.version,
                            "toVersion": new_version if should_bump_version else self.version,
                            "timestamp": stamp,
                            "zipFile": zip_path.name,
                            "backedUp": backed_up,
                            "appliedFiles": applied_files,
                            "addedVendors": added_vendors,
                            "exeReplaced": bool(exe_replacement),
                            "autoCompile": can_auto_compile,
                        },
                        ensure_ascii=False,
                        indent=2,
                    ),
                    encoding="utf-8",
                )

                # Caso o ZIP/pasta contenha o instalador Setup (.exe), extrai e executa diretamente
                if has_setup_in_zip and setup_entry is not None and os.name == "nt":
                    setup_name = setup_entry[1].rsplit("/", 1)[-1]
                    setup_dest = USER_DATA_DIR / setup_name
                    with zipfile.ZipFile(zip_path, "r") as zf_s:
                        setup_dest.write_bytes(zf_s.read(setup_entry[0]))
                    self._stop_embedded_ping(wait=True)
                    subprocess.Popen([str(setup_dest), "/CLOSEAPPLICATIONS"])
                    time.sleep(0.35)
                    try:
                        self.root.quit()
                        self.root.destroy()
                    except Exception:
                        pass
                    os._exit(0)

                old_pid = os.getpid()
                current_exe = Path(sys.executable).resolve()
                work_dir = target_extract_root if (is_frozen and has_py_in_zip) else USER_DATA_DIR

                if exe_replacement and os.name == "nt":
                    helper_bat = USER_DATA_DIR / "_aplicar_update.bat"
                    log_file = USER_DATA_DIR / "ultimo_update.log"
                    bat_content = (
                        "@echo off\\r\\n"
                        "chcp 65001 >nul\\r\\n"
                        "title Atualizando MScanner IP...\\r\\n"
                        "setlocal\\r\\n"
                        "set _MEIPASS=\\r\\n"
                        "set _MEIPASS2=\\r\\n"
                        "set _PYI_APPLICATION_HOME_DIR=\\r\\n"
                        "set _PYI_ARCHIVE_FILE=\\r\\n"
                        "set _PYI_PARENT_PROCESS_LEVEL=\\r\\n"
                        "set _PYI_SPLASH_IPC=\\r\\n"
                        "set TCL_LIBRARY=\\r\\n"
                        "set TK_LIBRARY=\\r\\n"
                        f'echo [%date% %time%] Iniciando troca do executavel > "{log_file}"\\r\\n'
                        f'cd /d "{USER_DATA_DIR}"\\r\\n'
                        "set RETRIES=0\\r\\n"
                        ":wait_pid\\r\\n"
                        f'tasklist /FI "PID eq {old_pid}" 2>nul | find "{old_pid}" >nul\\r\\n'
                        "if not errorlevel 1 (\\r\\n"
                        "  ping 127.0.0.1 -n 2 >nul\\r\\n"
                        "  set /a RETRIES+=1\\r\\n"
                        "  if %RETRIES% LSS 10 goto wait_pid\\r\\n"
                        f'  taskkill /F /PID {old_pid} >nul 2>nul\\r\\n'
                        ")\\r\\n"
                        "set RETRIES=0\\r\\n"
                        ":move_loop\\r\\n"
                        f'move /y "{exe_replacement}" "{current_exe}" >> "{log_file}" 2>&1\\r\\n'
                        "if errorlevel 1 (\\r\\n"
                        "  ping 127.0.0.1 -n 2 >nul\\r\\n"
                        "  set /a RETRIES+=1\\r\\n"
                        "  if %RETRIES% LSS 15 goto move_loop\\r\\n"
                        "  echo [ERRO] Nao foi possivel substituir o arquivo MScanner IP.exe.\\r\\n"
                        f'  echo Verifique o log em: {log_file}\\r\\n'
                        "  pause\\r\\n"
                        "  exit /b 1\\r\\n"
                        ")\\r\\n"
                        f'echo [%date% %time%] Executavel substituido com sucesso >> "{log_file}"\\r\\n'
                        f'start "" /D "{BASE_DIR}" "{current_exe}"\\r\\n'
                        'del "%~f0" >nul 2>nul\\r\\n'
                    )
                    helper_bat.write_bytes(bat_content.encode("utf-8"))
                    launch_bat = helper_bat
                    launch_visible = False
                elif can_auto_compile:
                    helper_bat = USER_DATA_DIR / "_atualizar_e_compilar.bat"
                    log_file = USER_DATA_DIR / "ultimo_update.log"
                    exe_out = work_dir / "dist" / "MScanner IP.exe"
                    bat_content = (
                        "@echo off\\r\\n"
                        "chcp 65001 >nul\\r\\n"
                        "title Atualizando MScanner IP...\\r\\n"
                        "setlocal\\r\\n"
                        "set _MEIPASS=\\r\\n"
                        "set _MEIPASS2=\\r\\n"
                        "set _PYI_APPLICATION_HOME_DIR=\\r\\n"
                        "set _PYI_ARCHIVE_FILE=\\r\\n"
                        "set _PYI_PARENT_PROCESS_LEVEL=\\r\\n"
                        "set _PYI_SPLASH_IPC=\\r\\n"
                        "set TCL_LIBRARY=\\r\\n"
                        "set TK_LIBRARY=\\r\\n"
                        f'echo [%date% %time%] Iniciando atualizacao e compilacao > "{log_file}"\\r\\n'
                        f'cd /d "{work_dir}"\\r\\n'
                        "echo ======================================================\\r\\n"
                        "echo   Atualizando MScanner IP para a nova versao...\\r\\n"
                        "echo ======================================================\\r\\n"
                        "echo.\\r\\n"
                        "echo [1/4] Fechando versao anterior...\\r\\n"
                        "set RETRIES=0\\r\\n"
                        ":wait_pid\\r\\n"
                        f'tasklist /FI "PID eq {old_pid}" 2>nul | find "{old_pid}" >nul\\r\\n'
                        "if not errorlevel 1 (\\r\\n"
                        "  ping 127.0.0.1 -n 2 >nul\\r\\n"
                        "  set /a RETRIES+=1\\r\\n"
                        "  if %RETRIES% LSS 8 goto wait_pid\\r\\n"
                        f'  taskkill /F /PID {old_pid} >nul 2>nul\\r\\n'
                        ")\\r\\n"
                        "echo [2/4] Verificando dependencias Python...\\r\\n"
                        f'if exist "requirements.txt" {py_exec} -m pip install -q -r requirements.txt pyinstaller\\r\\n'
                        f'if exist "mscanner_icon.png" {py_exec} -c "from PIL import Image; img = Image.open(\\'mscanner_icon.png\\').convert(\\'RGBA\\'); img.save(\\'mscanner_icon.ico\\', format=\\'ICO\\', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])"\\r\\n'
                        "echo [3/4] Compilando novo executavel MScanner IP.exe...\\r\\n"
                        'if exist "mscanner_icon.ico" (\\r\\n'
                        f'  {py_exec} -m PyInstaller --noconfirm --clean --onefile --windowed --collect-all customtkinter --name "MScanner IP" --icon "mscanner_icon.ico" --add-data "oui_database.json;." --add-data "version.json;." --add-data "mscanner_icon.png;." --add-data "mscanner_icon.ico;." mscanner_ip.py\\r\\n'
                        ") else (\\r\\n"
                        f'  {py_exec} -m PyInstaller --noconfirm --clean --onefile --windowed --collect-all customtkinter --name "MScanner IP" --add-data "oui_database.json;." --add-data "version.json;." mscanner_ip.py\\r\\n'
                        ")\\r\\n"
                        f'if not exist "{exe_out}" (\\r\\n'
                        "  echo.\\r\\n"
                        "  echo [ERRO] Falha ao compilar a nova versao.\\r\\n"
                        "  pause\\r\\n"
                        "  exit /b 1\\r\\n"
                        ")\\r\\n"
                        "echo [4/4] Instalando e abrindo a nova versao...\\r\\n"
                        "set RETRIES=0\\r\\n"
                        ":copy_loop\\r\\n"
                        f'copy /y "{exe_out}" "{current_exe}" >> "{log_file}" 2>&1\\r\\n'
                        "if errorlevel 1 (\\r\\n"
                        "  ping 127.0.0.1 -n 2 >nul\\r\\n"
                        "  set /a RETRIES+=1\\r\\n"
                        "  if %RETRIES% LSS 15 goto copy_loop\\r\\n"
                        "  echo [ERRO] Falha ao copiar o novo executavel. Execute como Administrador.\\r\\n"
                        f'  echo Log: {log_file}\\r\\n'
                        "  pause\\r\\n"
                        "  exit /b 1\\r\\n"
                        ")\\r\\n"
                        f'echo [%date% %time%] Atualizacao concluida com sucesso >> "{log_file}"\\r\\n'
                        f'start "" /D "{BASE_DIR}" "{current_exe}"\\r\\n'
                        'del "%~f0" >nul 2>nul\\r\\n'
                    )
                    helper_bat.write_bytes(bat_content.encode("utf-8"))
                    launch_bat = helper_bat
                    launch_visible = True

            # Dispara o script de troca/recompilação FORA do with TemporaryDirectory
            if launch_bat is not None and os.name == "nt":
                needs_admin = False
                try:
                    probe_file = BASE_DIR / ".mscanner_write_test"
                    probe_file.write_text("ok", encoding="utf-8")
                    probe_file.unlink(missing_ok=True)
                except PermissionError:
                    needs_admin = True
                except Exception:
                    pass

                if needs_admin:
                    import ctypes
                    show_cmd = 1 if launch_visible else 0
                    rc = ctypes.windll.shell32.ShellExecuteW(
                        None,
                        "runas",
                        "cmd.exe",
                        f'/c ""{launch_bat}""',
                        str(USER_DATA_DIR),
                        show_cmd,
                    )
                    if rc <= 32:
                        messagebox.showerror(
                            APP_NAME,
                            "A permissão de Administrador (UAC) foi cancelada ou recusada.\\n"
                            "Clique em Sim na janela do Windows para concluir a atualização.",
                        )
                        return
                else:
                    clean_env = {
                        k: v
                        for k, v in os.environ.items()
                        if not k.startswith("_MEIPASS")
                        and not k.startswith("_PYI_")
                        and k not in ("TCL_LIBRARY", "TK_LIBRARY")
                    }
                    if launch_visible:
                        subprocess.Popen(
                            ["cmd.exe", "/c", str(launch_bat)],
                            cwd=str(USER_DATA_DIR),
                            env=clean_env,
                            creationflags=0x00000010 | 0x00000200,  # CREATE_NEW_CONSOLE | CREATE_NEW_PROCESS_GROUP
                        )
                    else:
                        subprocess.Popen(
                            ["cmd.exe", "/c", str(launch_bat)],
                            cwd=str(USER_DATA_DIR),
                            env=clean_env,
                            stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            creationflags=0x00000008 | 0x00000200 | CREATE_NO_WINDOW,
                            close_fds=True,
                        )

                self._stop_embedded_ping(wait=True)
                time.sleep(0.35)
                try:
                    self.root.quit()
                    self.root.destroy()
                except Exception:
                    pass
                os._exit(0)

            self.oui_db = load_oui_database()
            if should_bump_version:
                self.version = new_version
                self.root.title(f"{APP_NAME} v{self.version}")

            if is_frozen and has_py_in_zip and not has_exe_in_zip:
                self.status_lbl.config(
                    text=f"Arquivos extraídos ({len(applied_files)}) · Recompile com build_exe.bat"
                )
                if copied_build_bat and os.name == "nt" and messagebox.askyesno(
                    APP_NAME,
                    f"Backup salvo em:\\n{backup_target}\\n\\n"
                    "Python não foi encontrado no PATH para recompilar automaticamente. "
                    "Deseja abrir a pasta com os novos arquivos para executar o build_exe.bat?",
                ):
                    subprocess.Popen(["explorer", str(stage_dir)])
                else:
                    messagebox.showinfo(
                        APP_NAME,
                        f"Backup salvo em:\\n{backup_target}\\n\\n"
                        f"Arquivos extraídos em:\\n{stage_dir}\\n\\n"
                        "Execute o build_exe.bat dentro dessa pasta para gerar o novo .exe.",
                    )
            else:
                self.status_lbl.config(
                    text=f"Banco OUI atualizado · +{added_vendors} fabricante(s)"
                )
                messagebox.showinfo(
                    APP_NAME,
                    f"Banco de fabricantes OUI atualizado com sucesso!\\n"
                    f"Novos fabricantes adicionados: {added_vendors}\\n"
                    f"Backup salvo em: {backup_target}\\n\\n"
                    "Obs.: este pacote altera apenas a lista de fabricantes MAC. "
                    "Para atualizar o executável do programa, escolha o arquivo MScannerIP_Windows_vX.Y.Z.zip ou o Setup .exe.",
                )
        except PermissionError:
            messagebox.showerror(
                APP_NAME,
                f"Sem permissão para gravar na pasta:\\n{BASE_DIR}\\n\\n"
                "Mova o MScanner IP.exe para uma pasta comum (ex: C:\\\\MScannerIP) ou execute como Administrador.",
            )
        except zipfile.BadZipFile:
            messagebox.showerror(APP_NAME, "O arquivo selecionado não é um ZIP válido ou está corrompido.")
        except Exception as exc:
            messagebox.showerror(APP_NAME, f"Erro ao aplicar atualização:\\n{exc}")
        finally:
            if temp_dir_zip is not None and temp_dir_zip.exists():
                try:
                    temp_dir_zip.unlink()
                except Exception:
                    pass

    def run(self) -> None:
        self.root.mainloop()


if __name__ == "__main__":
    MScannerApp().run()
`;
}

const BUILD_EXE_BAT = `@echo off
chcp 65001 >nul
title Compilar Instalador MScanner IP
echo ======================================================
echo   Compilando MScanner IP (EXE unico + Instalador)
echo ======================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo [ERRO] Python nao encontrado. Instale o Python 3.10+ marcando "Add to PATH".
    pause
    exit /b 1
)

echo [1/4] Instalando dependencias...
python -m pip install --upgrade pip
python -m pip install -r requirements.txt pyinstaller

echo.
echo [2/4] Convertendo icone oficial para mscanner_icon.ico...
if exist "mscanner_icon.png" (
    python -c "from PIL import Image; img = Image.open('mscanner_icon.png').convert('RGBA'); img.save('mscanner_icon.ico', format='ICO', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])"
)

echo.
echo [3/4] Gerando executavel unico 100%% embutido (dist\\MScanner IP.exe)...
if exist "mscanner_icon.ico" (
    python -m PyInstaller --noconfirm --clean --onefile --windowed --collect-all customtkinter --name "MScanner IP" --icon "mscanner_icon.ico" --add-data "oui_database.json;." --add-data "version.json;." --add-data "mscanner_icon.png;." --add-data "mscanner_icon.ico;." mscanner_ip.py
) else (
    python -m PyInstaller --noconfirm --clean --onefile --windowed --collect-all customtkinter --name "MScanner IP" --add-data "oui_database.json;." --add-data "version.json;." mscanner_ip.py
)

if not exist "dist\\MScanner IP.exe" (
    echo [ERRO] Nao foi possivel gerar dist\\MScanner IP.exe.
    pause
    exit /b 1
)

echo.
echo [4/4] Gerando instalador unico Windows (Setup com desinstalador)...
set "ISCC="
if exist "%ProgramFiles(x86)%\\Inno Setup 6\\ISCC.exe" set "ISCC=%ProgramFiles(x86)%\\Inno Setup 6\\ISCC.exe"
if not defined ISCC if exist "%ProgramFiles%\\Inno Setup 6\\ISCC.exe" set "ISCC=%ProgramFiles%\\Inno Setup 6\\ISCC.exe"
if not defined ISCC if exist "%LOCALAPPDATA%\\Programs\\Inno Setup 6\\ISCC.exe" set "ISCC=%LOCALAPPDATA%\\Programs\\Inno Setup 6\\ISCC.exe"

if not defined ISCC (
    where winget >nul 2>nul
    if not errorlevel 1 (
        echo Inno Setup 6 nao encontrado. Instalando automaticamente via winget...
        winget install -e --id JRSoftware.InnoSetup --accept-source-agreements --accept-package-agreements
        if exist "%ProgramFiles(x86)%\\Inno Setup 6\\ISCC.exe" set "ISCC=%ProgramFiles(x86)%\\Inno Setup 6\\ISCC.exe"
        if not defined ISCC if exist "%ProgramFiles%\\Inno Setup 6\\ISCC.exe" set "ISCC=%ProgramFiles%\\Inno Setup 6\\ISCC.exe"
        if not defined ISCC if exist "%LOCALAPPDATA%\\Programs\\Inno Setup 6\\ISCC.exe" set "ISCC=%LOCALAPPDATA%\\Programs\\Inno Setup 6\\ISCC.exe"
    )
)

echo.
if defined ISCC (
    "%ISCC%" "setup_installer.iss"
    echo.
    echo ======================================================
    echo   [OK] PRONTO! ARQUIVO UNICO PARA COMPARTILHAR:
    echo   dist_installer\\MScannerIP_Setup.exe
    echo   (Tambem gerado portatil unico: dist\\MScanner IP.exe)
    echo ======================================================
) else (
    echo [AVISO] Inno Setup 6 nao foi encontrado para gerar o instalador.
    echo         Instale em https://jrsoftware.org/isdl.php e rode build_exe.bat novamente.
    echo         O executavel unico 100%% embutido ja esta pronto em: dist\\MScanner IP.exe
)
pause
`;

function buildInnoSetupScript(version: string): string {
  return `; Script Inno Setup 6 - Instalador unico do MScanner IP (com desinstalador e registro no Windows)
[Setup]
AppId={{7A9E4C1B-5D2F-4E8A-9C3B-1F6A8D4E2B01}
AppName=MScanner IP
AppVersion=${version}
AppVerName=MScanner IP v${version}
AppPublisher=James Oliveira
DefaultDirName={autopf}\\MScanner IP
DefaultGroupName=MScanner IP
OutputDir=dist_installer
OutputBaseFilename=MScannerIP_Setup_v${version}
SetupIconFile=mscanner_icon.ico
UninstallDisplayIcon={app}\\MScanner IP.exe
UninstallDisplayName=MScanner IP
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=force
RestartApplications=no
PrivilegesRequiredOverridesAllowed=dialog
DisableProgramGroupPage=yes

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "Criar atalho na Área de Trabalho"; GroupDescription: "Atalhos adicionais:"; Flags: checkedonce

[Files]
; Arquivo unico 100% embutido (sem arquivos soltos que possam ser editados ou excluidos)
Source: "dist\\MScanner IP.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\\MScanner IP"; Filename: "{app}\\MScanner IP.exe"; IconFilename: "{app}\\MScanner IP.exe"
Name: "{autodesktop}\\MScanner IP"; Filename: "{app}\\MScanner IP.exe"; IconFilename: "{app}\\MScanner IP.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\\MScanner IP.exe"; Description: "Abrir MScanner IP agora"; Flags: nowait postinstall skipifsilent
`;
}

const REQUIREMENTS_TXT = `customtkinter>=5.2.2
Pillow>=10.0.0
psutil>=5.9.8
`;

const CREATE_UPDATE_ZIP_PY = `#!/usr/bin/env python3
"""Gera um pacote .zip de atualização compatível com o botão Atualizar ZIP do MScanner IP."""
import json
import zipfile
from datetime import datetime
from pathlib import Path

VERSION = input("Nova versão (ex: 2.1.0): ").strip() or "2.1.0"
NOTE = input("Resumo da novidade: ").strip() or "Melhorias e atualização de fabricantes OUI."

manifest = {
    "appName": "MScanner IP",
    "version": VERSION,
    "releaseDate": datetime.now().strftime("%Y-%m-%d"),
    "channel": "stable",
    "changelog": [NOTE],
    "files": ["oui_database.json", "mscanner_ip.py"],
}

out_zip = Path(f"MScannerIP_Update_v{VERSION}.zip")
with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
    zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    for fn in ("oui_database.json", "mscanner_ip.py"):
        p = Path(fn)
        if p.exists():
            zf.write(p, arcname=fn)
    exe = Path("dist/MScanner IP.exe")
    if exe.exists():
        zf.write(exe, arcname="MScanner IP.exe")

print(f"Pacote de atualização criado: {out_zip}")
`;

const README_TXT = `MScanner IP - Kit para Gerar Instalador Único Windows (.EXE)
Sistema Criado por James Oliveira
===========================================================

O QUE É GERADO AO EXECUTAR build_exe.bat:
1. dist_installer\\MScannerIP_Setup_v2.5.5.exe -> INSTALADOR ÚNICO para compartilhar!
   - Instala o MScanner IP no Windows com tudo 100% embutido dentro do .exe
   - Aparece em "Aplicativos Instalados" / "Programas e Recursos" do Windows
   - Inclui desinstalador oficial, atalho no Menu Iniciar e na Área de Trabalho
   - Nenhum arquivo .json, .png ou .py solto fica visível ou editável na pasta do programa
2. dist\\MScanner IP.exe -> Executável único portátil (também 100% autossuficiente)

ONDE FICAM OS DADOS DO USUÁRIO:
- Histórico de varreduras, backups e atualizações de fabricantes ficam salvos com segurança em:
  %LOCALAPPDATA%\\MScannerIP

COMO GERAR O SEU INSTALADOR NO WINDOWS:
1. Extraia este arquivo .zip em uma pasta (ex: C:\\MScannerIP).
2. Certifique-se de ter Python 3.10+ instalado (marcando "Add Python to PATH").
3. Dê um duplo clique em "build_exe.bat".
   (Ele instala automaticamente as dependências, PyInstaller e o Inno Setup 6 via winget se precisar.)
4. Compartilhe apenas o arquivo: dist_installer\\MScannerIP_Setup_v2.5.5.exe

RECURSOS DO PROGRAMA:
- Abre sempre em janela maximizada
- Assinatura "Sistema Criado por James Oliveira" abaixo do nome no topo
- Autodetecta automaticamente a faixa de IP e o barramento (/16, /24, etc.)
- Descoberta em tempo real: os IPs aparecem na tabela assim que são encontrados durante a leitura
- Tabela compacta com divisórias em todas as células, IPs Livres em verde e Usados em vermelho
- Painel lateral direito fixo com Acessar HTTP/HTTPS, Copiar IP/MAC e Conexão Remota
- Ping CMD direto embutido no painel lateral com estatísticas e log em tempo real
- Histórico de varreduras persistente
- Botão "Atualizar ZIP" protegido por senha com backup automático e troca segura do executável
`;

export function getKitFiles(version = CURRENT_APP_VERSION): KitFilePreview[] {
  const versionObj = {
    appName: 'MScanner IP',
    version,
    releaseDate: '2026-12-28',
    channel: 'stable',
  };

  const manifest: UpdateManifest = {
    appName: 'MScanner IP',
    version,
    releaseDate: '2026-12-28',
    channel: 'stable',
    changelog: [
      'Assinatura "Sistema Criado por James Oliveira" abaixo do nome MScanner IP',
      'Botão CSV removido e menu "Atualizar ZIP" protegido por senha',
      'Descoberta em tempo real: os IPs descobertos (com MAC e fabricante) aparecem durante a varredura',
      'Abre maximizado e gera instalador único Windows com tudo 100% embutido',
    ],
    files: ['mscanner_ip.py', 'oui_database.json', 'version.json', 'mscanner_icon.png'],
  };

  return [
    {
      path: 'mscanner_ip.py',
      label: 'mscanner_ip.py',
      language: 'python',
      description: 'Aplicativo desktop 100% autossuficiente que abre maximizado e grava dados em %LOCALAPPDATA%\\MScannerIP.',
      content: buildPythonSource(version),
    },
    {
      path: 'build_exe.bat',
      label: 'build_exe.bat',
      language: 'batch',
      description: 'Script de um clique que gera o EXE único e o instalador Windows (MScannerIP_Setup.exe).',
      content: BUILD_EXE_BAT,
    },
    {
      path: 'setup_installer.iss',
      label: 'setup_installer.iss',
      language: 'ini',
      description: 'Configuração Inno Setup 6: instalador único em português, atalhos, registro no Windows e desinstalador.',
      content: buildInnoSetupScript(version),
    },
    {
      path: 'create_update_zip.py',
      label: 'create_update_zip.py',
      language: 'python',
      description: 'Utilitário para empacotar futuras versões em .ZIP compatíveis com o botão Atualizar ZIP.',
      content: CREATE_UPDATE_ZIP_PY,
    },
    {
      path: 'oui_database.json',
      label: 'oui_database.json',
      language: 'json',
      description: 'Banco de prefixos MAC para identificar fabricantes mesmo offline.',
      content: JSON.stringify(BASE_OUI_DATABASE, null, 2),
    },
    {
      path: 'version.json',
      label: 'version.json',
      language: 'json',
      description: 'Arquivo de controle de versão instalado.',
      content: JSON.stringify(versionObj, null, 2),
    },
    {
      path: 'manifest.json',
      label: 'manifest.json',
      language: 'json',
      description: 'Manifesto padrão lido pelo atualizador ZIP.',
      content: JSON.stringify(manifest, null, 2),
    },
    {
      path: 'requirements.txt',
      label: 'requirements.txt',
      language: 'text',
      description: 'Dependências Python leves usadas no executável.',
      content: REQUIREMENTS_TXT,
    },
    {
      path: 'README_INSTRUCOES.txt',
      label: 'README_INSTRUCOES.txt',
      language: 'text',
      description: 'Guia rápido em português para compilar e atualizar o programa.',
      content: README_TXT,
    },
  ];
}

async function fetchIconBlob(): Promise<Blob | null> {
  try {
    const res = await fetch(APP_ICON_URL);
    if (!res.ok) return null;
    const rawBlob = await res.blob();
    if (rawBlob.type === 'image/png') return rawBlob;
    const bitmap = await createImageBitmap(rawBlob);
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawBlob;
    ctx.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((png) => resolve(png || rawBlob), 'image/png')
    );
  } catch {
    return null;
  }
}

export async function buildWindowsExeKitZip(version = CURRENT_APP_VERSION): Promise<Blob> {
  const zip = new JSZip();
  const files = getKitFiles(version);
  for (const file of files) {
    zip.file(file.path, file.content);
  }
  const iconBlob = await fetchIconBlob();
  if (iconBlob) {
    zip.file('mscanner_icon.png', iconBlob);
  }
  return zip.generateAsync({ type: 'blob' });
}

export async function buildSampleUpdateZip(): Promise<Blob> {
  const zip = new JSZip();
  const manifest: UpdateManifest = {
    appName: 'MScanner IP',
    version: '2.5.6',
    releaseDate: '2026-12-28',
    channel: 'stable',
    minVersion: '2.0.0',
    changelog: [
      'Patch de banco de fabricantes OUI (somente dados, sem alterar o executável .exe)',
      'Novos prefixos MAC adicionados: Starlink, FiberHome, ZTE, Arista, Ruckus e Intelbras Wi-Fi 6',
    ],
    files: ['manifest.json', 'oui_database.json', 'version.json'],
    extraOui: {
      '74:24:9F': 'SpaceX / Starlink',
      'F8:1E:DF': 'FiberHome Telecom',
      'D4:76:EA': 'ZTE Corporation',
      '00:1C:73': 'Arista Networks',
      'C4:10:8A': 'Ruckus Wireless',
      'EC:8A:C4': 'Intelbras (Linha Wi-Fi 6)',
    },
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file(
    'version.json',
    JSON.stringify(
      {
        appName: 'MScanner IP',
        version: '2.5.6',
        releaseDate: '2026-12-28',
        channel: 'stable',
      },
      null,
      2
    )
  );
  zip.file(
    'oui_database.json',
    JSON.stringify({ ...BASE_OUI_DATABASE, ...manifest.extraOui }, null, 2)
  );
  return zip.generateAsync({ type: 'blob' });
}
