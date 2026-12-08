"""Disposable CONNECT transport. Exactly one predetermined local backend."""
import select
import socket
import threading
import time

HOST='127.0.0.1'


def end(sock):
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    sock.close()


class Tunnel:
    def __init__(self, backend_port):
        if type(backend_port) is not int or not 1024<=backend_port<=65535:
            raise ValueError('invalid fixture backend')
        self.backend_port=backend_port
        self.listener=None
        self.port=0
        self.pairs=set()
        self.lock=threading.Lock()
        self.live_loop=None
        self.stopped=False
        self.closed_at=self.rebound_at=None
        self.closed_pairs=0
        self.timer=None
        self.listen()

    def listen(self):
        with self.lock:
            if self.stopped:
                raise RuntimeError('already stopped')
            sock=socket.socket()
            sock.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            sock.bind((HOST,self.port))
            sock.listen(16)
            sock.settimeout(.18)
            self.port=sock.getsockname()[1]
            self.listener=sock
            self.live_loop=threading.Thread(target=self.accept,args=(sock,),daemon=True)
            self.live_loop.start()

    @property
    def proxy(self):
        return f'http://{HOST}:{self.port}'

    def accept(self,listener):
        while self.listener is listener:
            try:
                client,_=listener.accept()
            except TimeoutError:
                continue
            except OSError:
                return
            pair=[client,None]
            key=id(pair)
            with self.lock:
                if self.listener is not listener:
                    end(client)
                    continue
                self.pairs.add(key)
                if not hasattr(self,'active'):
                    self.active={}
                self.active[key]=pair
            threading.Thread(target=self.forward,args=(key,pair,listener),daemon=True).start()

    def forward(self,key,pair,listener):
        client,upstream=pair
        try:
            client.settimeout(2)
            buf=b''
            while b'\r\n\r\n' not in buf and len(buf)<4096:
                chunk=client.recv(1024)
                if not chunk:return
                buf+=chunk
            fields=buf.split(b'\r\n',1)[0].split(b' ')
            target=f'{HOST}:{self.backend_port}'.encode()
            if len(fields)!=3 or fields[0]!=b'CONNECT' or fields[1]!=target or b'\r\n\r\n' not in buf:
                client.sendall(b'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
                return
            upstream=socket.create_connection((HOST,self.backend_port),timeout=2)
            with self.lock:
                if self.listener is not listener:return
                pair[1]=upstream
            for sock in (client,upstream):
                sock.settimeout(1)
                sock.setsockopt(socket.IPPROTO_TCP,socket.TCP_NODELAY,1)
            client.sendall(b'HTTP/1.1 200 Connection Established\r\n\r\n')
            extra=buf.split(b'\r\n\r\n',1)[1]
            if extra:upstream.sendall(extra)
            while self.listener is listener:
                readers,_,_=select.select([client,upstream],[],[],.2)
                for sock in readers:
                    data=sock.recv(65536)
                    if not data:return
                    (upstream if sock is client else client).sendall(data)
        except (OSError,ValueError):
            pass
        finally:
            end(client)
            if upstream is not None:end(upstream)
            with self.lock:
                self.pairs.discard(key)
                self.active.pop(key,None)

    def cut(self,seconds):
        if seconds not in (5,15,70) or self.closed_at is not None:
            raise ValueError('invalid fixture cut')
        with self.lock:
            self.closed_pairs=sum(pair[1] is not None for pair in getattr(self,'active',{}).values())
        if self.closed_pairs<1:raise RuntimeError('missing active tunnel')
        self.close_listener()
        self.closed_at=time.monotonic()
        def restore():
            self.listen();self.rebound_at=time.monotonic()
        self.timer=threading.Timer(seconds,restore)
        self.timer.daemon=True;self.timer.start()

    def close_listener(self):
        with self.lock:
            listener=self.listener
            self.listener=None
            pairs=list(getattr(self,'active',{}).values())
        if listener is not None:end(listener)
        for pair in pairs:
            for sock in pair:
                if sock is not None:end(sock)
        if self.live_loop is not None:self.live_loop.join(timeout=1)

    def close(self):
        if self.timer is not None:self.timer.cancel()
        with self.lock:self.stopped=True
        self.close_listener()
