# -*- coding: utf-8 -*-
"""周芷 · 一键启动器（免安装绿色版）。
双击 exe 后：起本地模型服务(8080) + 起网页服务(8000) + 开浏览器。
全部使用同目录「运行环境」「游戏」里的现成文件，零下载、不装任何东西。
关闭窗口即停掉本程序启动的后台服务（复用已有服务时不误杀）。"""
import os, sys, socket, time, threading, subprocess, webbrowser, json, urllib.request, queue

def app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))

BASE = app_dir()
ENV  = os.path.join(BASE, '运行环境')
WEB  = os.path.join(BASE, '游戏')
SERVER_EXE = os.path.join(ENV, 'llama-server.exe')
MODEL = os.path.join(ENV, 'qwen2.5-1.5b-instruct-q4_k_m.gguf')
PORT_LLM, PORT_WEB = 8080, 8000
LOGQ = queue.Queue()
def log(msg): LOGQ.put(msg)

def port_alive(port):
    s = socket.socket(); s.settimeout(0.4)
    ok = s.connect_ex(('127.0.0.1', port)) == 0
    s.close(); return ok

def llm_healthy():
    if not port_alive(PORT_LLM): return False
    try:
        req = urllib.request.Request(
            'http://127.0.0.1:%d/v1/chat/completions' % PORT_LLM,
            data=json.dumps({'model':'x','messages':[{'role':'user','content':'hi'}],'max_tokens':1}).encode(),
            headers={'Content-Type':'application/json'})
        with urllib.request.urlopen(req, timeout=8) as r:
            return r.status == 200
    except Exception:
        return False

proc = None

def start_services():
    global proc
    try:
        if llm_healthy():
            log('✔ 已有模型服务在 8080，直接复用（不重复加载 1GB 模型）')
        else:
            if port_alive(PORT_LLM):
                log('✘ 端口 8080 被别的程序占用，请先关闭它再打开本程序')
                return False
            if not (os.path.exists(SERVER_EXE) and os.path.exists(MODEL)):
                log('✘ 缺少「运行环境」里的模型或引擎，请保持文件夹完整')
                return False
            log('正在加载本地模型（约 10~20 秒）…')
            logf = open(os.path.join(BASE, '模型服务日志.txt'), 'wb')
            proc = subprocess.Popen(
                [SERVER_EXE, '-m', MODEL, '--host', '127.0.0.1', '--port', str(PORT_LLM),
                 '--alias', 'qwen2.5-1.5b-instruct', '-c', '2048', '--no-webui'],
                cwd=ENV, stdout=logf, stderr=subprocess.STDOUT,
                creationflags=0x08000000)  # CREATE_NO_WINDOW
            for i in range(90):
                if llm_healthy():
                    log('✔ 模型服务已就绪'); break
                if proc.poll() is not None:
                    log('✘ 模型服务启动失败，详见「模型服务日志.txt」'); return False
                time.sleep(1)
            else:
                log('✘ 模型加载超时，详见「模型服务日志.txt」'); return False

        srv = None
        if port_alive(PORT_WEB):
            log('✔ 网页服务已在 8000，直接复用')
        else:
            import functools
            from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
            class Quiet(SimpleHTTPRequestHandler):
                def log_message(self, *a): pass
            handler = functools.partial(Quiet, directory=WEB)
            srv = ThreadingHTTPServer(('127.0.0.1', PORT_WEB), handler)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            log('✔ 网页服务已就绪 http://localhost:%d' % PORT_WEB)
        webbrowser.open('http://localhost:%d' % PORT_WEB)
        log('✔ 已打开浏览器。聊完直接关这个窗口即可退出。')
        return srv
    except Exception as e:
        log('✘ 启动出错：%s' % e)
        return False

def main():
    import tkinter as tk
    root = tk.Tk()
    root.title('周芷 · 一键启动')
    root.geometry('560x210')
    try: root.iconbitmap(os.path.join(BASE, 'zhouzhi.ico'))
    except Exception: pass
    txt = tk.Text(root, height=8, font=('Microsoft YaHei', 10), wrap='word')
    txt.pack(fill='both', expand=True, padx=10, pady=(10,4))
    txt.config(state='disabled')

    def drain():
        while True:
            try: msg = LOGQ.get_nowait()
            except queue.Empty: break
            txt.config(state='normal'); txt.insert('end', msg + '\n')
            txt.see('end'); txt.config(state='disabled')
        root.after(120, drain)
    root.after(120, drain)

    state = {'srv': None}
    threading.Thread(target=lambda: state.__setitem__('srv', start_services()), daemon=True).start()

    def on_close():
        if proc and proc.poll() is None:
            proc.terminate()
            try: proc.wait(timeout=5)
            except Exception: proc.kill()
        if state['srv']:
            try: state['srv'].shutdown()
            except Exception: pass
        root.destroy()
    root.protocol('WM_DELETE_WINDOW', on_close)
    tk.Button(root, text='退出', command=on_close, width=12).pack(pady=(0,10))
    root.mainloop()

if __name__ == '__main__':
    main()
