# Blender: turns the Sketchfab hand into a clean, light asset for the app.
# blender -b --factory-startup -P clean_hand.py -- <raw.npz> <original.glb> <out dir>
import bpy,sys,json,numpy as np,struct
from mathutils import Vector
raw,src,out=sys.argv[-3:]
z=np.load(raw,allow_pickle=True);pos,jo,we,uv,idx,jn=z['pos'],z['jo'],z['we'],z['uv'],z['idx'],[str(x) for x in z['jn']]
SC=5.45  # white-key widths per model unit
app=lambda v:np.stack([-v[...,2],v[...,0],-v[...,1]],-1)*SC      # x right, y up, z towards the player; right hand, palm down
F=['thumb','index','middle','ring','pinky'];B=['palm','thumb_0']+[f'{f}_{i}' for f in F for i in (1,2,3)]
def bone(n):
    for f in F:
        for i in (1,2,3):
            if n.startswith(f'{f}_0{i}.R'):return f'{f}_{i}'
    return 'thumb_0' if n.startswith('thumb_base') else 'palm'
mp=np.array([B.index(bone(n)) for n in jn]);W=np.zeros((len(pos),len(B)))
for k in range(4):np.add.at(W,(np.arange(len(pos)),mp[jo[:,k]]),we[:,k])
W/=W.sum(1,keepdims=True);v=app(pos)
bind={'thumb_0':(-.012,.373,.088),'thumb_1':(-.17,.493,.353),'thumb_2':(-.117,.612,.485),'thumb_3':(-.148,.719,.589),'index_1':(-.042,.802,.334),'index_2':(-.011,1.126,.409),'index_3':(-.026,1.287,.449),'middle_1':(-.057,.829,.174),'middle_2':(-.036,1.186,.202),'middle_3':(-.072,1.337,.226),'ring_1':(-.077,.81,.02),'ring_2':(-.059,1.165,.012),'ring_3':(-.108,1.316,.012),'pinky_1':(-.098,.716,-.127),'pinky_2':(-.074,1.02,-.188),'pinky_3':(-.089,1.131,-.215),'palm':(0,.173,.058)}
J={k:app(np.array(p,float)).tolist() for k,p in bind.items()}
for f in F:
    a=np.array(J[f+'_3']);d=a-np.array(J[f+'_2']);d/=np.linalg.norm(d);s=v[W[:,B.index(f+'_3')]>.6];t=(s-a)@d;end=s[t>np.quantile(t,.93)].mean(0)
    J[f+'_tip']=(a+(end-a)*.93).tolist();print('TIP',f,np.round(J[f+'_tip'],2),'len',[round(float(np.linalg.norm(np.array(J[f+'_'+b])-np.array(J[f+'_'+a]))),2) for a,b in (('1','2'),('2','3'),('3','tip'))])
bpy.ops.wm.read_factory_settings(use_empty=True)
# Blender is z-up; the exporter turns it back.
bl=lambda p:(p[0],-p[2],p[1])
m=bpy.data.meshes.new('hand');m.from_pydata([bl(p) for p in v],[],idx.tolist());o=bpy.data.objects.new('hand',m);bpy.context.collection.objects.link(o)
ul=m.uv_layers.new(name='UV');li=np.empty(len(m.loops),int);m.loops.foreach_get('vertex_index',li);u=uv[li].copy();u[:,1]=1-u[:,1];ul.data.foreach_set('uv',u.ravel().astype(np.float32))
for i,b in enumerate(B):
    g=o.vertex_groups.new(name=b)
    for k in np.nonzero(W[:,i]>.004)[0]:g.add([int(k)],float(W[k,i]),'REPLACE')
bpy.context.view_layer.objects.active=o;o.select_set(True)
bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.mesh.remove_doubles(threshold=.0008);bpy.ops.object.mode_set(mode='OBJECT')
dm=o.modifiers.new('d','DECIMATE');dm.ratio=.55;dm.use_symmetry=False;bpy.ops.object.modifier_apply(modifier='d');bpy.ops.object.shade_smooth()
ar=bpy.data.armatures.new('rig');ao=bpy.data.objects.new('rig',ar);bpy.context.collection.objects.link(ao);bpy.context.view_layer.objects.active=ao;ao.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for b in B:
    e=ar.edit_bones.new(b);h=Vector(bl(J[b]));e.head=h;f,_,i=b.partition('_');nx=J.get(f'{f}_{int(i)+1 if i in ("0","1","2") else "tip"}') if i else None;e.tail=Vector(bl(nx)) if nx else h+Vector((0,2,0))
bpy.ops.object.mode_set(mode='OBJECT');o.parent=ao;md=o.modifiers.new('a','ARMATURE');md.object=ao
d=open(src,'rb').read();n=struct.unpack('<I',d[12:16])[0];G=json.loads(d[20:20+n]);bn=d[28+n:]
mat=bpy.data.materials.new('skin');nt=mat.node_tree or (setattr(mat,'use_nodes',True) or mat.node_tree);bs=[x for x in nt.nodes if x.type=='BSDF_PRINCIPLED'][0]
t=G['textures'][0]['source'];bv=G['bufferViews'][G['images'][t]['bufferView']];p=out+'/skin_src'+('.png' if 'png' in G['images'][t]['mimeType'] else '.jpg');open(p,'wb').write(bn[bv.get('byteOffset',0):bv.get('byteOffset',0)+bv['byteLength']])
im=bpy.data.images.load(p);im.scale(1024,1024);tx=nt.nodes.new('ShaderNodeTexImage');tx.image=im;nt.links.new(tx.outputs[0],bs.inputs['Base Color']);bs.inputs['Roughness'].default_value=.55;m.materials.append(mat)
bpy.ops.export_scene.gltf(filepath=out+'/hand.glb',export_format='GLB',export_image_format='JPEG',export_jpeg_quality=85,export_animations=False,export_yup=True)
json.dump({k:[round(c,4) for c in p] for k,p in J.items()},open(out+'/joints.json','w'))
print('VERTS',len(m.vertices),'TRIS',len(m.polygons))
