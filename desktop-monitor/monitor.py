import re
import time
import threading
import queue
import tkinter as tk
from tkinter import ttk, messagebox
from datetime import datetime, timezone

import requests
import mss
import numpy as np
from rapidocr_onnxruntime import RapidOCR


API_DEFAULT = "https://monitor-aviator-api.onrender.com"
GAME_NAME = "Aviamasters"
GAME_PROVIDER = "BGaming"
GAME_SOURCE = "desktop:aviamasters:bgaming"


class RegionPicker:
    def __init__(self, root, done):
        self.done = done
        self.win = tk.Toplevel(root)
        self.win.attributes("-fullscreen", True)
        self.win.attributes("-alpha", 0.28)
        self.win.attributes("-topmost", True)
        self.win.configure(bg="black")
        self.canvas = tk.Canvas(self.win, bg="black", cursor="cross")
        self.canvas.pack(fill="both", expand=True)
        self.canvas.create_text(
            30, 30, anchor="nw", fill="white", font=("Segoe UI", 18),
            text="Arraste para selecionar a área onde aparece o multiplicador. ESC cancela."
        )
        self.start = None
        self.rect = None
        self.canvas.bind("<ButtonPress-1>", self.down)
        self.canvas.bind("<B1-Motion>", self.move)
        self.canvas.bind("<ButtonRelease-1>", self.up)
        self.win.bind("<Escape>", lambda _e: self.win.destroy())

    def down(self, event):
        self.start = (event.x_root, event.y_root)
        self.rect = self.canvas.create_rectangle(event.x, event.y, event.x, event.y, outline="lime", width=3)

    def move(self, event):
        if self.start:
            x1, y1 = self.start
            self.canvas.coords(self.rect, x1, y1, event.x_root, event.y_root)

    def up(self, event):
        if self.start:
            x1, y1 = self.start
            x2, y2 = event.x_root, event.y_root
            self.win.destroy()
            if abs(x2 - x1) > 15 and abs(y2 - y1) > 10:
                self.done({
                    "left": min(x1, x2), "top": min(y1, y2),
                    "width": abs(x2 - x1), "height": abs(y2 - y1)
                })


