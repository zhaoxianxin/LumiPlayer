"""Run the Swift DLNA client against an isolated loopback renderer on macOS."""
import http.server, socket, subprocess, tempfile, threading, urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

root = Path(__file__).resolve().parent.parent
source = root / 'modules/lumi/ios'
service = 'urn:schemas-upnp-org:service:AVTransport:1'
state = 'STOPPED'
uri = ''
position = '00:00:00'

class Renderer(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass
    def xml(self,body):
        data=body.encode()
        self.send_response(200)
        self.send_header('Content-Type','text/xml')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        key = self.path.split(".")[0][1:]
        model = "Fun TV MediaRenderer" if key == "fun" else "Windows Media Player"
        self.xml(f'<root><device><friendlyName>模拟电视</friendlyName><UDN>uuid:{key}</UDN><modelName>{model}</modelName><serviceList><service><serviceType>{service}</serviceType><controlURL>/{key}/control</controlURL></service></serviceList></device></root>')
    def do_POST(self):
        global state,uri,position
        tree=ET.fromstring(self.rfile.read(int(self.headers['content-length'])))
        op=self.headers['SOAPAction'].strip('"').split('#')[-1]
        if self.path == "/fun/control" and op == "GetTransportInfo":
            self.xml("<result><CurrentTransportState>STOPPED</CurrentTransportState><CurrentTransportStatus>ERROR_OCCURRED</CurrentTransportStatus></result>")
            return
        if self.path == "/fun/control" and op == "GetPositionInfo":
            self.send_error(500)
            return
        if op=='SetAVTransportURI':
            uri=tree.findtext('.//CurrentURI')
            assert uri.startswith('http://127.0.0.1:')
            assert 'application/vnd.apple.mpegurl' in tree.findtext('.//CurrentURIMetaData')
            assert urllib.request.urlopen(uri, timeout=3).read()==b'#EXTM3U'
        if op=='Seek': position=tree.findtext('.//Target')
        state={'Play':'PLAYING','Stop':'STOPPED','Pause':'PAUSED_PLAYBACK'}.get(op,state)
        self.xml(f'<result><CurrentTransportState>{state}</CurrentTransportState><RelTime>{position}</RelTime><TrackDuration>00:01:02</TrackDuration><TrackURI>{uri}</TrackURI></result>')

with tempfile.TemporaryDirectory() as work, socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as udp, http.server.HTTPServer(('127.0.0.1',0),Renderer) as http:
    udp.bind(('127.0.0.1',0))
    def respond():
        for _ in range(3):
            packet,peer=udp.recvfrom(8192)
            if packet.startswith(b'M-SEARCH'):
                for key in ("fun", "windows"):
                    udp.sendto(f'HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:{http.server_port}/{key}.xml\r\n\r\n'.encode(),peer)
    threading.Thread(target=respond,daemon=True).start()
    threading.Thread(target=http.serve_forever,daemon=True).start()
    # Change only the test copy. Production keeps private-address and multicast checks.
    copy=Path(work)/'LumiCast.swift'
    copy.write_text((source/'LumiCast.swift').read_text().replace('239.255.255.250','127.0.0.1').replace('in_port_t(1900)',f'in_port_t({udp.getsockname()[1]})').replace('return parts[0] == 10','return host == "127.0.0.1" || parts[0] == 10'))
    subprocess.run(['swiftc',str(copy),str(source/'LocalHTTP.swift'),str(root/'tests/CastTest.swift'),'-o',work+'/client'],check=True)
    subprocess.run([work+'/client'],check=True,timeout=20)
