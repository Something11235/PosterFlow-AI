from pathlib import Path
import os, sys, logging, socket
q=Path(__file__).resolve().parent
root=q.parents[1]
os.chdir(root)
sys.path.insert(0,str(root))
for key in list(os.environ):
    if key.upper() not in ('PATH','SYSTEMROOT','TEMP','TMP','APPDATA','USERPROFILE','LOCALAPPDATA','WINDIR','PYTHONUTF8','HOMEPATH','HOMEDRIVE','COMSPEC'):
        del os.environ[key]
os.environ['DATA_DIR']=str(q/'runtime')
os.environ.update(POSTERFLOW_COMMUNITY_PREVIEW='1',COMMUNITY_LOCAL_DEMO='1',COMMUNITY_DB_BACKEND='sqlite',COMMUNITY_DB_PATH=str(q/'runtime/community.sqlite3'),COMMUNITY_LOCAL_MEDIA_DIR=str(q/'runtime/community-media'))
def local_only(event,args):
    if event=='socket.connect' and args[1][0] not in ('127.0.0.1','::1'): raise OSError('isolated web preview')
sys.addaudithook(local_only)
(q/'runtime/dist').mkdir(parents=True,exist_ok=True)
from backend import server as module
module.FRONTEND_BUILD=str(q/'web-dist')
app=module.app
from flask import request, send_from_directory
from werkzeug.serving import make_server
logging.getLogger('werkzeug').setLevel(logging.ERROR)
@app.before_request
def local_preview():
    if request.path.startswith('/api/community/'):return
    if request.method not in ('HEAD','GET','OPTIONS'):return {'error':'本机体验环境，未发送到供应商。'},403
    if request.path.startswith('/_vercel'):return '',204
@app.get('/samples/<path:name>')
def sample(name): return send_from_directory(q/'samples',name)
@app.get('/_preview/community-accounts')
def accounts():return send_from_directory(root/'scripts/community-preview-assets','accounts.html')
@app.after_request
def buffer_entry_document(response):
    # Complete the small, chunked FileWrapper read before closing each local
    # development connection. Keep streaming assets, media, and API responses.
    if request.path=='/' and request.method=='GET' and response.status_code==200:
        response.direct_passthrough=False
        response.set_data(response.get_data())
    return response
server=make_server('127.0.0.1',int(sys.argv[1]),app,threaded=True)
(q/'preview.port').write_text(str(server.server_port),encoding='ascii')
if int(sys.argv[1]):
    url=f'http://127.0.0.1:{server.server_port}'
    print(f'Local preview {url}/?area=agent\nLocal community accounts {url}/_preview/community-accounts')
    if (q/'samples/try/index.html').is_file():
        print(f'Local examples {url}/samples/try/index.html')
try:
    server.serve_forever()
except KeyboardInterrupt:
    server.server_close()