class App:
    def __init__(self, root):
        self.root = root
        root.title("AssistPro — Monitor Aviamasters")
        root.geometry("610x560")
        root.minsize(560, 500)

        self.region = None
        self.running = False
        self.worker = None
        self.events = queue.Queue()
        self.last_seen = {}
        self.ocr = RapidOCR()
        self.http = requests.Session()

        self.api = tk.StringVar(value=API_DEFAULT)
        self.collector_token = tk.StringVar()
        self.status = tk.StringVar(value="Pronto para selecionar a área do multiplicador.")
        self.region_label = tk.StringVar(value="Área não selecionada")

        box = ttk.Frame(root, padding=16)
        box.pack(fill="both", expand=True)
        ttk.Label(box, text="ASSISTPRO · MONITOR AVIAMASTERS", font=("Segoe UI", 17, "bold")).pack(anchor="w")
        ttk.Label(
            box,
            text="Lê somente o multiplicador visível na tela, valida a leitura e envia o evento autenticado ao painel.",
            wraplength=560
        ).pack(anchor="w", pady=(4, 14))

        ttk.Label(box, text="Endereço da API").pack(anchor="w")
        ttk.Entry(box, textvariable=self.api).pack(fill="x", pady=(3, 10))
        ttk.Label(box, text="Token do coletor (COLLECTOR_TOKEN)").pack(anchor="w")
        ttk.Entry(box, textvariable=self.collector_token, show="•").pack(fill="x", pady=(3, 12))

        ttk.Button(box, text="1. Selecionar área do jogo", command=self.pick).pack(fill="x")
        ttk.Label(box, textvariable=self.region_label).pack(anchor="w", pady=6)

        row = ttk.Frame(box)
        row.pack(fill="x", pady=8)
        self.start_btn = ttk.Button(row, text="2. Iniciar monitoramento", command=self.start)
        self.start_btn.pack(side="left", expand=True, fill="x", padx=(0, 5))
        self.stop_btn = ttk.Button(row, text="Parar", command=self.stop, state="disabled")
        self.stop_btn.pack(side="left", expand=True, fill="x", padx=(5, 0))

        ttk.Label(box, text="Resultados detectados", font=("Segoe UI", 11, "bold")).pack(anchor="w", pady=(12, 3))
        self.log = tk.Listbox(box, height=10)
        self.log.pack(fill="both", expand=True)
        ttk.Label(box, textvariable=self.status, wraplength=560).pack(anchor="w", pady=(8, 0))
        ttk.Label(
            box,
            text="O monitor descreve o histórico observado. Estatísticas e alertas não preveem rodadas futuras.",
            wraplength=560
        ).pack(anchor="w", pady=(8, 0))

        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(200, self.poll)

    def pick(self):
        self.root.withdraw()
        self.root.after(250, lambda: RegionPicker(self.root, self.set_region))

    def set_region(self, region):
        self.region = region
        self.region_label.set(f"Área selecionada: {region['width']} × {region['height']} px")
        self.root.deiconify()

    def start(self):
        if not self.region:
            messagebox.showwarning("Área necessária", "Selecione primeiro a área do multiplicador.")
            return
        if not self.api.get().strip().startswith("http"):
            messagebox.showerror("API inválida", "Informe o endereço completo da API.")
            return
        if not self.collector_token.get().strip():
            messagebox.showerror("Token necessário", "Informe o COLLECTOR_TOKEN configurado no servidor.")
            return
        self.running = True
        self.start_btn.configure(state="disabled")
        self.stop_btn.configure(state="normal")
        self.status.set("Monitorando a tela. Deixe o jogo visível.")
        self.worker = threading.Thread(target=self.loop, daemon=True)
        self.worker.start()

    def stop(self):
        self.running = False
        self.start_btn.configure(state="normal")
        self.stop_btn.configure(state="disabled")
        self.status.set("Monitoramento pausado.")

    @staticmethod
    def extract_values(result):
        values = []
        for item in result or []:
            if len(item) < 2:
                continue
            text = str(item[1]).replace(",", ".").replace("×", "x")
            score = float(item[2]) if len(item) > 2 and str(item[2]).replace(".", "", 1).isdigit() else 1.0
            if score < 0.55:
                continue
            matches = re.findall(r"(?<![0-9])([0-9]{1,6}(?:\.[0-9]{1,2})?)\s*x", text, flags=re.IGNORECASE)
            for raw in matches:
                value = float(raw)
                if 1 <= value <= 1_000_000:
                    values.append(value)
        return values

    def loop(self):
        headers = {"X-Collector-Token": self.collector_token.get().strip()}
        api_url = self.api.get().strip().rstrip("/") + "/api/rounds"

        while self.running:
            try:
                with mss.mss() as sct:
                    frame = np.array(sct.grab(self.region))[:, :, :3]
                result, _ = self.ocr(frame)
                values = self.extract_values(result)
                now = time.time()

                for value in values:
                    key = f"{value:.2f}"
                    # O mesmo valor pode ocorrer em rodadas diferentes; bloqueamos apenas
                    # leituras quase simultâneas da mesma tela, não por 12 segundos.
                    if now - self.last_seen.get(key, 0) < 1.8:
                        continue
                    self.last_seen[key] = now
                    occurred_at = datetime.now(timezone.utc).isoformat()
                    event_id = f"screen-{int(now * 1000)}-{key}"
                    payload = {
                        "multiplier": value,
                        "source": GAME_SOURCE,
                        "game": GAME_NAME,
                        "provider": GAME_PROVIDER,
                        "occurredAt": occurred_at,
                        "eventId": event_id,
                    }
                    try:
                        response = self.http.post(api_url, json=payload, headers=headers, timeout=(3, 10))
                        if response.ok:
                            self.events.put(("ok", value))
                        else:
                            self.events.put(("err", f"API respondeu HTTP {response.status_code}: {response.text[:120]}"))
                    except requests.RequestException as exc:
                        self.events.put(("err", f"Falha de rede: {str(exc)[:120]}"))
                time.sleep(0.7)
            except Exception as exc:
                self.events.put(("err", "Falha na captura/OCR: " + str(exc)[:120]))
                time.sleep(2)

    def poll(self):
        try:
            while True:
                kind, value = self.events.get_nowait()
                if kind == "ok":
                    self.log.insert(0, f"{datetime.now().strftime('%H:%M:%S')}  ·  {value:.2f}x salvo")
                    self.status.set(f"Último multiplicador enviado: {value:.2f}x")
                else:
                    self.status.set(value)
        except queue.Empty:
            pass
        self.root.after(200, self.poll)

    def close(self):
        self.stop()
        self.http.close()
        self.root.destroy()


if __name__ == "__main__":
    root = tk.Tk()
    App(root)
    root.mainloop()
