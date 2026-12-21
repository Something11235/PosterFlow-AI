import base64
import io

from PIL import Image


PART = dict(kind="box", name="台面", color="#56789a", material="matte",
            position=[0, 1, 0], rotation=[0, 0, 0], scale=[3, 1, 2])
SCENE = dict(version=1, world="mist", light=1, objects=[PART])
THREE = dict(version=1, mode="three", code="// 标题：航标\nscene.add(new THREE.Mesh(new THREE.BoxGeometry()));")
SCENE_PAGE = dict(version=1, mode="html", html='<!doctype html><html><head><title>星球</title></head>'
                  '<body><script>const scene = new THREE.Scene();scene.background = new THREE.Color(0x112233);'
                  '</script></body></html>')
HTML = dict(version=1, mode="html", html='<!doctype html><html lang="zh"><head><title>星 &amp; 海</title></head>'
            '<body><canvas></canvas><script type="module">let score=0;</script></body></html>')
GAME = dict(version=1, mode="platform", theme="aurora", hero="fox", accent="#ffc161",
            speed=1, seconds=120, lives=3, map=["."*20]*10 + ["P*E"+"."*17, "#"*20])


def jpeg():
    stream = io.BytesIO()
    Image.new("RGB", (24, 16), "#1788aa").save(stream, "JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(stream.getvalue()).decode()
