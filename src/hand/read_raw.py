import bpy,sys,json,struct,numpy as np
from mathutils import Vector
S=sys.argv[-1]
d=open(S+'/hand/sk/rigged_hand.glb','rb').read()
n=struct.unpack('<I',d[12:16])[0];J=json.loads(d[20:20+n]);B=d[28+n:]
T={5120:np.int8,5121:np.uint8,5122:np.int16,5123:np.uint16,5125:np.uint32,5126:np.float32};K={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def acc(i):
    a=J['accessors'][i];v=J['bufferViews'][a['bufferView']];t=np.dtype(T[a['componentType']]);k=K[a['type']];o=v.get('byteOffset',0)+a.get('byteOffset',0);st=v.get('byteStride') or t.itemsize*k
    return np.array(np.ndarray((a['count'],k),t,B,o,(st,t.itemsize)))
N=J['nodes'];P={c:i for i,x in enumerate(N) for c in x.get('children',[])}
def loc(x):
    if 'matrix' in x:return np.array(x['matrix'],float).reshape(4,4).T
    m=np.eye(4);q=x.get('rotation',[0,0,0,1]);X,Y,Z,W=q
    R=np.array([[1-2*(Y*Y+Z*Z),2*(X*Y-Z*W),2*(X*Z+Y*W)],[2*(X*Y+Z*W),1-2*(X*X+Z*Z),2*(Y*Z-X*W)],[2*(X*Z-Y*W),2*(Y*Z+X*W),1-2*(X*X+Y*Y)]])
    m[:3,:3]=R*np.array(x.get('scale',[1,1,1]));m[:3,3]=x.get('translation',[0,0,0]);return m
def glob(i):
    m=loc(N[i])
    while i in P: i=P[i];m=loc(N[i])@m
    return m
sk=J['skins'][0];jn=[N[j]['name'] for j in sk['joints']]
ibm=acc(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1).astype(float)
print('PRIMS',[(m['name'],[(list(p['attributes']),J['accessors'][p['attributes']['POSITION']]['count']) for p in m['primitives']]) for m in J['meshes']])
print('MAT',json.dumps(J['materials']))
pr=[p for m in J['meshes'] for p in m['primitives'] if 'JOINTS_0' in p['attributes']][0];A=pr['attributes']
pos=acc(A['POSITION']).astype(float);jo=acc(A['JOINTS_0']);we=acc(A['WEIGHTS_0']).astype(float);uv=acc(A['TEXCOORD_0']);idx=acc(pr['indices']).reshape(-1,3)
if we.max()>1.5: we/=we.max()
h=np.c_[pos,np.ones(len(pos))]
G=np.array([glob(j) for j in sk['joints']])
def skin(G):
    M=G@ibm;return np.einsum('vk,vkij,vj->vi',we/we.sum(1,keepdims=True),M[jo],h)[:,:3]
sk0=skin(G)
print('raw bbox',pos.min(0),pos.max(0));print('skinned bbox',sk0.min(0),sk0.max(0))
bind=np.linalg.inv(ibm) if all(abs(np.linalg.det(m))>1e-12 for m in ibm) else None
print('dets',[f'{n}:{np.linalg.det(m):.2g}' for n,m in zip(jn,ibm) if abs(np.linalg.det(m))<1e-3][:8])
for i,nm in enumerate(jn):
    w=((jo==i)*we).sum()
    if w>50: print('J',nm,round(w),'node',G[i][:3,3].round(3),'bind',(np.linalg.pinv(ibm[i])[:3,3]).round(3))
np.savez(S+'/hand/raw.npz',pos=pos,sk=sk0,jo=jo,we=we,uv=uv,idx=idx,jn=np.array(jn),G=G)
bpy.ops.wm.read_factory_settings(use_empty=True);sc=bpy.context.scene
for k,(nm,v) in enumerate((('raw',pos),('skin',sk0))):
    m=bpy.data.meshes.new(nm);m.from_pydata(v.tolist(),[],idx.tolist());o=bpy.data.objects.new(nm,m);sc.collection.objects.link(o)
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c'));sc.collection.objects.link(cam);sc.camera=cam;cam.data.type='ORTHO'
cam.data.clip_end=1e5;sc.render.engine='BLENDER_WORKBENCH';sc.render.resolution_x=sc.render.resolution_y=420
for nm in ('raw','skin'):
    for o in sc.objects:
        if o.type=='MESH':o.hide_render=o.name!=nm
    v=pos if nm=='raw' else sk0;c=Vector((v.min(0)+v.max(0))/2);sz=float((v.max(0)-v.min(0)).max());cam.data.ortho_scale=sz*1.15
    for a,dv in enumerate((Vector((1,0,0)),Vector((0,1,0)),Vector((0,0,1)))):
        cam.location=c+dv*sz*3;cam.rotation_euler=(-dv).to_track_quat('-Z','Y').to_euler();sc.render.filepath=f'{S}/hand/r_{nm}_{a}.png';bpy.ops.render.render(write_still=True)
